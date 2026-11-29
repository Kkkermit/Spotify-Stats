/**
 * Minimal Spotify Web API client.
 * - Refreshes the token once on 401.
 * - Honours 429 Retry-After (capped) and retries transient 5xx on reads.
 * - Maps well-known player errors to typed codes the UI can explain.
 * - In demo mode every call is served by the local mock API instead of the network.
 */
import { log } from "../lib/devlog";
import { getAccessToken, isDemo } from "./auth";

export const API_BASE = "https://api.spotify.com/v1";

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

export async function spotify<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
	const fullPath = buildPath(path, options.query);
	const method = options.method ?? "GET";

	if (isDemo()) {
		const { demoRequest } = await import("./demo/api");
		// Demo answers never touch the network, so log them here for the developer log.
		const started = performance.now();
		try {
			const result = await demoRequest<T>(fullPath, method, options.body);
			log({ kind: "api", source: "spotify (demo)", message: `${method} ${fullPath} → 200`, method, url: fullPath, status: 200, ok: true, ms: Math.round(performance.now() - started), data: { request: { body: options.body }, response: { body: result } } });
			return result;
		} catch (err) {
			const status = err instanceof SpotifyError ? err.status : "error";
			log({ kind: "api", source: "spotify (demo)", message: `${method} ${fullPath} → ${status}`, method, url: fullPath, status, ok: false, ms: Math.round(performance.now() - started), data: { request: { body: options.body }, error: err } });
			throw err;
		}
	}

	let attempt = 0;
	let refreshed = false;
	for (;;) {
		attempt += 1;
		const token = await getAccessToken();
		let response: Response;
		try {
			response = await fetch(`${API_BASE}${fullPath}`, {
				method,
				signal: options.signal,
				headers: {
					Authorization: `Bearer ${token}`,
					...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
				},
				body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
			});
		} catch (err) {
			if (options.signal?.aborted) throw err;
			if (method === "GET" && attempt < 3) {
				await wait(600 * attempt, options.signal);
				continue;
			}
			throw new SpotifyError("Can't reach Spotify. Check your internet connection.", 0, "network");
		}

		if (response.status === 401 && !refreshed) {
			refreshed = true;
			await getAccessToken(true);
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
		if (response.status >= 500 && method === "GET" && attempt < 3) {
			await wait(800 * attempt, options.signal);
			continue;
		}
		if (response.status === 204 || response.status === 202) return undefined as T;

		const text = await response.text();
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		let data: any = undefined;
		if (text) {
			try {
				data = JSON.parse(text);
			} catch {
				data = text;
			}
		}
		if (!response.ok) {
			const message: string = data?.error?.message ?? (typeof data === "string" && data ? data : response.statusText);
			const reason: string | undefined = data?.error?.reason;
			throw new SpotifyError(message || `Spotify error ${response.status}`, response.status, classify(response.status, reason, message));
		}
		return data as T;
	}
}

interface RawPage<T> {
	items: T[];
	next: string | null;
	total?: number;
	cursors?: { after?: string };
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
		const page: RawPage<T> = await spotify<RawPage<T>>(next, { signal: options.signal });
		if (!page || !Array.isArray(page.items)) break;
		items.push(...page.items);
		total = typeof page.total === "number" ? page.total : total;
		options.onPage?.(items.length, total);
		next = page.next;
	}
	return { items: items.slice(0, max), total };
}
