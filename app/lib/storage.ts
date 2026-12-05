/** localStorage wrappers that never throw (private mode, quota, disabled storage). */
import { keep, keepDefault } from "./keptState";
import { getLocal, removeLocal, setLocal } from "./webStorage";

/**
 * localStorage for the app's own keys, through which every write goes: it never throws, a value
 * localStorage refuses is still read back for the rest of the session (`webStorage.ts`), and in
 * the desktop app every write also saves a copy of the key outside the WebView (`keptState.ts`).
 * Persisted stores use it as their storage (`createJSONStorage(() => appStorage)`).
 */
export const appStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } = {
	getItem: getLocal,
	// The change is noted first: until the desktop copy has been read, it needs what the key held.
	setItem(key, value) {
		keep(key, value);
		setLocal(key, value);
	},
	removeItem(key) {
		keep(key, null);
		removeLocal(key);
	},
};

export function readJSON<T>(key: string, fallback: T): T {
	try {
		const raw = appStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : fallback;
	} catch {
		return fallback;
	}
}

export function writeJSON(key: string, value: unknown): void {
	appStorage.setItem(key, JSON.stringify(value));
}

export function removeKey(key: string): void {
	appStorage.removeItem(key);
}

/**
 * A persisted store's `migrate`: whatever was stored under another version is taken as it is, for
 * the store's `merge` (which checks every field) to keep what it can use. Without a `migrate`,
 * Zustand drops it, and switching to an older or a newer Statsify and back would reset the store.
 */
export function anyVersion<T>(persisted: unknown): T {
	return persisted as T;
}

interface PersistedStore {
	getInitialState: () => unknown;
	persist: {
		getOptions: () => { name?: string; version?: number; partialize?: (state: never) => unknown };
		rehydrate: () => Promise<void> | void;
	};
}

const persisted: PersistedStore[] = [];

/**
 * Keep a persisted Zustand store in step with the app's other tabs. Each tab holds the whole
 * store in memory and writes all of it back on every change, so without this a tab opened
 * earlier overwrites whatever another tab saved since (a folder made in one tab vanishes when
 * the other pins a playlist). The `storage` event only fires in the other tabs.
 */
export function followOtherTabs(store: PersistedStore): void {
	persisted.push(store);
	const { name, version = 0, partialize = (state: never) => state } = store.persist.getOptions();
	// What the store saves before anything is changed, for the desktop copy (keptState.ts).
	if (name) keepDefault(name, () => JSON.stringify({ state: partialize(store.getInitialState() as never), version }));
	if (typeof window === "undefined") return;
	window.addEventListener("storage", (event) => {
		// A null key means another tab cleared all of the app's storage.
		if (event.key !== name && event.key !== null) return;
		// Only data saved by this version of the app: a tab still running an older (or newer) one
		// would have it migrated and written back, and the two tabs would trade it forever.
		if (event.newValue !== null) {
			try {
				if ((JSON.parse(event.newValue) as { version?: unknown } | null)?.version !== version) return;
			} catch {
				return;
			}
		}
		void store.persist.rehydrate();
	});
}

/** Read every persisted store from storage again (storage was just put back, `keptState.ts`). */
export async function rehydrateStores(): Promise<void> {
	await Promise.all(persisted.map((store) => store.persist.rehydrate()));
}

/** Tests only: the persisted stores, as `followOtherTabs` registered them. */
export function persistedStoresForTests(): readonly PersistedStore[] {
	return persisted;
}
