import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { enterDemo, signOut, useAuth } from "./auth";
import { SpotifyError } from "./client";
import { resetDemoPlayer } from "./demo/api";
import { demoCatalog } from "./demo/data";
import {
	addPlaylistItems,
	getMe,
	getMyPlaylists,
	getSavedTracks,
	libraryContains,
	removeFromLibrary,
	saveToLibrary,
} from "./endpoints";

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function signIn() {
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" },
		error: null,
	});
}

/** Every request the client made: method, path, the `uris` it named, and whether it had a body. */
function recordFetch(answer: (method: string, uris: string[]) => Response) {
	const calls: { method: string; path: string; uris: string[]; body: boolean }[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			const method = init?.method ?? "GET";
			const uris = url.searchParams.get("uris")?.split(",") ?? [];
			calls.push({ method, path: url.pathname.replace(/^\/v1/, ""), uris, body: init?.body !== undefined });
			return answer(method, uris);
		}),
	);
	return calls;
}

const uris = (n: number) => Array.from({ length: n }, (_, i) => `spotify:track:t${i}`);

beforeEach(() => useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" }));
afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
});

describe("the library endpoints (February 2026)", () => {
	it("saves and removes by URI in the query string, 40 at a time, in order", async () => {
		signIn();
		let calls = recordFetch(() => new Response(null, { status: 200 }));
		await saveToLibrary(uris(90));
		expect(calls.map((c) => [c.method, c.path, c.uris.length, c.body])).toEqual([
			["PUT", "/me/library", 40, false],
			["PUT", "/me/library", 40, false],
			["PUT", "/me/library", 10, false],
		]);
		expect(calls.flatMap((c) => c.uris)).toEqual(uris(90));

		calls = recordFetch(() => new Response(null, { status: 200 }));
		await removeFromLibrary(["spotify:track:abc"]);
		expect(calls).toEqual([{ method: "DELETE", path: "/me/library", uris: ["spotify:track:abc"], body: false }]);
	});

	it("checks Liked Songs in batches and keeps the order", async () => {
		signIn();
		const calls = recordFetch((_, asked) => json(asked.map((u) => Number(u.slice(15)) % 2 === 0)));
		const answer = await libraryContains(uris(45));
		expect(calls.map((c) => [c.method, c.path, c.uris.length])).toEqual([
			["GET", "/me/library/contains", 40],
			["GET", "/me/library/contains", 5],
		]);
		expect(answer).toEqual(uris(45).map((_, i) => i % 2 === 0));
	});

	it("treats anything but true as not saved, and a malformed answer as no answer", async () => {
		signIn();
		recordFetch(() => json([true, "true", 1, null]));
		await expect(libraryContains(uris(4))).resolves.toEqual([true, false, false, false]);
		recordFetch(() => json({ saved: true }));
		await expect(libraryContains(uris(1))).rejects.toThrow(/unexpected answer/);
		recordFetch(() => json([true]));
		await expect(libraryContains(uris(2))).rejects.toThrow(/unexpected answer/);
	});

	it("passes Spotify's refusal on, so the UI can ask for the missing permission", async () => {
		signIn();
		recordFetch(() => json({ error: { status: 403, message: "Insufficient client scope" } }, 403));
		const err = await saveToLibrary(uris(1)).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(SpotifyError);
		expect(err).toMatchObject({ status: 403, message: "Insufficient client scope" });
	});
});

describe("the demo library", () => {
	beforeEach(() => {
		enterDemo();
		resetDemoPlayer();
	});

	it("likes and unlikes songs, and Liked Songs follows, newest first", async () => {
		// The demo answers each page after a simulated network delay: only one read needs every page.
		const firstPage = { max: 50 };
		const before = await getSavedTracks(firstPage);
		const liked = before.items[0].track.uri;
		const cat = demoCatalog();
		const notLiked = cat.tracks.find((t) => !cat.saved.some((s) => s.trackId === t.id))?.uri as string;
		expect(notLiked).toMatch(/^spotify:track:/);

		await expect(libraryContains([liked, notLiked])).resolves.toEqual([true, false]);
		await saveToLibrary([notLiked]);
		await removeFromLibrary([liked]);
		await expect(libraryContains([liked, notLiked])).resolves.toEqual([false, true]);
		const after = await getSavedTracks();
		expect(after.total).toBe(before.total);
		expect(after.items[0].track.uri).toBe(notLiked);
		expect(after.items.some((s) => s.track.uri === liked)).toBe(false);

		// Saving twice keeps one copy; unknown and malformed URIs are ignored, like Spotify does.
		await saveToLibrary([notLiked, "spotify:track:doesnotexist", "not a uri"]);
		expect((await getSavedTracks(firstPage)).total).toBe(before.total);
		await removeFromLibrary([notLiked]);
		await saveToLibrary([liked]);
	}, 15_000);

	it("holds requests to Spotify's limits", async () => {
		await expect(libraryContains(uris(41).slice(0, 40))).resolves.toHaveLength(40);
		const { spotify } = await import("./client");
		await expect(spotify("/me/library", { method: "PUT", query: { uris: uris(41).join(",") } })).rejects.toMatchObject({
			status: 400,
		});
		await expect(spotify("/me/library/contains")).rejects.toMatchObject({ status: 400 });
	});

	it("adds songs only to playlists you own or collaborate on", async () => {
		const me = await getMe();
		const playlists = await getMyPlaylists();
		const others = playlists.find((p) => p.owner.id !== me.id && !p.collaborative);
		const shared =
			playlists.find((p) => p.owner.id !== me.id && p.collaborative) ?? playlists.find((p) => p.collaborative);
		expect(others).toBeDefined();
		expect(shared).toBeDefined();
		await expect(addPlaylistItems(others!.id, uris(1))).rejects.toMatchObject({ status: 403 });
		const song = (await getSavedTracks()).items[0].track.uri;
		const count = shared!.trackCount ?? 0;
		await addPlaylistItems(shared!.id, [song]);
		expect((await getMyPlaylists()).find((p) => p.id === shared!.id)?.trackCount).toBe(count + 1);
	});
});
