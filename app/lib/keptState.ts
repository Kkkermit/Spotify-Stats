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
 * the history was safe in its database.
 *
 * Which of the two is right goes by the file's generation, which counts up with every write and
 * is noted in localStorage (`ss.kept`) after each save:
 * - localStorage behind the file (or empty): it lost writes, and the file is put back.
 * - level with it: the file has everything this version saved, so where localStorage differs it
 *   was changed without the file, by an older Statsify that doesn't keep it (switching versions
 *   back and forth), and localStorage is copied to the file.
 * Removed keys are saved too (`null`), so a sign-out the WebView lost can't sign anyone back in.
 * Nothing is saved until the file has been read, so a file that is slow or can't be read yet is
 * never overwritten with what an emptied WebView holds; and when the file turns out to be ahead,
 * it also wins over what the app changed meanwhile on a value the WebView had lost (a refresh
 * refused for a spent token, which signs out), keeping only the fields such a change touched in
 * a persisted store's value. A change made on what the file holds (signing out, trying the demo)
 * is the newest of all and stands. A token refresh waits for the file (`whenKeptRead`) too.
 *
 * The browser build has nothing of this: its storage is the browser's own.
 */
import { IS_DESKTOP } from "./env";
import { invokeDesktop } from "./platform";
import { getLocal, localBehind, removeLocal, setLocal } from "./webStorage";

/** The file's generation as of the last save that reached it (not itself kept). */
export const MARKER_KEY = "ss.kept";

/** Caches and passing state, cheap to lose: the rest of `ss.*` is kept. */
const NOT_KEPT = new Set(["ss.art", "ss.accentVars", "ss.auth.pending", MARKER_KEY]);

/** Saved at most this often (ms): where the playing song is changes with every poll. */
const SAVE_EVERY: Record<string, number> = { "ss.resume": 30_000 };

/** After a failed save, try again this long after (ms). */
const RETRY_MS = 5_000;

/** Reading the file is tried again this long after a failure (ms), doubling up to a minute. */
const LOAD_RETRY_MS = 2_000;

/** How long start-up waits for the file (ms) before showing the app without it. */
const LOAD_TIMEOUT_MS = 3_000;

/** A save the shell hasn't answered after this long (ms) counts as failed (a hung disk or share). */
const SAVE_TIMEOUT_MS = 15_000;

/** The largest value the shell takes, in UTF-8 bytes (`MAX_VALUE` in app_state.rs). */
const MAX_VALUE_BYTES = 1024 * 1024;

/**
 * A read the shell hasn't answered after this long (ms) is asked again beside it: one answer that
 * got lost must not stop the file being read, and so saved to, for the rest of the session. A
 * slow read can still answer, and whichever answers first counts.
 */
const READ_AGAIN_MS = 10_000;

/** At most this many reads unanswered at once, so a shell that is stuck isn't asked again and again. */
const MAX_READS = 2;

/** The keys the shell accepts (`valid_key` in app_state.rs): anything else would fail every save. */
const KEY_SHAPE = /^ss\.[A-Za-z0-9._-]{1,61}$/;

export function isKept(key: string): boolean {
	return KEY_SHAPE.test(key) && !NOT_KEPT.has(key);
}

/** Too big for the shell: it stays in localStorage only, rather than failing every save. */
function tooBig(value: string | null): boolean {
	if (value === null || value.length * 3 <= MAX_VALUE_BYTES) return false;
	return new TextEncoder().encode(value).length > MAX_VALUE_BYTES;
}

/** Time that only moves forward: the wall clock can be set back (a time sync at boot). */
const clock = () => performance.now();

interface Saved {
	generation: number;
	entries: Map<string, string | null>;
}

/** Changes not yet saved: key → value, or null for a removed key. */
const pending = new Map<string, string | null>();
/** When each throttled key (`SAVE_EVERY`) was last sent, on `clock`. */
const sentAt = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
/** When the timer fires. */
let timerAt = 0;
let saving: Promise<void> | null = null;
let failedAt = 0;
/** The file has been read and storage put in step with it: saving may begin. */
let ready = false;
let loading: Promise<string[]> | null = null;
/** The app went on screen before the file answered. */
let startedWithout = false;
/** Told about keys put back after the app was already on screen (the file answered late). */
let lateListener: ((keys: string[]) => void) | null = null;
/** What the last restore put back into localStorage (to put back again: `putBackRestored`). */
const restored = new Map<string, string | null>();
/** Waiting for the file to be read (`whenKeptRead`). */
const readWaiters = new Set<() => void>();
/** Before the file was read: what each key changed since held before the change (null: nothing). */
const bases = new Map<string, string | null>();
/** Restored keys whose value is a merge with a change made meanwhile, still to be saved. */
const merged = new Set<string>();
/** What each persisted store saves before anything is changed (`lib/storage.ts`). */
const defaults = new Map<string, () => string>();

function dueAt(key: string): number {
	const every = SAVE_EVERY[key];
	const sent = sentAt.get(key);
	return Math.max(every && sent !== undefined ? sent + every : 0, failedAt ? failedAt + RETRY_MS : 0);
}

function schedule(): void {
	if (!ready || saving || pending.size === 0) return;
	const now = clock();
	const next = Math.max(now, Math.min(...[...pending.keys()].map(dueAt)));
	// A change due sooner (a sign-in while a song's position waits its turn) doesn't wait for it.
	if (timer) {
		if (timerAt <= next) return;
		clearTimeout(timer);
	}
	timerAt = next;
	timer = setTimeout(() => {
		timer = null;
		void save(false);
	}, next - now);
}

function readMarker(): number {
	const n = Number(read(MARKER_KEY));
	return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function writeMarker(generation: number): void {
	try {
		// A value localStorage refused (full) lives only in memory: it is behind the file.
		if (localBehind()) localStorage.removeItem(MARKER_KEY);
		else localStorage.setItem(MARKER_KEY, String(generation));
	} catch {
		/* storage unavailable: the next start trusts the file */
	}
}

/** Send the pending changes that are due (all of them with `all`), one save at a time. */
function save(all: boolean): Promise<void> {
	if (!ready) return loading ? loading.then(() => save(all)) : Promise.resolve();
	if (saving) return saving.then(() => (all ? save(true) : undefined));
	const now = clock();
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
		if (SAVE_EVERY[key]) sentAt.set(key, now);
	}
	saving = withTimeout(invokeDesktop<unknown>("state_save", { changes }), SAVE_TIMEOUT_MS).then(
		(generation) => {
			failedAt = 0;
			if (typeof generation === "number" && Number.isSafeInteger(generation) && generation > 0) writeMarker(generation);
		},
		() => {
			// Put back what failed, unless a newer change to the same key came in meanwhile.
			for (const key of keys) if (!pending.has(key)) pending.set(key, changes[key]);
			failedAt = clock();
		},
	);
	return saving.finally(() => {
		saving = null;
		schedule();
	});
}

/**
 * Note a change to a localStorage key, before it is written: until the file has been read, what
 * the key held is needed (`reconcile`). A kept one is saved to the file at once (desktop only).
 */
export function keep(key: string, value: string | null): void {
	if (!IS_DESKTOP || !isKept(key)) return;
	if (tooBig(value)) {
		console.warn(`${key} is too large to keep a copy of; it stays in the app's storage only.`);
		return;
	}
	if (!ready && !bases.has(key)) bases.set(key, getLocal(key));
	pending.set(key, value);
	schedule();
}

/**
 * Register what a persisted store saves before anything is changed (its `{ state, version }`
 * JSON): a change made to it on an emptied WebView, before the file was read, then keeps the
 * file's other fields.
 */
export function keepDefault(key: string, value: () => string): void {
	defaults.set(key, value);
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

/** The file's answer, if it is one: anything else counts as a failed read. */
function parseSaved(raw: unknown): Saved | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const { generation, entries } = raw as { generation?: unknown; entries?: unknown };
	if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 0) return null;
	if (!entries || typeof entries !== "object" || Array.isArray(entries)) return null;
	const map = new Map<string, string | null>();
	for (const [key, value] of Object.entries(entries)) {
		if (isKept(key) && (typeof value === "string" || value === null)) map.set(key, value);
	}
	return { generation, entries: map };
}

interface StoreValue {
	state: Record<string, unknown>;
	version: number;
}

/** A persisted store's saved value (`{ state, version }`), or null. */
function parseStore(raw: string | null | undefined): StoreValue | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as Partial<StoreValue> | null;
		if (!value || typeof value !== "object" || typeof value.version !== "number") return null;
		if (!value.state || typeof value.state !== "object" || Array.isArray(value.state)) return null;
		return value as StoreValue;
	} catch {
		return null;
	}
}

function defaultOf(key: string): string | null {
	try {
		return defaults.get(key)?.() ?? null;
	} catch {
		return null;
	}
}

/**
 * The file's value of a persisted store, with the fields `mine` changed from `base` (what storage
 * held under the change, or the store's defaults if nothing) laid over it; undefined unless all
 * three are that store's values at the same version.
 */
function mergeStore(key: string, base: string | null, mine: string | null, theirs: string | null): string | undefined {
	const b = parseStore(base ?? defaultOf(key));
	const m = parseStore(mine);
	const t = parseStore(theirs);
	if (!b || !m || !t || b.version !== m.version || m.version !== t.version) return undefined;
	const state = new Map(Object.entries(t.state));
	for (const [field, value] of Object.entries(m.state)) {
		if (JSON.stringify(value) !== JSON.stringify(b.state[field])) state.set(field, value);
	}
	return JSON.stringify({ ...t, state: Object.fromEntries(state) });
}

/**
 * Put storage and the file in step (see the top of this file). Returns the keys put back.
 *
 * Where the file is ahead, its values win over what changed since start-up too (`pending`) when
 * the change was made on a value the WebView had lost: the app was running on stale or emptied
 * storage, so a sign-out after a refresh refused for a spent token, or settings saved over an
 * empty screen, must not replace what the file kept (a store keeps the fields the change touched,
 * laid over the file's value). A change made on what the file holds (the user signing out, or
 * trying the demo, meanwhile) is the newest of all, as is any change where storage is level.
 */
function reconcile(saved: Saved): string[] {
	const changed: string[] = [];
	let complete = true;
	const local = new Map(
		storageKeys()
			.filter(isKept)
			.map((key) => [key, read(key)] as const),
	);
	// What storage held before anything in this run changed it: what those changes were made on.
	const before = new Map(local);
	for (const [key, base] of bases) {
		if (base === null) before.delete(key);
		else before.set(key, base);
	}
	// A WebView holding none of Statsify's keys lost them, whatever its note says (an older version
	// that signed out still had its settings): it never gets to erase the file, whatever the app
	// has written since.
	const emptied = before.size === 0 && [...saved.entries.values()].some((value) => value !== null);
	restored.clear();
	merged.clear();
	if (saved.generation > readMarker() || emptied) {
		for (const [key, file] of saved.entries) {
			let value = file;
			if (pending.has(key)) {
				// Changed from what the file holds: the change stands.
				if ((before.get(key) ?? null) === file) continue;
				const mine = mergeStore(key, before.get(key) ?? null, pending.get(key) ?? null, file);
				pending.delete(key);
				if (mine !== undefined) {
					value = mine;
					pending.set(key, mine);
					merged.add(key);
				}
			}
			if ((local.get(key) ?? null) === value) continue;
			// Refused by localStorage (full), it is still what the app reads this session
			// (webStorage.ts); and the next start must not take this storage as level with the file,
			// or the key would be erased from the file as removed.
			if (value === null) removeLocal(key);
			else if (!setLocal(key, value)) complete = false;
			changed.push(key);
			restored.set(key, value);
		}
		// Keys the file doesn't know yet (a feature newer than the file's last write).
		for (const [key, value] of local) if (!saved.entries.has(key) && !pending.has(key)) pending.set(key, value);
	} else {
		for (const [key, value] of local) {
			if (!pending.has(key) && saved.entries.get(key) !== value) pending.set(key, value);
		}
		for (const [key, value] of saved.entries) {
			if (value !== null && !local.has(key) && !pending.has(key)) pending.set(key, null);
		}
	}
	for (const [key, value] of pending) if (tooBig(value)) pending.delete(key);
	if (complete && pending.size === 0) writeMarker(saved.generation);
	bases.clear();
	return changed;
}

/**
 * Write what the last restore put back into localStorage again, dropping changes made to those
 * keys since: a session change after a late restore makes some stores clear themselves (where
 * songs stopped), and the restored account's values must survive that.
 */
export function putBackRestored(): void {
	for (const [key, value] of restored) {
		// A merge with a change made before the file was read still has to reach the file.
		if (merged.has(key)) pending.set(key, value);
		else pending.delete(key);
		if (value === null) removeLocal(key);
		else setLocal(key, value);
	}
}

/** Whether the file has been read (always, outside the desktop app). */
export function keptRead(): boolean {
	return !IS_DESKTOP || ready;
}

/** Resolves once the file has been read, or after `maxMs` without it. */
export function whenKeptRead(maxMs: number): Promise<void> {
	if (keptRead()) return Promise.resolve();
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(id);
			readWaiters.delete(done);
			resolve();
		};
		const id = setTimeout(done, maxMs);
		readWaiters.add(done);
	});
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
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
 * Read the file until it gives an answer (it may be locked for a while). A read that doesn't
 * answer is asked again beside it (`READ_AGAIN_MS`, `MAX_READS`).
 */
async function readFile(): Promise<Saved> {
	let unanswered = 0;
	let found: (saved: Saved) => void = () => undefined;
	const answered = new Promise<Saved>((resolve) => (found = resolve));
	const ask = () => {
		unanswered += 1;
		return invokeDesktop<unknown>("state_load")
			.then(parseSaved, () => null)
			.then((saved) => {
				unanswered -= 1;
				if (saved) found(saved);
				return saved !== null;
			});
	};
	const anyAnswer = answered.then(() => true);
	for (let wait = LOAD_RETRY_MS; ; wait = Math.min(wait * 2, 60_000)) {
		const read = unanswered < MAX_READS ? ask() : anyAnswer;
		const outcome = await Promise.race([anyAnswer, read, sleep(READ_AGAIN_MS).then(() => undefined)]);
		if (outcome === true) return answered;
		// Not readable yet: try again in a while. No answer yet (undefined): ask again now.
		if (outcome === false) await Promise.race([sleep(wait), answered]);
	}
}

/** Read the file, then put storage in step with it. */
async function loadAndReconcile(): Promise<string[]> {
	const changed = reconcile(await readFile());
	ready = true;
	for (const done of [...readWaiters]) done();
	schedule();
	return changed;
}

/**
 * Desktop start-up, before anything reads storage: put back what the WebView lost (or copy over
 * what an older Statsify changed without the file). Resolves with the keys it changed in
 * localStorage, or with none if the file hasn't answered within `timeoutMs`: the app then starts
 * on what it has, nothing is saved until the file answers, and `onLateRestore` hears what was put
 * back then. Never throws.
 */
export async function restoreKeptState(timeoutMs = LOAD_TIMEOUT_MS): Promise<string[]> {
	if (!IS_DESKTOP) return [];
	loading ??= loadAndReconcile().then((keys) => {
		if (startedWithout && keys.length > 0) lateListener?.(keys);
		return keys;
	});
	const timedOut = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
	const keys = await Promise.race([loading, timedOut]);
	if (keys) return keys;
	startedWithout = true;
	return [];
}

/** Hear about keys put back after start-up gave up waiting for the file. */
export function onLateRestore(listener: (keys: string[]) => void): void {
	lateListener = listener;
}

if (IS_DESKTOP && typeof window !== "undefined") {
	// Hiding to the tray or closing: save now rather than in a few seconds.
	window.addEventListener("pagehide", () => void flushKept());
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") void flushKept();
	});
}

/** Tests only: forget everything pending, and read the file again on the next restore. */
export function resetKeptForTests(): void {
	if (timer) clearTimeout(timer);
	timer = null;
	timerAt = 0;
	saving = null;
	failedAt = 0;
	ready = false;
	loading = null;
	startedWithout = false;
	lateListener = null;
	pending.clear();
	sentAt.clear();
	restored.clear();
	readWaiters.clear();
	bases.clear();
	merged.clear();
}
