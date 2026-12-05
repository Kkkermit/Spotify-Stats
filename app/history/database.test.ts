import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Env from "../lib/env";
import type * as Platform from "../lib/platform";
import type { Dataset } from "./dataset";
import type { PlayRow } from "./diff";

// Run the desktop code path, with the Rust side replaced by a fake that records calls.
const calls: { cmd: string; args: Record<string, unknown> }[] = [];
let respond: (cmd: string, args: Record<string, unknown>) => unknown = () => undefined;
vi.mock("../lib/env", async (orig) => ({ ...(await orig<typeof Env>()), IS_DESKTOP: true }));
vi.mock("../lib/platform", async (orig) => ({
	...(await orig<typeof Platform>()),
	invokeDesktop: vi.fn(async (cmd: string, args: Record<string, unknown> = {}) => {
		calls.push({ cmd, args });
		return respond(cmd, args);
	}),
}));

const { DatasetBuilder, emptyDataset, FLAG } = await import("./dataset");
const { diffDatasets, allRows } = await import("./diff");
const { decodeHistory, HISTORY_CHANGED, sqliteSave } = await import("./sqlite");
const { loadDataset, saveDataset } = await import("./storage");
const { mutate, useHistory } = await import("./store");

const T0 = Date.UTC(2024, 0, 10, 12);
const URI = (n: number) => `spotify:track:${String(n).padStart(22, "0")}`;

function build(base: Dataset, plays: { at: number; n: number; flags?: number; ms?: number }[]): Dataset {
	const b = new DatasetBuilder(base);
	for (const p of plays) {
		b.add({ ts: p.at, ms: p.ms ?? 180_000, track: `Song ${p.n}`, artist: "Artist", album: "Album", uri: URI(p.n), flags: p.flags ?? 0, platform: "windows", country: "GB" });
	}
	return b.finish();
}

/** The same binary layout `history_load` produces in Rust (src-tauri/src/history.rs). */
function encode(ds: Dataset): Uint8Array {
	const header = new TextEncoder().encode(
		JSON.stringify({
			n: ds.ts.length,
			tracks: ds.tracks.map((t) => [t.n, t.a, t.al, t.u, t.i ?? null, t.d ?? null]),
			artists: ds.artists,
			albums: ds.albums,
			platforms: ds.platforms,
			countries: ds.countries,
			sources: ds.sources,
			podcastMs: ds.podcastMs,
			podcastPlays: ds.podcastPlays,
			updatedAt: ds.updatedAt,
			extras: ds.podcasts ? { podcasts: ds.podcasts } : {},
		}) + " ".repeat(8),
	);
	const headerLen = header.length - ((8 + header.length) % 8);
	const n = ds.ts.length;
	const out = new Uint8Array(8 + headerLen + n * 19);
	out.set([83, 83, 72, 49]);
	new DataView(out.buffer).setUint32(4, headerLen, true);
	out.set(header.subarray(0, headerLen), 8);
	let off = 8 + headerLen;
	for (const arr of [ds.ts, ds.ms, ds.track, ds.flags, ds.platform, ds.country]) {
		out.set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), off);
		off += arr.byteLength;
	}
	return out;
}

beforeEach(() => {
	calls.length = 0;
	respond = () => undefined;
});

/**
 * One account's history as `history.rs` keeps it: the stored plays, and a rewrite being staged in
 * the connection's TEMP database, which `restart()` loses like an app that ended.
 */
function fakeDatabase() {
	let stored: PlayRow[] = [];
	let staging: { id: string; rows: PlayRow[] } | null = null;
	return {
		get stored() {
			return stored;
		},
		restart() {
			staging = null;
		},
		respond(cmd: string, args: Record<string, unknown>): unknown {
			if (cmd === "history_stage") {
				const part = args.stage as { id: string; first: boolean; insert: PlayRow[] };
				if (part.first) staging = { id: part.id, rows: [] };
				else if (staging?.id !== part.id) throw "The save was interrupted.";
				staging!.rows.push(...part.insert);
				return staging!.rows.length;
			}
			if (cmd === "history_apply") {
				const change = args.change as { replace: boolean; insert: PlayRow[]; staged?: { id: string; plays: number } };
				if (!change.replace) throw new Error("this fake only rewrites");
				const before = change.staged ? (staging?.id === change.staged.id && staging.rows.length === change.staged.plays ? staging.rows : null) : [];
				staging = null;
				if (!before) throw "The save was interrupted.";
				stored = [...before, ...change.insert];
				return stored.length;
			}
			return undefined;
		},
	};
}

describe("diffDatasets", () => {
	const base = build(emptyDataset("me"), [
		{ at: T0, n: 1 },
		{ at: T0 + 600_000, n: 2 },
		{ at: T0 + 1_200_000, n: 3 },
	]);

	it("finds nothing when nothing changed", () => {
		expect(diffDatasets(base, base)).toEqual({ insert: [], delete: [] });
	});

	it("sends only new plays after a sync", () => {
		const next = build(base, [{ at: T0 + 1_800_000, n: 4, flags: FLAG.estimated }]);
		const diff = diffDatasets(base, next);
		expect(diff.delete).toEqual([]);
		expect(diff.insert).toHaveLength(1);
		expect(diff.insert[0].slice(0, 7)).toEqual([T0 + 1_800_000, 180_000, "Song 4", "Artist", "Album", URI(4), FLAG.estimated]);
	});

	it("replaces a synced play when the exported one arrives", () => {
		const synced = build(base, [{ at: T0 + 3_000_000, n: 5, flags: FLAG.estimated }]);
		const imported = build(synced, [{ at: T0 + 3_000_000 + 20_000, n: 5, ms: 150_000 }]);
		const diff = diffDatasets(synced, imported);
		expect(diff.delete.map((r) => r[6])).toEqual([FLAG.estimated]);
		expect(diff.insert.map((r) => [r[1], r[6]])).toEqual([[150_000, 0]]);
	});

	it("treats identical plays at the same moment as a multiset", () => {
		const twice = build(emptyDataset("me"), [{ at: T0, n: 1 }]);
		const prev = { ...twice, ts: new Float64Array([T0, T0]), ms: new Uint32Array([1, 1]), track: new Uint32Array([0, 0]), flags: new Uint8Array(2), platform: new Uint8Array(2), country: new Uint8Array(2) };
		const next = { ...prev, ts: new Float64Array([T0]), ms: new Uint32Array([1]), track: new Uint32Array([0]), flags: new Uint8Array(1), platform: new Uint8Array(1), country: new Uint8Array(1) };
		const diff = diffDatasets(prev, next);
		expect(diff).toEqual({ insert: [], delete: [allRows(prev)[0]] });
	});

	it("is fast on a large history", () => {
		const big = build(
			emptyDataset("me"),
			Array.from({ length: 100_000 }, (_, i) => ({ at: T0 + i * 60_000, n: i % 3_000 })),
		);
		const next = build(big, [{ at: T0 + 100_001 * 60_000, n: 7, flags: FLAG.estimated }]);
		const started = performance.now();
		const diff = diffDatasets(big, next);
		// Takes tens of milliseconds; a quadratic diff of 100k plays would take minutes. The margin is
		// wide so a busy machine doesn't fail it.
		expect(performance.now() - started).toBeLessThan(2_000);
		expect(diff.insert).toHaveLength(1);
	});
});

describe("decodeHistory", () => {
	it("round-trips the database's binary format", () => {
		const ds = build(emptyDataset("me"), [
			{ at: T0, n: 1 },
			{ at: T0 + 1, n: 2, flags: FLAG.skipped },
		]);
		ds.tracks[0].i = "https://i.scdn.co/image/abc";
		ds.tracks[0].d = 201_000;
		const decoded = decodeHistory(encode(ds).buffer, "me")!;
		expect(Array.from(decoded.ts)).toEqual(Array.from(ds.ts));
		expect(Array.from(decoded.flags)).toEqual(Array.from(ds.flags));
		expect(decoded.tracks[0]).toMatchObject({ n: "Song 1", u: URI(1), i: "https://i.scdn.co/image/abc", d: 201_000 });
		expect(decoded.tracks[1].i).toBeUndefined();
		expect(decoded.owner).toBe("me");
	});

	it("treats an empty answer as no history and rejects anything malformed", () => {
		expect(decodeHistory(new ArrayBuffer(0), "me")).toBeNull();
		expect(() => decodeHistory(new Uint8Array([1, 2, 3, 4, 0, 0, 0, 0]), "me")).toThrow();
		const blob = encode(build(emptyDataset("me"), [{ at: T0, n: 1 }]));
		expect(() => decodeHistory(blob.subarray(0, blob.length - 1), "me")).toThrow();
	});
});

describe("saving to the database", () => {
	const base = build(emptyDataset("me"), [{ at: T0, n: 1 }]);

	it("writes the whole history in staged parts the first time, then only changes", async () => {
		const big = build(
			emptyDataset("big"),
			Array.from({ length: 120_000 }, (_, i) => ({ at: T0 + i * 60_000, n: i % 500 })),
		);
		await sqliteSave(big, null);
		expect(calls.map((c) => c.cmd)).toEqual(["history_stage", "history_stage", "history_apply"]);
		const stages = calls.slice(0, 2).map((c) => c.args.stage as { id: string; first: boolean; insert: PlayRow[] });
		expect(stages.map((s) => [s.first, s.insert.length])).toEqual([[true, 50_000], [false, 50_000]]);
		expect(stages[1].id).toBe(stages[0].id);
		const last = calls[2].args.change as { replace: boolean; insert: PlayRow[]; staged: unknown };
		expect(last.replace).toBe(true);
		expect(last.insert).toHaveLength(20_000);
		expect(last.insert[0][0]).toBe(T0 + 100_000 * 60_000);
		expect(last.staged).toEqual({ id: stages[0].id, plays: 100_000 });
		expect(calls.every((c) => c.args.owner === "big")).toBe(true);

		calls.length = 0;
		const next = build(big, [{ at: T0 + 200_000 * 60_000, n: 9, flags: FLAG.estimated }]);
		await sqliteSave(next, big);
		expect(calls).toHaveLength(1);
		expect(calls[0].cmd).toBe("history_apply");
		expect(calls[0].args.change).toMatchObject({ replace: false, delete: [], meta: { podcastMs: 0 }, expect: { plays: 120_000, updatedAt: big.updatedAt } });
		expect((calls[0].args.change as { insert: PlayRow[] }).insert).toHaveLength(1);
	});

	it("writes a history that fits in one message in one save, staging nothing", async () => {
		const exact = build(
			emptyDataset("exact"),
			Array.from({ length: 50_000 }, (_, i) => ({ at: T0 + i * 60_000, n: i % 50 })),
		);
		await sqliteSave(exact, null);
		expect(calls.map((c) => c.cmd)).toEqual(["history_apply"]);
		expect(calls[0].args.change).not.toHaveProperty("staged");
		calls.length = 0;
		await sqliteSave(emptyDataset("none"), null);
		expect(calls.map((c) => [c.cmd, (c.args.change as { replace: boolean; insert: PlayRow[] }).insert.length])).toEqual([["history_apply", 0]]);
	});

	it("leaves the stored history as it was when the app ends between the parts of a rewrite", async () => {
		const db = fakeDatabase();
		respond = db.respond;
		const old = build(emptyDataset("me"), [{ at: T0, n: 1 }, { at: T0 + 1, n: 2 }]);
		await sqliteSave(old, null);
		const big = build(
			emptyDataset("me"),
			Array.from({ length: 120_000 }, (_, i) => ({ at: T0 + i * 60_000, n: i % 500 })),
		);
		let staged = 0;
		respond = (cmd, args) => {
			if (cmd === "history_stage" && ++staged === 2) {
				// The app is ended here: the shell's connection, and what it staged, are gone.
				db.restart();
				throw "The history task failed";
			}
			return db.respond(cmd, args);
		};
		// A save with nothing to compare with (as after a failed one) rewrites everything.
		await expect(sqliteSave(big, null)).rejects.toBe("The history task failed");
		expect(db.stored).toEqual(allRows(old));
		// The next save starts the rewrite over, and all of it lands.
		respond = db.respond;
		await sqliteSave(big, null);
		expect(db.stored).toEqual(allRows(big));
	});

	it("makes a change again on what the database holds when it no longer holds what the change was computed from", async () => {
		const read = build(emptyDataset("moved"), [{ at: T0, n: 1 }]);
		// What the database holds by the time the change is saved (the file was put back from a
		// backup, say).
		const held = build(read, [{ at: T0 + 600_000, n: 2 }]);
		let holds = read;
		respond = (cmd, args) => {
			if (cmd === "history_load") return encode(holds).buffer;
			if (cmd !== "history_apply") return undefined;
			const expected = (args.change as { expect: { plays: number; updatedAt: number } }).expect;
			if (expected.plays !== holds.ts.length || expected.updatedAt !== holds.updatedAt) throw HISTORY_CHANGED;
			return holds.ts.length + 1;
		};
		useHistory.getState().reset();
		await useHistory.getState().load("moved");
		holds = held;
		const saved = await mutate("moved", (base) => build(base, [{ at: T0 + 1_200_000, n: 3 }]));
		expect(saved?.ts.length).toBe(3);
		expect(useHistory.getState().dataset?.ts.length).toBe(3);
		const applies = calls.filter((c) => c.cmd === "history_apply").map((c) => (c.args.change as { expect: unknown; insert: PlayRow[] }));
		expect(applies.map((c) => c.expect)).toEqual([
			{ plays: 1, updatedAt: read.updatedAt },
			{ plays: 2, updatedAt: held.updatedAt },
		]);
		expect(applies[1].insert.map((r) => r[2])).toEqual(["Song 3"]);
		useHistory.getState().reset();
	});

	it("sends the podcast log only when it changed, and reads it back", async () => {
		const b = new DatasetBuilder(base);
		b.addPodcast(600_000, T0 + 5_000_000, "Show");
		const withPodcast = b.finish();
		await sqliteSave(withPodcast, base);
		expect((calls[0].args.change as { meta: { extras?: unknown } }).meta.extras).toEqual({ podcasts: withPodcast.podcasts });
		calls.length = 0;
		const later = build(withPodcast, [{ at: T0 + 9_000_000, n: 2 }]);
		await sqliteSave(later, withPodcast);
		expect((calls[0].args.change as { meta: object }).meta).not.toHaveProperty("extras");
		const back = decodeHistory(encode(later), "me")!;
		expect(back.podcasts).toEqual(later.podcasts);
		expect(back.podcastMs).toBe(600_000);
	});

	it("starts over after a save that didn't finish", async () => {
		let fail = true;
		respond = () => {
			if (fail) throw new Error("disk full");
		};
		await expect(sqliteSave(base, null)).rejects.toThrow("disk full");
		fail = false;
		calls.length = 0;
		const next = build(base, [{ at: T0 + 1_000_000, n: 2 }]);
		await sqliteSave(next, base);
		expect((calls[0].args.change as { replace: boolean }).replace).toBe(true);
		expect((calls[0].args.change as { insert: PlayRow[] }).insert).toHaveLength(2);
	});

	it("moves history saved by an earlier version into the database once", async () => {
		const legacy = build(emptyDataset("legacy"), [{ at: T0, n: 3 }]);
		// An earlier version kept history in IndexedDB; that path is used for the demo account.
		await saveDataset({ ...legacy, owner: "demo" });
		const { openDB } = await import("idb");
		const idb = await openDB("spotify-stats", 1);
		await idb.put("datasets", legacy);
		respond = (cmd) => (cmd === "history_load" ? new ArrayBuffer(0) : undefined);
		const loaded = await loadDataset("legacy");
		expect(loaded?.ts.length).toBe(1);
		expect(calls.map((c) => c.cmd)).toEqual(["history_load", "history_apply"]);
		expect((calls[1].args.change as { replace: boolean }).replace).toBe(true);
		expect(await idb.get("datasets", "legacy")).toBeUndefined();
		idb.close();
	});

	it("never overwrites history it couldn't read", async () => {
		respond = (cmd) => {
			if (cmd === "history_load") throw new Error("database is locked");
		};
		useHistory.getState().reset();
		await useHistory.getState().load("locked");
		expect(useHistory.getState()).toMatchObject({ status: "ready", dataset: null, storageError: "database is locked" });
		await expect(mutate("locked", (b) => build(b, [{ at: T0, n: 1 }]))).rejects.toThrow(/can't be saved/);
		expect(calls.filter((c) => c.cmd === "history_apply")).toHaveLength(0);

		respond = (cmd) => (cmd === "history_load" ? encode(base).buffer : undefined);
		await useHistory.getState().retry();
		expect(useHistory.getState().storageError).toBeNull();
		expect(useHistory.getState().dataset?.ts.length).toBe(1);
		useHistory.getState().reset();
	});
});
