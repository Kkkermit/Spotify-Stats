import { afterEach, describe, expect, it, vi } from "vitest";
import { _pruneNow, clearLyricsCache, isLyricsRecord, readCachedLyrics, writeCachedLyrics } from "./cache";
import { demoLyrics, demoLyricsKind } from "./demo";
import { cleanTitle, fetchLyrics, LyricsError, normalizeRecord, pickCandidate } from "./lrclib";
import { buildLyrics } from "./timeline";
import type { LyricsRecord } from "./types";

const query = { track: "Blue Hour - Remastered 2011", artist: "Mara Vale", album: "Night Tapes", durationMs: 201_400 };
const synced = { id: 7, trackName: "Blue Hour", artistName: "Mara Vale", albumName: "Night Tapes", duration: 201, instrumental: false, plainLyrics: "One\nTwo", syncedLyrics: "[00:01.00]One\n[00:03.00]Two", lyricsfile: null, hasWordSync: false };

type Route = (url: URL) => { status: number; body?: unknown; raw?: string; headers?: Record<string, string> } | "network";

function mockFetch(route: Route) {
	const calls: { url: URL; headers: Headers }[] = [];
	const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		calls.push({ url, headers: new Headers(init?.headers) });
		const r = route(url);
		if (r === "network") throw new TypeError("Failed to fetch");
		return new Response(r.raw ?? JSON.stringify(r.body ?? null), { status: r.status, headers: r.headers });
	});
	vi.stubGlobal("fetch", fn);
	return calls;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("fetchLyrics", () => {
	it("asks /api/get with the track's details and identifies the app", async () => {
		const calls = mockFetch(() => ({ status: 200, body: synced }));
		const record = await fetchLyrics(query);
		expect(record).toEqual({ id: 7, instrumental: false, plainLyrics: "One\nTwo", syncedLyrics: "[00:01.00]One\n[00:03.00]Two", lyricsfile: null, source: "lrclib" });
		expect(calls).toHaveLength(1);
		const { url, headers } = calls[0];
		expect(url.origin + url.pathname).toBe("https://lrclib.net/api/get");
		expect(Object.fromEntries(url.searchParams)).toEqual({ track_name: query.track, artist_name: "Mara Vale", album_name: "Night Tapes", duration: "201" });
		expect(headers.get("Lrclib-Client")).toMatch(/^Statsify \d+\.\d+\.\d+ \(https:\/\/github\.com\//);
	});

	it("retries with a cleaned title, then searches by length", async () => {
		const calls = mockFetch((url) => {
			if (url.pathname === "/api/get") return { status: 404, body: { message: "Failed to find specified track", name: "TrackNotFound", statusCode: 404 } };
			return {
				status: 200,
				body: [
					{ ...synced, id: 1, duration: 240 }, // different version
					{ ...synced, id: 2, duration: 202.5, syncedLyrics: null }, // right length, plain only
					{ ...synced, id: 3, duration: 199.9 }, // right length, synced
				],
			};
		});
		const record = await fetchLyrics(query);
		expect(record?.id).toBe(3);
		expect(calls.map((c) => c.url.pathname)).toEqual(["/api/get", "/api/get", "/api/search"]);
		expect(calls[1].url.searchParams.get("track_name")).toBe("Blue Hour");
		expect(calls[1].url.searchParams.has("album_name")).toBe(false);
		expect(Object.fromEntries(calls[2].url.searchParams)).toEqual({ track_name: "Blue Hour", artist_name: "Mara Vale" });
	});

	it("prefers synced lyrics from search over plain lyrics from /get", async () => {
		mockFetch((url) => (url.pathname === "/api/get" ? { status: 200, body: { ...synced, syncedLyrics: null } } : { status: 200, body: [{ ...synced, id: 9 }] }));
		expect((await fetchLyrics(query))?.id).toBe(9);
	});

	it("keeps plain lyrics when nothing better turns up, and returns null when there are none", async () => {
		mockFetch((url) => (url.pathname === "/api/get" ? { status: 200, body: { ...synced, syncedLyrics: null } } : { status: 200, body: [] }));
		expect((await fetchLyrics(query))?.plainLyrics).toBe("One\nTwo");
		mockFetch((url) => (url.pathname === "/api/get" ? { status: 404 } : { status: 200, body: [{ ...synced, duration: 150 }] }));
		expect(await fetchLyrics(query)).toBeNull();
	});

	it("reports instrumentals", async () => {
		mockFetch(() => ({ status: 200, body: { ...synced, instrumental: true, plainLyrics: null, syncedLyrics: null } }));
		expect(await fetchLyrics(query)).toMatchObject({ instrumental: true, plainLyrics: null, syncedLyrics: null });
	});

	it("turns failures into clear errors", async () => {
		mockFetch(() => ({ status: 503, headers: { "Retry-After": "1" } }));
		await expect(fetchLyrics(query)).rejects.toMatchObject({ code: "busy" });
		mockFetch(() => ({ status: 500 }));
		await expect(fetchLyrics(query)).rejects.toMatchObject({ code: "unavailable" });
		mockFetch(() => "network");
		await expect(fetchLyrics(query)).rejects.toMatchObject({ code: "network" });
		mockFetch(() => ({ status: 200, raw: "<html>not json" }));
		await expect(fetchLyrics(query)).rejects.toMatchObject({ code: "unavailable" });
		mockFetch(() => ({ status: 200, raw: `"${"x".repeat(2_000_001)}"` }));
		await expect(fetchLyrics(query)).rejects.toBeInstanceOf(LyricsError);
	});

	it("stops reading an oversized answer as it arrives, whatever Content-Length says", async () => {
		// 64 KB at a time, 2.5 MB in all, with no Content-Length: reading it all before checking
		// the size would let a hostile server fill memory.
		const chunk = new TextEncoder().encode("x".repeat(65_536));
		let sent = 0;
		let cancelled = false;
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				const body = new ReadableStream<Uint8Array>({
					pull(controller) {
						if (sent >= 40) controller.close();
						else {
							sent++;
							controller.enqueue(chunk);
						}
					},
					cancel() {
						cancelled = true;
					},
				});
				return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
			}),
		);
		await expect(fetchLyrics(query)).rejects.toMatchObject({ code: "unavailable" });
		expect(cancelled).toBe(true);
		expect(sent).toBeLessThan(40);
	});

	it("times out a request that never answers", async () => {
		vi.useFakeTimers();
		vi.stubGlobal(
			"fetch",
			vi.fn((_: unknown, init?: RequestInit) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))),
		);
		const pending = fetchLyrics(query);
		const assertion = expect(pending).rejects.toMatchObject({ code: "timeout" });
		await vi.advanceTimersByTimeAsync(10_001);
		await assertion;
	});

	it("passes a cancellation through untouched", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn((_: unknown, init?: RequestInit) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))),
		);
		const controller = new AbortController();
		const pending = fetchLyrics(query, controller.signal);
		controller.abort();
		await expect(pending).rejects.not.toBeInstanceOf(LyricsError);
	});

	it("sends nothing once the lookup was cancelled, before it began or between its requests", async () => {
		// Cancelled before the first request (the song changed while the cache was being read).
		let calls = mockFetch(() => ({ status: 404, body: {} }));
		const before = new AbortController();
		before.abort();
		await expect(fetchLyrics(query, before.signal)).rejects.not.toBeInstanceOf(LyricsError);
		expect(calls).toHaveLength(0);

		// Cancelled while the first answer (no match) was coming back: no second try, no search.
		const between = new AbortController();
		calls = mockFetch(() => {
			between.abort();
			return { status: 404, body: {} };
		});
		await expect(fetchLyrics(query, between.signal)).rejects.not.toBeInstanceOf(LyricsError);
		expect(calls).toHaveLength(1);
	});

	it("never sends a request for an empty title", async () => {
		const calls = mockFetch(() => ({ status: 200, body: synced }));
		expect(await fetchLyrics({ ...query, track: "  " })).toBeNull();
		expect(calls).toHaveLength(0);
	});
});

describe("record handling", () => {
	it("drops fields of the wrong type or size", () => {
		expect(normalizeRecord({ id: "7", instrumental: "yes", plainLyrics: 5, syncedLyrics: "x".repeat(200_001), lyricsfile: "lines: []", duration: "200" })).toEqual({
			id: null,
			instrumental: false,
			plainLyrics: null,
			syncedLyrics: null,
			lyricsfile: null,
			source: "lrclib",
			duration: null,
		});
		expect(normalizeRecord(null)).toBeNull();
		expect(normalizeRecord([synced])).toBeNull();
		expect(normalizeRecord({ ...synced, hasWordSync: true, lyricsfile: "lines:\n" })?.lyricsfile).toBe("lines:\n");
	});

	it("stays fast on crafted records and titles", () => {
		const started = performance.now();
		normalizeRecord({ ...synced, lyricsfile: `${"\n".repeat(250_000)}${" ".repeat(240_000)}x` });
		cleanTitle(`a${" ".repeat(100_000)}-`);
		cleanTitle(`${" (".repeat(50_000)}`);
		expect(performance.now() - started).toBeLessThan(500);
	});

	it("cleans version tags out of titles", () => {
		expect(cleanTitle("Song (feat. Someone)")).toBe("Song");
		expect(cleanTitle("Song [ft. A & B] - 2011 Remaster")).toBe("Song");
		expect(cleanTitle("Song - Live at the Hall")).toBe("Song");
		expect(cleanTitle("Song - From the Film")).toBe("Song");
		expect(cleanTitle("Love Song (Taylor's Version)")).toBe("Love Song (Taylor's Version)");
		expect(cleanTitle("- Remastered")).toBe("- Remastered");
	});

	it("picks the closest-length synced candidate", () => {
		const c = (id: number, duration: number, s: string | null) => ({ ...normalizeRecord({ ...synced, id, duration, syncedLyrics: s })! });
		expect(pickCandidate([c(1, 205, "[00:01]a"), c(2, 201, "[00:01]a"), c(3, 201, null)], 201_000)?.id).toBe(2);
		expect(pickCandidate([c(1, 250, "[00:01]a")], 201_000)).toBeNull();
	});
});

describe("lyrics cache", () => {
	const rec: LyricsRecord = { id: 1, instrumental: false, plainLyrics: "a", syncedLyrics: null, lyricsfile: null, source: "lrclib" };

	it("stores answers, including 'none', and expires them", async () => {
		await clearLyricsCache();
		await writeCachedLyrics("t:a", rec);
		await writeCachedLyrics("t:none", null);
		expect(await readCachedLyrics("t:a")).toEqual({ record: rec });
		expect(await readCachedLyrics("t:none")).toEqual({ record: null });
		expect(await readCachedLyrics("t:missing")).toBeUndefined();
		const day = 86_400_000;
		expect(await readCachedLyrics("t:none", Date.now() + 4 * day)).toBeUndefined();
		expect(await readCachedLyrics("t:a", Date.now() + 4 * day)).toEqual({ record: rec });
		expect(await readCachedLyrics("t:a", Date.now() + 31 * day)).toBeUndefined();
		await clearLyricsCache();
		expect(await readCachedLyrics("t:a")).toBeUndefined();
	});

	it("rejects tampered entries", () => {
		expect(isLyricsRecord(rec)).toBe(true);
		expect(isLyricsRecord({ ...rec, syncedLyrics: 5 })).toBe(false);
		expect(isLyricsRecord({ ...rec, source: "evil" })).toBe(false);
		expect(isLyricsRecord(null)).toBe(false);
	});

	it("stays bounded", async () => {
		await clearLyricsCache();
		for (let i = 0; i < 450; i++) await writeCachedLyrics(`t:${i}`, null);
		await _pruneNow();
		let kept = 0;
		for (let i = 0; i < 450; i++) if (await readCachedLyrics(`t:${i}`)) kept++;
		expect(kept).toBeLessThanOrEqual(400);
		expect(await readCachedLyrics("t:449")).toBeDefined();
	});
});

describe("demo lyrics", () => {
	const tracks = Array.from({ length: 200 }, (_, i) => ({ id: `demo-track-${i}`, name: `Song ${i}`, durationMs: 150_000 + i * 500 }));

	it("covers every lyrics state", () => {
		expect(new Set(tracks.map(demoLyricsKind))).toEqual(new Set(["word", "line", "plain", "instrumental", "missing"]));
	});

	it("produces lyrics that fit the track and parse", () => {
		for (const t of tracks) {
			const lyrics = buildLyrics(demoLyrics(t), t.durationMs);
			const kind = demoLyricsKind(t);
			if (kind === "word" || kind === "line") {
				expect(lyrics).toMatchObject({ kind: "synced", wordSynced: kind === "word" });
				if (lyrics.kind !== "synced") continue;
				const last = lyrics.items[lyrics.items.length - 1];
				expect(last.end).toBeLessThanOrEqual(t.durationMs);
				expect(lyrics.items.filter((i) => i.kind === "line").length).toBeGreaterThan(10);
			} else {
				expect(lyrics.kind).toBe(kind);
			}
		}
	});

	it("starts the demo on a word-synced song", async () => {
		const { demoCatalog } = await import("../spotify/demo/data");
		const first = demoCatalog().tracks.find((t: { id: string }) => t.id === demoCatalog().top.short_term.tracks[0]);
		expect(demoLyricsKind(first)).toBe("word");
		expect(buildLyrics(demoLyrics({ id: first.id, name: first.name, durationMs: first.duration_ms }), first.duration_ms)).toMatchObject({ kind: "synced", wordSynced: true });
	});

	it("is the same every time for a track", () => {
		expect(demoLyrics(tracks[5])).toEqual(demoLyrics(tracks[5]));
	});
});
