/**
 * Where listening history is kept.
 *
 * - Desktop app: a SQLite database file in the app's data folder (see docs/DATABASE.md),
 *   written incrementally. History saved by earlier versions in the WebView's IndexedDB is
 *   moved into it the first time an account loads.
 * - Browser build, and demo mode everywhere: IndexedDB, one record per account.
 */
import { openDB, type IDBPDatabase } from "idb";
import { IS_DESKTOP } from "../lib/env";
import { isValidDataset, sanitizePodcasts, type Dataset } from "./dataset";
import { HISTORY_CHANGED, sqliteDelete, sqliteInfo, sqliteLoad, sqliteSave, type StorageInfo } from "./sqlite";

const DB_NAME = "spotify-stats";
const STORE = "datasets";

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
	dbPromise ??= openDB(DB_NAME, 1, {
		upgrade(database) {
			if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: "owner" });
		},
	}).catch((err: unknown) => {
		dbPromise = null;
		throw err;
	});
	return dbPromise;
}

async function idbLoad(owner: string): Promise<Dataset | null> {
	const ds = ((await (await db()).get(STORE, owner)) as Dataset | undefined) ?? null;
	if (ds && "podcasts" in ds) {
		const podcasts = sanitizePodcasts(ds.podcasts);
		if (podcasts) ds.podcasts = podcasts;
		else delete ds.podcasts;
	}
	return ds;
}

async function idbDelete(owner: string): Promise<void> {
	await (await db()).delete(STORE, owner);
}

/** The desktop database holds real accounts; the demo's generated history stays in IndexedDB. */
const usesDatabase = (owner: string) => IS_DESKTOP && owner !== "demo";

/**
 * Load `owner`'s history, or null if there is none. Throws if storage can't be read, so the
 * caller doesn't mistake "unreadable" for "empty" and overwrite real history.
 */
export async function loadDataset(owner: string): Promise<Dataset | null> {
	// The demo's history is generated, so an unreadable one is simply made again.
	if (owner === "demo") return idbLoad(owner).catch(() => null);
	if (!usesDatabase(owner)) return idbLoad(owner);
	const stored = await sqliteLoad(owner);
	if (stored) return stored;
	// First run with the database: bring over history saved by an earlier version, if readable.
	const legacy = await idbLoad(owner).catch(() => null);
	if (legacy && isValidDataset(legacy) && legacy.owner === owner) {
		await sqliteSave(legacy, null);
		await idbDelete(owner).catch(() => undefined);
		return legacy;
	}
	return null;
}

/**
 * Another tab saved (or erased) this account's history after it was read here, or on the desktop,
 * the database no longer holds the history a save was computed from.
 */
export class HistoryChangedError extends Error {
	constructor() {
		super("Listening history was changed in another tab.");
		this.name = "HistoryChangedError";
	}
}

/** Whether `stored` is still the history `prev` was read from (an unreadable record is fair game). */
function unchangedSince(stored: unknown, prev: Dataset | null): boolean {
	if (stored === undefined || stored === null) return prev === null;
	if (!isValidDataset(stored)) return true;
	return Boolean(prev && stored.updatedAt === prev.updatedAt && stored.ts.length === prev.ts.length);
}

/**
 * Save `next`. `prev` is what storage held before (null if nothing), for incremental writes.
 * In the browser every tab of the app keeps the whole history in memory and writes all of it, so
 * the write is refused (HistoryChangedError) if storage no longer holds `prev`: otherwise a tab
 * opened before an import would put back the history from before it on its next sync.
 */
export async function saveDataset(next: Dataset, prev: Dataset | null = null): Promise<void> {
	if (usesDatabase(next.owner)) {
		try {
			await sqliteSave(next, prev);
		} catch (err) {
			throw err === HISTORY_CHANGED ? new HistoryChangedError() : err;
		}
		return;
	}
	const tx = (await db()).transaction(STORE, "readwrite");
	if (!unchangedSince(await tx.store.get(next.owner), prev)) throw new HistoryChangedError();
	await tx.store.put(next);
	await tx.done;
}

export async function deleteDataset(owner: string): Promise<void> {
	if (usesDatabase(owner)) {
		await sqliteDelete(owner);
		await idbDelete(owner).catch(() => undefined);
	} else {
		await idbDelete(owner);
	}
}

/** Where the history lives and how big it is (desktop only). */
export async function storageInfo(): Promise<StorageInfo | null> {
	if (!IS_DESKTOP) return null;
	return sqliteInfo().catch(() => null);
}

/** Rough on-disk size, shown on the Import page. */
export function datasetBytes(ds: Dataset): number {
	const strings =
		ds.tracks.reduce((n, t) => n + t.n.length + (t.u?.length ?? 0) + (t.i?.length ?? 0) + 12, 0) +
		ds.artists.reduce((n, s) => n + s.length, 0) +
		ds.albums.reduce((n, s) => n + s.length, 0);
	return ds.ts.byteLength + ds.ms.byteLength + ds.track.byteLength + ds.flags.byteLength + ds.platform.byteLength + ds.country.byteLength + strings * 2;
}
