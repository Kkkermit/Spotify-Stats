/**
 * Lyrics cache in IndexedDB, so a song is looked up once rather than on every play.
 * Lyrics found are kept for 30 days, "no lyrics" answers for 3 (someone may add them).
 * Everything here is best-effort: if storage is unavailable the app just asks LRCLIB again.
 */
import { openDB, type IDBPDatabase } from "idb";
import { LIMITS, type LyricsRecord } from "./types";

const DB_NAME = "ss.lyrics";
const STORE = "lyrics";
const DAY = 86_400_000;
const TTL_FOUND = 30 * DAY;
const TTL_MISSING = 3 * DAY;
const MAX_ENTRIES = 400;

interface Entry {
	v: 1;
	savedAt: number;
	record: LyricsRecord | null;
}

let dbPromise: Promise<IDBPDatabase> | null = null;
let writes = 0;

function db(): Promise<IDBPDatabase> {
	dbPromise ??= openDB(DB_NAME, 1, {
		upgrade(d) {
			if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
		},
	}).catch((err: unknown) => {
		dbPromise = null;
		throw err;
	});
	return dbPromise;
}

const optionalText = (v: unknown, max: number) => v === null || (typeof v === "string" && v.length <= max);

/** Storage can hold anything (older versions, edits): only well-formed records are used. */
export function isLyricsRecord(v: unknown): v is LyricsRecord {
	if (!v || typeof v !== "object") return false;
	const r = v as Record<string, unknown>;
	return (
		(r.id === null || (typeof r.id === "number" && Number.isSafeInteger(r.id))) &&
		typeof r.instrumental === "boolean" &&
		optionalText(r.plainLyrics, LIMITS.chars) &&
		optionalText(r.syncedLyrics, LIMITS.chars) &&
		optionalText(r.lyricsfile, LIMITS.lyricsfileChars) &&
		(r.source === "lrclib" || r.source === "demo")
	);
}

/** A fresh cached answer (`record` may be null: "LRCLIB has none"), or undefined to ask again. */
export async function readCachedLyrics(key: string, now = Date.now()): Promise<{ record: LyricsRecord | null } | undefined> {
	try {
		const entry = (await (await db()).get(STORE, key)) as Partial<Entry> | undefined;
		if (!entry || entry.v !== 1 || typeof entry.savedAt !== "number") return undefined;
		const record = entry.record ?? null;
		if (record !== null && !isLyricsRecord(record)) return undefined;
		const age = now - entry.savedAt;
		if (age < 0 || age > (record ? TTL_FOUND : TTL_MISSING)) return undefined;
		return { record };
	} catch {
		return undefined;
	}
}

export async function writeCachedLyrics(key: string, record: LyricsRecord | null): Promise<void> {
	try {
		const d = await db();
		await d.put(STORE, { v: 1, savedAt: Date.now(), record } satisfies Entry, key);
		if (++writes % 25 === 0) await prune(d);
	} catch {
		// Quota or private mode: caching is optional.
	}
}

async function prune(d: IDBPDatabase): Promise<void> {
	if ((await d.count(STORE)) <= MAX_ENTRIES) return;
	const ages: [IDBValidKey, number][] = [];
	let cursor = await d.transaction(STORE).store.openCursor();
	while (cursor) {
		const savedAt = (cursor.value as Partial<Entry>)?.savedAt;
		ages.push([cursor.key, typeof savedAt === "number" ? savedAt : 0]);
		cursor = await cursor.continue();
	}
	ages.sort((a, b) => a[1] - b[1]);
	const tx = d.transaction(STORE, "readwrite");
	await Promise.all([...ages.slice(0, ages.length - Math.floor(MAX_ENTRIES * 0.8)).map(([key]) => tx.store.delete(key)), tx.done]);
}

export async function clearLyricsCache(): Promise<void> {
	try {
		await (await db()).clear(STORE);
	} catch {
		// Nothing to clear.
	}
}

/** Test helper. */
export async function _pruneNow(): Promise<void> {
	await prune(await db());
}
