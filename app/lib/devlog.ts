/**
 * Developer log: everything the app does, for troubleshooting (right-click → Developer log).
 *
 * Captures errors (uncaught, promise rejections, console.error/warn), console output, every
 * network request (method, endpoint, status, timing, request and response data), desktop
 * commands (Tauri IPC), navigation and app events. Kept in memory only (cleared on reload),
 * capped in size, and never sent anywhere; Export saves it to a file you choose to share.
 *
 * Secrets never enter the log: access/refresh tokens, authorisation codes, PKCE verifiers and
 * Authorization headers are masked, in URLs, bodies and data alike.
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

const SECRET_KEY = /^(access_token|refresh_token|id_token|token|code|code_verifier|client_secret|authorization|password|verifier|state|cookie|set-cookie)$/i;
const SECRET_PARAMS = ["code", "state", "access_token", "refresh_token", "code_verifier", "client_secret", "token"];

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

/** Mask secrets in a URL's query string (and keep it short). */
export function redactUrl(url: string): string {
	try {
		const u = new URL(url, "http://local.invalid");
		for (const p of SECRET_PARAMS) if (u.searchParams.has(p)) u.searchParams.set(p, "•••");
		const out = u.origin === "http://local.invalid" ? `${u.pathname}${u.search}` : u.toString();
		return out.length > 500 ? `${out.slice(0, 500)}…` : out;
	} catch {
		return url.slice(0, 500);
	}
}

/**
 * A copy that is safe and small enough to keep: secrets masked, strings and lists shortened,
 * binary data summarised, depth limited.
 */
export function sanitize(value: unknown, depth = 0, seen = new WeakSet<object>(), limits: Limits = LEVELS[0]): unknown {
	if (value == null || typeof value === "number" || typeof value === "boolean") return value;
	if (typeof value === "string") {
		if (/^Bearer\s+\S+/i.test(value)) return "Bearer •••";
		return value.length > limits.string ? `${value.slice(0, limits.string)}… (${value.length} chars)` : value;
	}
	if (typeof value === "bigint") return String(value);
	if (typeof value === "function" || typeof value === "symbol") return undefined;
	if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack?.split("\n").slice(0, 12).join("\n") };
	if (value instanceof ArrayBuffer) return `[binary, ${value.byteLength} bytes]`;
	if (ArrayBuffer.isView(value)) return `[${value.constructor.name}, ${value.byteLength} bytes]`;
	if (typeof URLSearchParams !== "undefined" && value instanceof URLSearchParams) {
		const o: Record<string, string> = {};
		value.forEach((v, k) => (o[k] = SECRET_KEY.test(k) ? "•••" : v));
		return o;
	}
	if (typeof value !== "object") return String(value);
	if (seen.has(value)) return "[circular]";
	if (depth >= limits.depth) return Array.isArray(value) ? `[${value.length} items]` : "{…}";
	seen.add(value);
	if (Array.isArray(value)) {
		const head = value.slice(0, limits.items).map((v) => sanitize(v, depth + 1, seen, limits));
		return value.length > limits.items ? [...head, `… ${value.length - limits.items} more`] : head;
	}
	const out: Record<string, unknown> = {};
	let n = 0;
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		if (n++ >= 60) {
			out["…"] = "more fields";
			break;
		}
		out[k] = SECRET_KEY.test(k) && (typeof v === "string" || typeof v === "number") ? "•••" : sanitize(v, depth + 1, seen, limits);
	}
	return out;
}

function measure(e: LogEntry): number {
	try {
		return JSON.stringify(e).length;
	} catch {
		return 1_000;
	}
}

/** Add an entry. Data is sanitized and size-capped here, so callers can pass anything. */
export function log(entry: Omit<LogEntry, "id" | "t"> & { t?: number }): void {
	let data: unknown = undefined;
	if (entry.data !== undefined) {
		const size = (v: unknown) => {
			try {
				return (JSON.stringify(v) ?? "").length;
			} catch {
				return Number.POSITIVE_INFINITY;
			}
		};
		for (const limits of LEVELS) {
			data = sanitize(entry.data, 0, new WeakSet(), limits);
			if (size(data) <= MAX_DATA_CHARS) break;
		}
		if (size(data) > MAX_DATA_CHARS) {
			let text: string;
			try {
				text = JSON.stringify(data) ?? "";
			} catch {
				text = String(data);
			}
			data = `${text.slice(0, MAX_DATA_CHARS)}… (${text.length} chars, shortened)`;
		}
	}
	const e: LogEntry = {
		...entry,
		id: nextId++,
		t: entry.t ?? Date.now(),
		message: entry.message.length > 2_000 ? `${entry.message.slice(0, 2_000)}…` : entry.message,
		url: entry.url ? redactUrl(entry.url) : undefined,
		data,
	};
	const size = measure(e);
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

/* ------------------------------------------------------------------ */
/* Capture                                                             */
/* ------------------------------------------------------------------ */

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
		if (host.endsWith("lrclib.net")) return "lrclib";
		if (host === location.hostname) return "app";
		return host;
	} catch {
		return "network";
	}
}

async function bodyPreview(response: Response): Promise<unknown> {
	const type = response.headers.get("content-type") ?? "";
	const length = Number(response.headers.get("content-length") ?? "0");
	if (response.status === 204 || length > 512_000) return length ? `[${length} bytes]` : undefined;
	if (!/json|text/.test(type)) return type ? `[${type}]` : undefined;
	const text = await response.text();
	if (!text) return undefined;
	if (/json/.test(type)) {
		try {
			return JSON.parse(text);
		} catch {
			/* fall through */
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

	// Console: everything still prints as before; a copy is kept here.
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
			const aborted = (err as Error)?.name === "AbortError";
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

/* ------------------------------------------------------------------ */
/* Panel state                                                         */
/* ------------------------------------------------------------------ */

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
