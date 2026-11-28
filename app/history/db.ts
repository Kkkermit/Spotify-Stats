import { openDB, type IDBPDatabase } from "idb";
import type { Dataset } from "./dataset";

const DB_NAME = "spotify-stats";
const STORE = "datasets";

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
	dbPromise ??= openDB(DB_NAME, 1, {
		upgrade(database) {
			if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: "owner" });
		},
	});
	return dbPromise;
}

export async function loadDataset(owner: string): Promise<Dataset | null> {
	try {
		return ((await (await db()).get(STORE, owner)) as Dataset | undefined) ?? null;
	} catch {
		return null;
	}
}

export async function saveDataset(ds: Dataset): Promise<void> {
	await (await db()).put(STORE, ds);
}

export async function deleteDataset(owner: string): Promise<void> {
	await (await db()).delete(STORE, owner);
}

/** Rough on-disk size, shown on the Import page. */
export function datasetBytes(ds: Dataset): number {
	const strings = ds.tracks.reduce((n, t) => n + t.n.length + (t.u?.length ?? 0) + 12, 0) +
		ds.artists.reduce((n, s) => n + s.length, 0) +
		ds.albums.reduce((n, s) => n + s.length, 0);
	return ds.ts.byteLength + ds.ms.byteLength + ds.track.byteLength + ds.flags.byteLength + ds.platform.byteLength + ds.country.byteLength + strings * 2;
}
