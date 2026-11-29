/**
 * Minimal Spotify Web API client: refreshes the token once on 401, honours 429 Retry-After,
 * retries transient failures on reads, and maps well-known player errors to codes the UI can
 * explain. In demo mode every call is answered by the local mock API instead of the network.
 */
import { log } from "../lib/devlog";
import { AuthError, getAccessToken, isDemo } from "./auth";

const API_BASE = "https://api.spotify.com/v1";

export type SpotifyErrorCode =
	| "unauthorized"
	| "forbidden"
	| "premium_required"
	| "no_active_device"
	| "not_found"
	| "rate_limited"
	| "server"
	| "network"
	| "restricted";

export class SpotifyError extends Error {
	constructor(
		message: string,
		public readonly status: number,
		public readonly code: SpotifyErrorCode,
	) {
		super(message);
		this.name = "SpotifyError";
	}
}

export interface RequestOptions {
	method?: "GET" | "POST" | "PUT" | "DELETE";
	query?: Record<string, string | number | boolean | undefined | null>;
	body?: unknown;
	signal?: AbortSignal;
}

/** Longest Retry-After worth waiting out; asked to wait longer, the request fails instead. */
const MAX_RETRY_AFTER_S = 30;

/**
 * A request still unanswered after this long fails as a network error: a connection that drops
 * mid-request (Wi-Fi changing, a laptop waking up) can otherwise hang for minutes, with the view
 * that waits for it stuck on its skeleton. It isn't retried here, having waited long enough
 * already; the query layer tries a read once more.
 */
export const REQUEST_TIMEOUT_MS = 20_000;

/** The caller's signal, plus a deadline. */
function withDeadline(signal: AbortSignal | undefined, ms = REQUEST_TIMEOUT_MS): { signal: AbortSignal; clear: () => void } {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(new DOMException("Spotify didn't answer in time.", "TimeoutError")), ms);
	const forward = () => controller.abort(signal?.reason);
	if (signal?.aborted) forward();
	else signal?.addEventListener("abort", forward, { once: true });
	return {
		signal: controller.signal,
		clear: () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", forward);
		},
	};
}

/** The access token; Spotify's accounts service being out of reach is a network error like any other. */
async function bearer(forceRefresh = false): Promise<string> {
	try {
		return await getAccessToken(forceRefresh);
	} catch (err) {
		if (err instanceof AuthError && err.code === "network") throw new SpotifyError(err.message, 0, "network");
		throw err;
	}
}

/** Wait before a retry, giving up as soon as the request is aborted. */
function wait(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason);
			return;
		}
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/** A path relative to the API root (`next` links arrive absolute) with its query appended. */
export function buildPath(path: string, query?: RequestOptions["query"]): string {
	const clean = path.startsWith(API_BASE) ? path.slice(API_BASE.length) : path;
	if (!query) return clean;
	const params = new URLSearchParams();
	for (const [k, v] of Object.entries(query)) {
		if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
	}
	const qs = params.toString();
	if (!qs) return clean;
	return clean.includes("?") ? `${clean}&${qs}` : `${clean}?${qs}`;
}

function classify(status: number, reason: string | undefined, message: string): SpotifyErrorCode {
	if (status === 401) return "unauthorized";
	if (status === 429) return "rate_limited";
	if (status >= 500) return "server";
	if (status === 404 && /NO_ACTIVE_DEVICE|no active device/i.test(`${reason} ${message}`)) return "no_active_device";
	if (status === 404) return "not_found";
	if (status === 403 && /PREMIUM_REQUIRED|premium/i.test(`${reason} ${message}`)) return "premium_required";
	if (status === 403 && /restrict/i.test(`${reason} ${message}`)) return "restricted";
	if (status === 403) return "forbidden";
	return "server";
}

/** JSON when the body is JSON, the text otherwise, undefined when empty. */
async function readBody(response: Response): Promise<unknown> {
	const text = await response.text();
	if (!text) return undefined;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

function errorFor(response: Response, body: unknown): SpotifyError {
	const error = typeof body === "object" && body !== null ? (body as { error?: { message?: unknown; reason?: unknown } }).error : undefined;
	const message = typeof error?.message === "string" ? error.message : typeof body === "string" && body ? body : response.statusText;
	const reason = typeof error?.reason === "string" ? error.reason : undefined;
	return new SpotifyError(message || `Spotify error ${response.status}`, response.status, classify(response.status, reason, message));
}

/** Demo answers never touch the network, so they are logged here for the developer log. */
async function demoCall<T>(path: string, method: string, body: unknown): Promise<T> {
	const { demoRequest } = await import("./demo/api");
	const started = performance.now();
	const entry = { kind: "api", source: "spotify (demo)", method, url: path } as const;
	try {
		const result = await demoRequest<T>(path, method, body);
		log({ ...entry, message: `${method} ${path} → 200`, status: 200, ok: true, ms: Math.round(performance.now() - started), data: { request: { body }, response: { body: result } } });
		return result;
	} catch (err) {
		const status = err instanceof SpotifyError ? err.status : "error";
		log({ ...entry, message: `${method} ${path} → ${status}`, status, ok: false, ms: Math.round(performance.now() - started), data: { request: { body }, error: err } });
		throw err;
	}
}

export async function spotify<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
	const fullPath = buildPath(path, options.query);
	const method = options.method ?? "GET";
	if (isDemo()) return demoCall<T>(fullPath, method, options.body);

	let attempt = 0;
	let refreshed = false;
	for (;;) {
		attempt += 1;
		const token = await bearer();
		let response: Response;
		let body: unknown;
		const deadline = withDeadline(options.signal);
		try {
			response = await fetch(`${API_BASE}${fullPath}`, {
				method,
				signal: deadline.signal,
				headers: {
					Authorization: `Bearer ${token}`,
					...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
				},
				body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
			});
			// Under the same deadline: a stalled connection can hang while the body arrives, too.
			body = response.status === 204 || response.status === 202 ? undefined : await readBody(response);
		} catch (err) {
			if (options.signal?.aborted) throw err;
			// (Aborted here means the deadline passed.)
			if (method === "GET" && attempt < 3 && !deadline.signal.aborted) {
				await wait(600 * attempt, options.signal);
				continue;
			}
			throw new SpotifyError("Can't reach Spotify. Check your internet connection.", 0, "network");
		} finally {
			deadline.clear();
		}

		if (response.status === 401 && !refreshed) {
			refreshed = true;
			await bearer(true);
			continue;
		}
		if (response.status === 429 && attempt < 4) {
			const retryAfter = Number(response.headers.get("Retry-After") ?? "1");
			const seconds = Number.isFinite(retryAfter) ? Math.max(0, retryAfter) : 1;
			if (seconds <= MAX_RETRY_AFTER_S) {
				await wait(seconds * 1000, options.signal);
				continue;
			}
		}
		// Only reads are retried: a write may have been applied before the server failed.
		if (response.status >= 500 && method === "GET" && attempt < 3) {
			await wait(800 * attempt, options.signal);
			continue;
		}
		if (response.status === 204 || response.status === 202) return undefined as T;
		if (!response.ok) throw errorFor(response, body);
		return body as T;
	}
}

interface RawPage<T> {
	items: T[];
	next: string | null;
	total?: number;
}

/**
 * Follow `next` links until `max` items are collected. `onPage` lets long lists
 * (playlists with thousands of tracks) render progressively.
 */
export async function collectPages<T>(
	firstPath: string,
	options: { max?: number; signal?: AbortSignal; onPage?: (itemsSoFar: number, total: number | null) => void } = {},
): Promise<{ items: T[]; total: number | null }> {
	const max = options.max ?? Number.POSITIVE_INFINITY;
	const items: T[] = [];
	let next: string | null = firstPath;
	let total: number | null = null;
	while (next && items.length < max) {
		const page: RawPage<T> | undefined = await spotify<RawPage<T>>(next, { signal: options.signal });
		if (!page || !Array.isArray(page.items)) break;
		items.push(...page.items);
		total = typeof page.total === "number" ? page.total : total;
		options.onPage?.(items.length, total);
		// An empty page is the end, whatever `next` says: a `next` that leads back to itself
		// (or on forever) would otherwise keep requesting pages without end.
		if (page.items.length === 0) break;
		next = page.next;
	}
	return { items: items.slice(0, max), total };
}
