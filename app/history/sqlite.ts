/**
 * Desktop storage: the listening-history SQLite database owned by the Rust side
 * (`src-tauri/src/history.rs`, schema in docs/DATABASE.md).
 */
import { invokeDesktop } from "../lib/platform";
import { isValidDataset, sanitizePodcasts, type Dataset, type PodcastLog, type SourceInfo, type TrackMeta } from "./dataset";
import { allRows, diffDatasets, type PlayRow } from "./diff";

/** Rows per IPC call when writing a whole history (a first import can be 300k+ plays). */
const CHUNK = 50_000;

/**
 * What `history_apply` answers when the database no longer holds the history a difference was
 * computed from (the file was replaced, or a save that seemed to fail went through).
 */
export const HISTORY_CHANGED = "history_changed";

interface Change {
	replace: boolean;
	insert: PlayRow[];
	delete: PlayRow[];
	/** `extras` left out keeps what the database holds. */
	meta: { sources: SourceInfo[]; podcastMs: number; podcastPlays: number; updatedAt: number; extras?: { podcasts?: PodcastLog } };
	/** With `replace`: the plays staged before these (`history_stage`), which go in first. */
	staged?: { id: string; plays: number };
	/** Without `replace`: the history the difference was computed from. */
	expect?: { plays: number; updatedAt: number };
}

/** Owners whose last save didn't complete: their next save rewrites everything. */
const needsRewrite = new Set<string>();

function bytesOf(value: unknown): Uint8Array | null {
	if (value instanceof ArrayBuffer) return new Uint8Array(value);
	if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
	if (Array.isArray(value)) return Uint8Array.from(value as number[]);
	return null;
}

/** Decode the binary history blob from `history_load` (layout documented in history.rs). */
export function decodeHistory(raw: unknown, owner: string): Dataset | null {
	const bytes = bytesOf(raw);
	if (!bytes || bytes.byteLength === 0) return null;
	if (bytes.byteLength < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== "SSH1") throw new Error("The history database returned data this version can't read.");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const headerLength = view.getUint32(4, true);
	const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength))) as {
		n: number;
		tracks: [string, number, number, string | null, string | null, number | null][];
		artists: string[];
		albums: string[];
		platforms: string[];
		countries: string[];
		sources: SourceInfo[];
		podcastMs: number;
		podcastPlays: number;
		updatedAt: number;
		extras?: { podcasts?: unknown };
	};
	const n = header.n;
	let off = 8 + headerLength;
	if (bytes.byteLength !== off + n * 19) throw new Error("The history database returned an incomplete history.");
	const take = (len: number) => {
		const start = bytes.byteOffset + off;
		off += len;
		return bytes.buffer.slice(start, start + len);
	};
	const ds: Dataset = {
		version: 1,
		owner,
		tracks: header.tracks.map(([name, a, al, u, i, d]): TrackMeta => ({ n: name, a, al, u: u ?? null, ...(i ? { i } : {}), ...(d ? { d } : {}) })),
		artists: header.artists,
		albums: header.albums,
		platforms: header.platforms,
		countries: header.countries,
		ts: new Float64Array(take(n * 8)),
		ms: new Uint32Array(take(n * 4)),
		track: new Uint32Array(take(n * 4)),
		flags: new Uint8Array(take(n)),
		platform: new Uint8Array(take(n)),
		country: new Uint8Array(take(n)),
		sources: Array.isArray(header.sources) ? header.sources : [],
		podcastMs: Number(header.podcastMs) || 0,
		podcastPlays: Number(header.podcastPlays) || 0,
		updatedAt: Number(header.updatedAt) || Date.now(),
	};
	const podcasts = sanitizePodcasts(header.extras?.podcasts);
	if (podcasts) ds.podcasts = podcasts;
	if (!isValidDataset(ds)) throw new Error("The history database returned an inconsistent history.");
	return ds;
}

export async function sqliteLoad(owner: string): Promise<Dataset | null> {
	return decodeHistory(await invokeDesktop<unknown>("history_load", { owner }), owner);
}

/** The podcast log only grows (plays are de-duplicated), so a size change means it changed. */
function podcastsChanged(prev: Dataset | null, next: Dataset): boolean {
	const a = prev?.podcasts;
	const b = next.podcasts;
	if (!a || !b) return a !== b;
	return a.plays.length !== b.plays.length || a.shows.length !== b.shows.length;
}

/** Meta for a save; the podcast log is sent only when it changed (it can be large). */
const metaOf = (ds: Dataset, prev: Dataset | null): Change["meta"] => ({
	sources: ds.sources,
	podcastMs: ds.podcastMs,
	podcastPlays: ds.podcastPlays,
	updatedAt: ds.updatedAt,
	...(podcastsChanged(prev, ds) ? { extras: ds.podcasts ? { podcasts: ds.podcasts } : {} } : {}),
});

/**
 * Save `next`. With `prev` (what the database holds), only the difference is written, and the
 * database refuses it (HISTORY_CHANGED) unless it still holds `prev`.
 */
export async function sqliteSave(next: Dataset, prev: Dataset | null): Promise<void> {
	const owner = next.owner;
	if (prev && !needsRewrite.has(owner)) {
		const diff = diffDatasets(prev, next);
		const expect = { plays: prev.ts.length, updatedAt: prev.updatedAt };
		await invokeDesktop("history_apply", { owner, change: { replace: false, ...diff, meta: metaOf(next, prev), expect } satisfies Change });
		return;
	}
	// Whole history. Parts beyond the last are staged first, and the last part swaps them all in
	// with one transaction, so the app ending part-way leaves the database as it was. If any
	// part fails, the next save starts over.
	needsRewrite.add(owner);
	const total = next.ts.length;
	const last = total > 0 ? Math.floor((total - 1) / CHUNK) * CHUNK : 0;
	const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	for (let start = 0; start < last; start += CHUNK) {
		await invokeDesktop("history_stage", { owner, stage: { id, first: start === 0, insert: allRows(next, start, start + CHUNK) } });
	}
	// A full rewrite always sends the podcast log, in case the database lost it.
	const change: Change = { replace: true, insert: allRows(next, last, total), delete: [], meta: metaOf(next, null), ...(last > 0 ? { staged: { id, plays: last } } : {}) };
	await invokeDesktop("history_apply", { owner, change });
	needsRewrite.delete(owner);
}

export async function sqliteDelete(owner: string): Promise<void> {
	await invokeDesktop("history_delete", { owner });
	needsRewrite.delete(owner);
}

export interface StorageInfo {
	path: string;
	bytes: number;
	plays: number;
	songs: number;
}

export function sqliteInfo(): Promise<StorageInfo> {
	return invokeDesktop<StorageInfo>("history_info");
}
