/**
 * Developer log: everything the app does, for troubleshooting (right-click → Developer log).
 *
 * Captures errors, console output, network requests, desktop commands (Tauri IPC), navigation
 * and app events. Kept in memory only (cleared on reload), capped in size, and never sent
 * anywhere; Export saves it to a file the user chooses to share.
 *
 * Because exports get shared, secrets never enter the log: access/refresh tokens, authorisation
 * codes, OAuth state, PKCE verifiers and Authorization headers are masked in messages, URLs,
 * bodies and data alike, whether they arrive as fields or inside free text.
 */
import { create } from "zustand";

export type LogKind = "error" | "warn" | "info" | "debug" | "api" | "ipc" | "event" | "nav";

export interface LogEntry {
	id: number;
	/** Epoch ms. */
	t: number;
	kind: LogKind;
	/** Where it came from: "console", "spotify", "lrclib", "player", "history"... */
	source: string;
	message: string;
	data?: unknown;
	/** Network and desktop calls. */
	method?: string;
	url?: string;
	status?: number | string;
	ms?: number;
	ok?: boolean;
}

const MAX_ENTRIES = 1500;
/** Rough cap on the log's size in memory (serialized characters). */
const MAX_CHARS = 6_000_000;
const MAX_DATA_CHARS = 8_000;
const MAX_MESSAGE_CHARS = 2_000;
/** Text past this point is never shown, so it isn't scanned for secrets either. */
const MAX_SCAN_CHARS = 100_000;
const MASK = "•••";

interface Limits {
	string: number;
	items: number;
	depth: number;
}
/** Tried in order until the data fits: big responses keep their shape, just with less in them. */
const LEVELS: Limits[] = [
	{ string: 600, items: 25, depth: 6 },
	{ string: 200, items: 8, depth: 5 },
	{ string: 80, items: 3, depth: 4 },
];

/**
 * Names of fields and parameters that hold secrets, snake_case or camelCase. `expectedState` is
 * the OAuth state handed to the desktop sign-in listener.
 */
const SECRET_KEY =
	/^(?:(?:access|refresh|id)_?token|token|code|(?:code_?)?verifier|client_?secret|authorization|password|(?:expected_?)?state|cookie|set-cookie)$/i;

let nextId = 1;
let entries: LogEntry[] = [];
let chars = 0;
let version = 0;
const sizes = new Map<number, number>();
const listeners = new Set<() => void>();
let notifyQueued = false;

function notify() {
	version++;
	if (notifyQueued) return;
	notifyQueued = true;
	// Batched: a burst of requests re-renders the open log once per frame, not per entry.
	const run = () => {
		notifyQueued = false;
		listeners.forEach((l) => l());
	};
	if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
	else setTimeout(run, 16);
}

/**
 * Mask secrets inside free text: bearer tokens, `key=value` URL and form parameters, and
 * `"key": "value"` JSON fields. The patterns are linear, so crafted text can't stall them.
 */
export function redactText(text: string): string {
	return text
		.replace(/\bBearer\s+[^\s"',;]+/gi, `Bearer ${MASK}`)
		.replace(/(^|[?&#])([\w-]+)=[^&#\s"'<>]*/g, (match, sep: string, key: string) => (SECRET_KEY.test(key) ? `${sep}${key}=${MASK}` : match))
		.replace(/"([\w-]+)"(\s*:\s*)"(?:[^"\\]|\\.)*"/g, (match, key: string, colon: string) => (SECRET_KEY.test(key) ? `"${key}"${colon}"${MASK}"` : match));
}

const redactHead = (text: string) => redactText(text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text);

/** Mask secrets in a URL (or in the whole text, if it doesn't parse) and keep it short. */
export function redactUrl(url: string): string {
	let out = url;
	try {
		const u = new URL(url, "http://local.invalid");
		for (const key of new Set(u.searchParams.keys())) if (SECRET_KEY.test(key)) u.searchParams.set(key, MASK);
		out = u.origin === "http://local.invalid" ? `${u.pathname}${u.search}` : u.toString();
	} catch {
		// Not a URL after all: it is masked as plain text below.
	}
	// Also covers fragments (#access_token=…) and turns the percent-encoded mask back into dots.
	out = redactHead(out);
	return out.length > 500 ? `${out.slice(0, 500)}…` : out;
}

/** A file path with the user's home folder, which carries their account name, shown as `~`. */
export function withoutHome(path: string): string {
	return path.replace(/^(?:\/home\/|\/Users\/|[a-z]:[\\/]Users[\\/])[^/\\]+/i, "~");
}

/** Null, undefined and booleans reveal nothing, and keep fields like `authorization: undefined` readable. */
const isSecretField = (key: string, value: unknown) => SECRET_KEY.test(key) && value != null && typeof value !== "boolean";

/**
 * A copy that is safe and small enough to keep: secrets masked, strings and lists shortened,
 * binary data summarised, depth limited. `ancestors` holds the objects being copied above this
 * one, so a real loop is cut while a value that merely appears twice is copied both times.
 */
export function sanitize(value: unknown, depth = 0, ancestors = new WeakSet<object>(), limits: Limits = LEVELS[0]): unknown {
	if (value == null || typeof value === "number" || typeof value === "boolean") return value;
	if (typeof value === "string") {
		const text = redactHead(value);
		return text.length > limits.string ? `${text.slice(0, limits.string)}… (${value.length} chars)` : text;
	}
	if (typeof value === "bigint") return String(value);
	if (typeof value === "function" || typeof value === "symbol") return undefined;
	if (value instanceof Error) {
		const stack = value.stack?.split("\n").slice(0, 12).join("\n");
		return { name: value.name, message: redactHead(value.message), stack: stack === undefined ? undefined : redactHead(stack) };
	}
	if (value instanceof ArrayBuffer) return `[binary, ${value.byteLength} bytes]`;
	if (ArrayBuffer.isView(value)) return `[${value.constructor.name}, ${value.byteLength} bytes]`;
	if (typeof URLSearchParams !== "undefined" && value instanceof URLSearchParams) {
		const o: Record<string, unknown> = {};
		value.forEach((v, k) => (o[k] = SECRET_KEY.test(k) ? MASK : sanitize(v, depth + 1, ancestors, limits)));
		return o;
	}
	if (typeof value !== "object") return String(value);
	if (ancestors.has(value)) return "[circular]";
	if (depth >= limits.depth) return Array.isArray(value) ? `[${value.length} items]` : "{…}";
	ancestors.add(value);
	let out: unknown;
	if (Array.isArray(value)) {
		const head = value.slice(0, limits.items).map((v) => sanitize(v, depth + 1, ancestors, limits));
		out = value.length > limits.items ? [...head, `… ${value.length - limits.items} more`] : head;
	} else {
		const fields: Record<string, unknown> = {};
		let n = 0;
		for (const [k, v] of Object.entries(value)) {
			if (n++ >= 60) {
				fields["…"] = "more fields";
				break;
			}
			fields[k] = isSecretField(k, v) ? MASK : sanitize(v, depth + 1, ancestors, limits);
		}
		out = fields;
	}
	ancestors.delete(value);
	return out;
}

function jsonLength(v: unknown): number {
	try {
		return (JSON.stringify(v) ?? "").length;
	} catch {
		return Number.POSITIVE_INFINITY;
	}
}

/** Sanitized data that fits MAX_DATA_CHARS: shrunk level by level, and as a last resort cut as text. */
function compactData(data: unknown): unknown {
	let out: unknown;
	for (const limits of LEVELS) {
		out = sanitize(data, 0, new WeakSet(), limits);
		if (jsonLength(out) <= MAX_DATA_CHARS) return out;
	}
	let text: string;
	try {
		text = JSON.stringify(out) ?? "";
	} catch {
		text = String(out);
	}
	return `${text.slice(0, MAX_DATA_CHARS)}… (${text.length} chars, shortened)`;
}

/** Add an entry. Text and data are sanitized and size-capped here, so callers can pass anything. */
export function log(entry: Omit<LogEntry, "id" | "t">): void {
	const message = redactHead(entry.message);
	const e: LogEntry = {
		...entry,
		id: nextId++,
		t: Date.now(),
		message: message.length > MAX_MESSAGE_CHARS ? `${message.slice(0, MAX_MESSAGE_CHARS)}…` : message,
		url: entry.url ? redactUrl(entry.url) : undefined,
		data: entry.data === undefined ? undefined : compactData(entry.data),
	};
	const measured = jsonLength(e);
	const size = Number.isFinite(measured) ? measured : 1_000;
	entries.push(e);
	sizes.set(e.id, size);
	chars += size;
	while (entries.length > MAX_ENTRIES || chars > MAX_CHARS) {
		const old = entries.shift();
		if (!old) break;
		chars -= sizes.get(old.id) ?? 0;
		sizes.delete(old.id);
	}
	notify();
}

export const devlog = {
	error: (source: string, message: string, data?: unknown) => log({ kind: "error", source, message, data }),
	warn: (source: string, message: string, data?: unknown) => log({ kind: "warn", source, message, data }),
	info: (source: string, message: string, data?: unknown) => log({ kind: "info", source, message, data }),
	event: (source: string, message: string, data?: unknown) => log({ kind: "event", source, message, data }),
	nav: (path: string) => log({ kind: "nav", source: "router", message: redactUrl(path) }),
};

export function clearDevlog(): void {
	entries = [];
	sizes.clear();
	chars = 0;
	notify();
}

export function getDevlog(): readonly LogEntry[] {
	return entries;
}

export function subscribeDevlog(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function devlogVersion(): number {
	return version;
}

function describeArgs(args: unknown[]): { message: string; data?: unknown } {
	const parts: string[] = [];
	const extra: unknown[] = [];
	for (const a of args) {
		if (typeof a === "string") parts.push(a);
		else if (a instanceof Error) {
			parts.push(`${a.name}: ${a.message}`);
			extra.push(a);
		} else if (typeof a === "number" || typeof a === "boolean" || a == null) parts.push(String(a));
		else extra.push(a);
	}
	return { message: parts.join(" ") || "(object)", data: extra.length === 0 ? undefined : extra.length === 1 ? extra[0] : extra };
}

function sourceOf(url: string): string {
	try {
		const host = new URL(url, location.href).hostname;
		if (host === "api.spotify.com") return "spotify";
		if (host === "accounts.spotify.com") return "spotify sign-in";
		if (host === "lrclib.net" || host.endsWith(".lrclib.net")) return "lrclib";
		if (host === location.hostname) return "app";
		return host;
	} catch {
		return "network";
	}
}

/** Most of a response body the log copies. */
const MAX_BODY_CHARS = 512_000;

/**
 * The body as text, or null once it passes `max` characters. The log reads its own copy of every
 * response (a `clone()`), and reading a copy whole would undo the caller's own limit: LRCLIB's
 * answers are cut off at 2 MB as they arrive, but their copy would keep downloading without end.
 */
async function readUpTo(response: Response, max: number): Promise<string | null> {
	const reader = response.body?.getReader();
	if (!reader) return response.text().then((text) => (text.length > max ? null : text));
	const decoder = new TextDecoder();
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		text += decoder.decode(value, { stream: true });
		if (text.length > max) {
			void reader.cancel().catch(() => undefined);
			return null;
		}
	}
}

async function bodyPreview(response: Response): Promise<unknown> {
	const type = response.headers.get("content-type") ?? "";
	const length = Number(response.headers.get("content-length") ?? "0");
	const skip = response.status === 204 || length > MAX_BODY_CHARS || !/json|text/.test(type);
	if (skip) {
		// Unread, the copy would hold on to everything the caller reads.
		void response.body?.cancel().catch(() => undefined);
		if (response.status === 204 || length > MAX_BODY_CHARS) return length ? `[${length} bytes]` : undefined;
		return type ? `[${type}]` : undefined;
	}
	const text = await readUpTo(response, MAX_BODY_CHARS);
	if (text === null) return `[more than ${MAX_BODY_CHARS.toLocaleString("en")} characters]`;
	if (!text) return undefined;
	if (/json/.test(type)) {
		try {
			return JSON.parse(text);
		} catch {
			// Not JSON after all: keep it as text.
		}
	}
	return text;
}

function requestBody(body: BodyInit | null | undefined): unknown {
	if (body == null) return undefined;
	if (typeof body === "string") {
		try {
			return JSON.parse(body);
		} catch {
			// Form-encoded (the sign-in token request): mask its secrets.
			if (/=/.test(body) && !/\s/.test(body)) return new URLSearchParams(body);
			return body;
		}
	}
	if (body instanceof URLSearchParams) return body;
	if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return body;
	return `[${Object.prototype.toString.call(body).slice(8, -1)}]`;
}

/**
 * The desktop app talks to its Rust side over fetch to http://ipc.localhost/<command> (Windows)
 * or ipc://localhost/<command>. Those aren't network calls: returns the command name, or null.
 */
export function tauriIpcCommand(url: string): string | null {
	try {
		const u = new URL(url);
		if (u.hostname !== "ipc.localhost" && u.protocol !== "ipc:") return null;
		return decodeURIComponent(u.pathname.replace(/^\//, "")) || null;
	} catch {
		return null;
	}
}

/**
 * Desktop calls. The app's own commands are logged by platform.ts's invoke(), with their
 * arguments, so here they're passed straight through (once in the log, not twice). Calls the
 * Tauri library makes itself (window, webview and event plugins) are logged here, on the
 * Desktop tab, with the error message when the app refused them.
 */
async function logIpcFetch(cmd: string, send: () => Promise<Response>, started: number): Promise<Response> {
	if (!cmd.startsWith("plugin:")) return send();
	// Listening for events is bookkeeping, not something that happens.
	const quiet = cmd === "plugin:event|listen" || cmd === "plugin:event|unlisten";
	try {
		const response = await send();
		const ms = Math.round(performance.now() - started);
		const failed = response.headers.get("Tauri-Response") === "error" || !response.ok;
		if (failed) {
			void response
				.clone()
				.text()
				.catch(() => "")
				.then((text) => log({ kind: "ipc", source: "desktop", message: `${cmd} → ${text.replace(/^"|"$/g, "") || "error"}`, method: cmd, status: "error", ok: false, ms, data: { error: text } }));
		} else if (!quiet) log({ kind: "ipc", source: "desktop", message: `${cmd} → ok`, method: cmd, status: "ok", ok: true, ms });
		return response;
	} catch (err) {
		log({ kind: "ipc", source: "desktop", message: `${cmd} → failed`, method: cmd, status: "error", ok: false, ms: Math.round(performance.now() - started), data: { error: err } });
		throw err;
	}
}

let installed = false;

/** Start capturing (once, at startup). */
export function installDevlog(): void {
	if (installed || typeof window === "undefined") return;
	installed = true;

	// Console output still prints; a copy is kept here.
	const levels = [
		["error", "error"],
		["warn", "warn"],
		["info", "info"],
		["log", "info"],
		["debug", "debug"],
	] as const;
	for (const [method, kind] of levels) {
		const original = console[method].bind(console);
		console[method] = (...args: unknown[]) => {
			original(...args);
			try {
				const { message, data } = describeArgs(args);
				log({ kind, source: "console", message, data });
			} catch {
				/* never let logging break the app */
			}
		};
	}

	window.addEventListener("error", (e) => {
		log({ kind: "error", source: "uncaught", message: e.message || "Uncaught error", data: { file: e.filename, line: e.lineno, column: e.colno, error: e.error } });
	});
	window.addEventListener("unhandledrejection", (e) => {
		const reason = e.reason;
		log({ kind: "error", source: "promise", message: `Unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`, data: reason });
	});
	window.addEventListener("online", () => devlog.event("network", "Back online"));
	window.addEventListener("offline", () => devlog.warn("network", "Went offline"));

	// Network: every fetch, each attempt (so retries and rate limits show), with timing.
	const originalFetch = window.fetch.bind(window);
	window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
		const started = performance.now();
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		const ipc = tauriIpcCommand(url);
		if (ipc) return logIpcFetch(ipc, () => originalFetch(input, init), started);
		const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
		const source = sourceOf(url);
		const sent = requestBody(init?.body);
		const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
		const auth = headers.has("authorization") ? "Bearer ••• (hidden)" : undefined;
		try {
			const response = await originalFetch(input, init);
			const ms = Math.round(performance.now() - started);
			// Read a copy in the background; the caller gets the response untouched.
			void bodyPreview(response.clone())
				.catch(() => "[unreadable]")
				.then((received) =>
					log({
						kind: "api",
						source,
						message: `${method} ${redactUrl(url)} → ${response.status}`,
						method,
						url,
						status: response.status,
						ok: response.ok,
						ms,
						data: {
							request: { authorization: auth, body: sent },
							response: { status: response.status, statusText: response.statusText, retryAfter: response.headers.get("retry-after") ?? undefined, body: received },
						},
					}),
				);
			return response;
		} catch (err) {
			const ms = Math.round(performance.now() - started);
			const aborted = typeof err === "object" && err !== null && "name" in err && err.name === "AbortError";
			log({
				kind: aborted ? "debug" : "api",
				source,
				message: `${method} ${redactUrl(url)} → ${aborted ? "cancelled" : "failed"}`,
				method,
				url,
				status: aborted ? "cancelled" : "network error",
				ok: false,
				ms,
				data: { request: { authorization: auth, body: sent }, error: err },
			});
			throw err;
		}
	};
}

export type DevlogTab = "all" | "errors" | "network" | "desktop" | "events" | "console" | "system";

interface DevlogUI {
	open: boolean;
	tab: DevlogTab;
	show: (tab?: DevlogTab) => void;
	hide: () => void;
	setTab: (tab: DevlogTab) => void;
}

/** Whether the Developer log is showing, and on which tab. */
export const useDevlogUI = create<DevlogUI>()((set) => ({
	open: false,
	tab: "all",
	show: (tab) => set((s) => ({ open: true, tab: tab ?? s.tab })),
	hide: () => set({ open: false }),
	setTab: (tab) => set({ tab }),
}));

export const openDevlog = (tab?: DevlogTab) => useDevlogUI.getState().show(tab);
