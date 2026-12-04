/** localStorage wrappers that never throw (private mode, quota, disabled storage). */
import { keep } from "./keptState";

/**
 * localStorage for the app's own keys, through which every write goes: it never throws, and in
 * the desktop app it also saves a copy of the key outside the WebView (`keptState.ts`). Persisted
 * stores use it as their storage (`createJSONStorage(() => appStorage)`).
 */
export const appStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } = {
	getItem(key) {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	},
	setItem(key, value) {
		try {
			localStorage.setItem(key, value);
		} catch {
			/* storage unavailable: the app still works for this session */
		}
		keep(key, value);
	},
	removeItem(key) {
		try {
			localStorage.removeItem(key);
		} catch {
			/* ignore */
		}
		keep(key, null);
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

interface PersistedStore {
	persist: { getOptions: () => { name?: string; version?: number }; rehydrate: () => Promise<void> | void };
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
	if (typeof window === "undefined") return;
	const { name, version = 0 } = store.persist.getOptions();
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
