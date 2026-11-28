import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { completeLogin, getAccessToken, signOut, useAuth } from "./auth";
import { buildPath, collectPages, spotify, SpotifyError } from "./client";
import * as N from "./normalize";
import { base64Url, codeChallenge, randomString } from "./pkce";

const CLIENT_ID = "0123456789abcdef0123456789abcdef";

function json(body: unknown, init: ResponseInit = {}) {
	return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" }, ...init });
}

function signIn(expiresInMs = 3_600_000) {
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "access-1", refreshToken: "refresh-1", expiresAt: Date.now() + expiresInMs, scope: "" },
		error: null,
	});
}

beforeEach(() => {
	useSettings.setState({ clientId: CLIENT_ID });
});

afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
});

describe("PKCE", () => {
	it("matches the RFC 7636 test vector", async () => {
		expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
	});

	it("generates verifiers from the unreserved character set", () => {
		const v = randomString(128);
		expect(v).toHaveLength(128);
		expect(v).toMatch(/^[A-Za-z0-9\-._~]+$/);
	});

	it("base64url-encodes without padding", () => {
		expect(base64Url(new Uint8Array([251, 255]).buffer)).toBe("-_8");
	});
});

describe("auth", () => {
	it("rejects a callback whose state doesn't match", async () => {
		localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v", state: "expected", redirectUri: "http://127.0.0.1:5173/callback", createdAt: Date.now() }));
		await expect(completeLogin("http://127.0.0.1:5173/callback?code=abc&state=forged")).rejects.toMatchObject({ code: "state_mismatch" });
	});

	it("explains a denied consent", async () => {
		await expect(completeLogin("http://127.0.0.1:5173/callback?error=access_denied")).rejects.toThrow(/cancelled/);
	});

	it("exchanges the code with the PKCE verifier and stores tokens", async () => {
		localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "the-verifier", state: "s1", redirectUri: "http://127.0.0.1:5173/callback", createdAt: Date.now() }));
		const fetchMock = vi.fn(async () => json({ access_token: "A", refresh_token: "R", expires_in: 3600, scope: "user-top-read" }));
		vi.stubGlobal("fetch", fetchMock);
		await completeLogin("http://127.0.0.1:5173/callback?code=abc&state=s1");
		const body = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as URLSearchParams;
		expect(body.get("code_verifier")).toBe("the-verifier");
		expect(body.get("client_id")).toBe(CLIENT_ID);
		expect(body.has("client_secret")).toBe(false);
		expect(useAuth.getState().status).toBe("signed-in");
		expect(useAuth.getState().tokens?.accessToken).toBe("A");
	});

	it("shares one refresh between concurrent callers", async () => {
		signIn(10_000); // inside the 60 s refresh window
		const fetchMock = vi.fn(async () => json({ access_token: "fresh", expires_in: 3600 }));
		vi.stubGlobal("fetch", fetchMock);
		const [a, b] = await Promise.all([getAccessToken(), getAccessToken()]);
		expect(a).toBe("fresh");
		expect(b).toBe("fresh");
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(useAuth.getState().tokens?.refreshToken).toBe("refresh-1");
	});

	it("signs out when the refresh token is revoked", async () => {
		signIn(0);
		vi.stubGlobal("fetch", vi.fn(async () => json({ error: "invalid_grant" }, { status: 400 })));
		await expect(getAccessToken()).rejects.toMatchObject({ code: "expired" });
		expect(useAuth.getState().status).toBe("signed-out");
		expect(useAuth.getState().error).toMatch(/expired/);
	});
});

describe("API client", () => {
	it("builds paths with only defined query params", () => {
		expect(buildPath("/me/top/tracks", { time_range: "short_term", limit: 50, after: undefined })).toBe("/me/top/tracks?time_range=short_term&limit=50");
		expect(buildPath("https://api.spotify.com/v1/me/tracks?offset=50&limit=50")).toBe("/me/tracks?offset=50&limit=50");
	});

	it("refreshes once on 401 and retries", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(json({ error: { message: "expired" } }, { status: 401 }))
			.mockResolvedValueOnce(json({ access_token: "new", expires_in: 3600 }))
			.mockResolvedValueOnce(json({ id: "me" }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me")).resolves.toEqual({ id: "me" });
		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect((fetchMock.mock.calls[2][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer new" });
	});

	it("waits for Retry-After on 429", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "0" } }))
			.mockResolvedValueOnce(json({ ok: true }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me")).resolves.toEqual({ ok: true });
	});

	it.each([
		[404, "NO_ACTIVE_DEVICE", "Player command failed: No active device found", "no_active_device"],
		[403, "PREMIUM_REQUIRED", "Player command failed: Premium required", "premium_required"],
		[403, undefined, "Forbidden", "forbidden"],
		[404, undefined, "Resource not found", "not_found"],
	])("maps %i %s to %s", async (status, reason, message, code) => {
		signIn();
		vi.stubGlobal("fetch", vi.fn(async () => json({ error: { status, message, reason } }, { status })));
		const err = (await spotify("/me/player/play", { method: "PUT" }).catch((e: unknown) => e)) as SpotifyError;
		expect(err).toBeInstanceOf(SpotifyError);
		expect(err.code).toBe(code);
	});

	it("treats 204 as an empty result", async () => {
		signIn();
		vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
		await expect(spotify("/me/player")).resolves.toBeUndefined();
	});

	it("follows next links across pages", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(json({ items: [1, 2], next: "https://api.spotify.com/v1/me/tracks?offset=2", total: 3 }))
			.mockResolvedValueOnce(json({ items: [3], next: null, total: 3 }));
		vi.stubGlobal("fetch", fetchMock);
		const progress: number[] = [];
		const { items, total } = await collectPages<number>("/me/tracks", { onPage: (n) => progress.push(n) });
		expect(items).toEqual([1, 2, 3]);
		expect(total).toBe(3);
		expect(progress).toEqual([2, 3]);
		expect(fetchMock.mock.calls[1][0]).toBe("https://api.spotify.com/v1/me/tracks?offset=2");
	});
});

describe("normalisers (Spotify 2026 shapes)", () => {
	const rawTrack = {
		id: "t1",
		type: "track",
		name: "Song",
		uri: "spotify:track:t1",
		duration_ms: 180000,
		explicit: true,
		artists: [{ id: "a1", name: "Artist", uri: "spotify:artist:a1" }],
		album: { id: "al1", name: "Album", release_date: "1999-03-04", images: [{ url: "x", width: 64, height: 64 }] },
	};

	it("tolerates removed fields (popularity, followers, product)", () => {
		const t = N.track(rawTrack)!;
		expect(t.popularity).toBeNull();
		expect(t.album.releaseYear).toBe(1999);
		expect(N.artist({ id: "a", name: "A" }).followers).toBeNull();
		const u = N.user({ id: "u1", display_name: "U" });
		expect(u.product).toBeNull();
		expect(u.country).toBeNull();
	});

	it("reads playlist totals from `items` (new) and `tracks` (legacy)", () => {
		expect(N.playlist({ id: "p", name: "P", items: { total: 12 } }).trackCount).toBe(12);
		expect(N.playlist({ id: "p", name: "P", tracks: { total: 7 } }).trackCount).toBe(7);
	});

	it("reads playlist entries from `item` (new) and `track` (legacy)", () => {
		expect(N.playlistItem({ added_at: "2024-01-01T00:00:00Z", item: rawTrack })?.track.id).toBe("t1");
		expect(N.playlistItem({ added_at: null, track: rawTrack })?.track.id).toBe("t1");
		expect(N.playlistItem({ track: null })).toBeNull();
	});

	it("maps podcast episodes to playable items", () => {
		const ep = N.track({ type: "episode", id: "e1", name: "Ep", uri: "spotify:episode:e1", duration_ms: 1000, show: { id: "s1", name: "Show" }, images: [] })!;
		expect(ep.kind).toBe("episode");
		expect(ep.artists[0].name).toBe("Show");
	});

	it("strips HTML from playlist descriptions", () => {
		expect(N.decodeEntities('Chill &amp; <a href="spotify:x">focus</a> &#x27;n&#x27; study')).toBe("Chill & focus 'n' study");
	});
});
