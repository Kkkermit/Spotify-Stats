import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { enterDemo, hasScope, PLAYLIST_SCOPE, signOut, useAuth } from "./auth";
import { resetDemoPlayer } from "./demo/api";
import { addPlaylistItems, createPlaylist, getMyPlaylists, getPlaylistItems } from "./endpoints";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const err = (status: number, message: string) => json({ error: { status, message } }, status);

function signIn(scope: string) {
	useAuth.setState({ status: "signed-in", tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope }, error: null });
}

/** Every request the client made: method, path, and JSON body. */
function recordFetch(answer: (method: string, path: string) => Response) {
	const calls: { method: string; path: string; body: unknown }[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			const method = init?.method ?? "GET";
			calls.push({ method, path: url.pathname.replace(/^\/v1/, ""), body: init?.body ? JSON.parse(String(init.body)) : undefined });
			return answer(method, url.pathname.replace(/^\/v1/, ""));
		}),
	);
	return calls;
}

const playlistJson = (id: string, name: string) => ({ id, name, description: "", public: false, collaborative: false, uri: `spotify:playlist:${id}`, images: [], owner: { id: "me", display_name: "Me" }, items: { total: 0 } });

beforeEach(() => useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" }));
afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
});

describe("saving playlists", () => {
	it("creates a private playlist at /me/playlists, falling back to the per-user path", async () => {
		signIn(PLAYLIST_SCOPE);
		let calls = recordFetch(() => json(playlistJson("p1", "Top songs · 2025"), 201));
		const made = await createPlaylist("Top songs · 2025", "From Statsify", "me");
		expect(made).toMatchObject({ id: "p1", name: "Top songs · 2025" });
		expect(calls).toEqual([{ method: "POST", path: "/me/playlists", body: { name: "Top songs · 2025", description: "From Statsify", public: false } }]);

		calls = recordFetch((_, path) => (path === "/me/playlists" ? err(404, "Not found") : json(playlistJson("p2", "X"), 201)));
		await createPlaylist("X", "", "user/1");
		expect(calls.map((c) => c.path)).toEqual(["/me/playlists", "/users/user%2F1/playlists"]);
	});

	it("adds songs 100 at a time, in order, using /tracks only when /items doesn't exist", async () => {
		signIn(PLAYLIST_SCOPE);
		const uris = Array.from({ length: 230 }, (_, i) => `spotify:track:t${i}`);
		let calls = recordFetch(() => json({ snapshot_id: "s" }, 201));
		await addPlaylistItems("p1", uris);
		expect(calls.map((c) => [c.path, (c.body as { uris: string[] }).uris.length])).toEqual([
			["/playlists/p1/items", 100],
			["/playlists/p1/items", 100],
			["/playlists/p1/items", 30],
		]);
		expect(calls.flatMap((c) => (c.body as { uris: string[] }).uris)).toEqual(uris);

		calls = recordFetch((_, path) => (path.endsWith("/items") ? err(404, "Not found") : json({ snapshot_id: "s" }, 201)));
		await addPlaylistItems("p1", uris.slice(0, 150));
		expect(calls.map((c) => c.path)).toEqual(["/playlists/p1/items", "/playlists/p1/tracks", "/playlists/p1/tracks"]);
	});

	it("knows when a sign-in predates the permission", () => {
		signIn("user-top-read user-read-private");
		expect(hasScope(PLAYLIST_SCOPE)).toBe(false);
		signIn(`user-top-read ${PLAYLIST_SCOPE}`);
		expect(hasScope(PLAYLIST_SCOPE)).toBe(true);
		// Not recorded: let Spotify decide (its 403 asks for a new sign-in).
		signIn("");
		expect(hasScope(PLAYLIST_SCOPE)).toBe(true);
		signOut();
		expect(hasScope(PLAYLIST_SCOPE)).toBe(false);
	});

	it("works in the demo: the new playlist is first in the library, with its songs", async () => {
		enterDemo();
		resetDemoPlayer();
		const before = await getMyPlaylists();
		const firstSongs = await getPlaylistItems(before[0].id);
		const uris = firstSongs.slice(0, 3).map((i) => i.track.uri);
		const made = await createPlaylist("Forgotten favourites", "From Statsify", "demo-listener");
		await addPlaylistItems(made.id, [...uris, "spotify:track:doesnotexist", "not a uri"]);
		const after = await getMyPlaylists();
		expect(after[0]).toMatchObject({ id: made.id, name: "Forgotten favourites", public: false, trackCount: 3 });
		expect((await getPlaylistItems(made.id)).map((i) => i.track.uri)).toEqual(uris);
	});
});
