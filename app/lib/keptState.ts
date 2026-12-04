/**
 * Desktop app: a copy of what Statsify keeps in localStorage (settings and the Client ID, the
 * sign-in, folders and pins, lyrics timing, where songs stopped...) in a file the Rust shell
 * writes in the app's data folder, beside the listening-history database
 * (`src-tauri/src/app_state.rs`). On start-up, whatever the WebView's storage lost is put back.
 *
 * The WebView saves localStorage to disk a while after each change, and Windows ends the app
 * abruptly when it shuts down and when the installer updates it. So the WebView can miss its
 * latest writes (a refresh token Spotify has already replaced: the next start is signed out) or
 * find its storage unreadable and start again empty: no settings, no Client ID, no sign-in, while
 * the history was safe in its database. The file is written at once and atomically, so where the
 * two disagree on start-up, the file is right.
 *
 * Removed keys are saved too (`null`), so a sign-out the WebView lost can't sign anyone back in.
 * The browser build has nothing of this: its storage is the browser's own.
 */
import { IS_DESKTOP } from "./env";
import { invokeDesktop } from "./platform";

/** Caches and passing state, cheap to lose: the rest of `ss.*` is kept. */
const NOT_KEPT = new Set(["ss.art", "ss.accentVars", "ss.auth.pending"]);

/** Saved at most this often (ms): where the playing song is changes with every poll. */
const SAVE_EVERY: Record<string, number> = { "ss.resume": 30_000 };

/** After a failed save, try again this long after (ms). */
const RETRY_MS = 5_000;

/** How long start-up waits for the file (ms) before going on without it. */
const LOAD_TIMEOUT_MS = 3_000;

export function isKept(key: string): boolean {
	return key.startsWith("ss.") && key.length > 3 && !NOT_KEPT.has(key);
}

/** Changes not yet saved: key → value, or null for a removed key. */
const pending = new Map<string, string | null>();
/** When each key was last sent. */
const sentAt = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
/** When the timer fires. */
let timerAt = 0;
let saving: Promise<void> | null = null;
let failedAt = 0;

function dueAt(key: string): number {
	const every = SAVE_EVERY[key] ?? 0;
	return Math.max((sentAt.get(key) ?? 0) + every, failedAt ? failedAt + RETRY_MS : 0);
}

function schedule(): void {
	if (saving || pending.size === 0) return;
	const next = Math.max(Date.now(), Math.min(...[...pending.keys()].map(dueAt)));
	// A change due sooner (a sign-in while a song's position waits its turn) doesn't wait for it.
	if (timer) {
		if (timerAt <= next) return;
		clearTimeout(timer);
	}
	timerAt = next;
	timer = setTimeout(() => {
		timer = null;
		void save(false);
	}, next - Date.now());
}

/** Send the pending changes that are due (all of them with `all`), one save at a time. */
function save(all: boolean): Promise<void> {
	if (saving) return saving.then(() => (all ? save(true) : undefined));
	const now = Date.now();
	const changes: Record<string, string | null> = {};
	for (const [key, value] of pending) {
		if (all || dueAt(key) <= now) changes[key] = value;
	}
	const keys = Object.keys(changes);
	if (keys.length === 0) {
		schedule();
		return Promise.resolve();
	}
	for (const key of keys) {
		pending.delete(key);
		sentAt.set(key, now);
	}
	saving = invokeDesktop<void>("state_save", { changes }).then(
		() => {
			failedAt = 0;
		},
		() => {
			// Put back what failed, unless a newer change to the same key came in meanwhile.
			for (const key of keys) if (!pending.has(key)) pending.set(key, changes[key]);
			failedAt = Date.now();
		},
	);
	return saving.finally(() => {
		saving = null;
		schedule();
	});
}

/** Note a change to a localStorage key. A kept one is saved to the file at once (desktop only). */
export function keep(key: string, value: string | null): void {
	if (!IS_DESKTOP || !isKept(key)) return;
	pending.set(key, value);
	schedule();
}

/** Save every pending change now: the window is being hidden or closed, or a test wants it done. */
export function flushKept(): Promise<void> {
	if (timer) {
		clearTimeout(timer);
		timer = null;
	}
	return save(true);
}

function storageKeys(): string[] {
	try {
		return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(
			(k): k is string => k !== null,
		);
	} catch {
		return [];
	}
}

function read(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise((resolve, reject) => {
		const id = setTimeout(() => reject(new Error("timed out")), ms);
		promise.then(
			(value) => {
				clearTimeout(id);
				resolve(value);
			},
			(err: unknown) => {
				clearTimeout(id);
				reject(err instanceof Error ? err : new Error(String(err)));
			},
		);
	});
}

/**
 * Desktop start-up, before anything reads storage: put back what the WebView lost, and save
 * what it holds that the file doesn't have yet (the first start of a version that keeps it).
 * Resolves with the keys it changed in localStorage; never throws. Without the file (it can't be
 * read, or doesn't answer in time) storage stays as it is and later changes are still saved.
 */
export async function restoreKeptState(timeoutMs = LOAD_TIMEOUT_MS): Promise<string[]> {
	if (!IS_DESKTOP) return [];
	let saved: unknown;
	try {
		saved = await withTimeout(invokeDesktop<unknown>("state_load"), timeoutMs);
	} catch {
		return [];
	}
	if (!saved || typeof saved !== "object" || Array.isArray(saved)) return [];
	const entries = new Map<string, string | null>();
	for (const [key, value] of Object.entries(saved)) {
		if (isKept(key) && (typeof value === "string" || value === null)) entries.set(key, value);
	}
	const changed: string[] = [];
	for (const [key, value] of entries) {
		if (read(key) === value) continue;
		try {
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, value);
			changed.push(key);
		} catch {
			/* storage unavailable: the app runs on what it has */
		}
	}
	for (const key of storageKeys()) {
		if (isKept(key) && !entries.has(key)) keep(key, read(key));
	}
	return changed;
}

if (IS_DESKTOP && typeof window !== "undefined") {
	// Hiding to the tray or closing: save now rather than in a few seconds.
	window.addEventListener("pagehide", () => void flushKept());
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") void flushKept();
	});
}

/** Tests only: forget everything pending. */
export function resetKeptForTests(): void {
	if (timer) clearTimeout(timer);
	timer = null;
	saving = null;
	failedAt = 0;
	pending.clear();
	sentAt.clear();
}
