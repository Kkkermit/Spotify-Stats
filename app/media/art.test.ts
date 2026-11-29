import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";
import type { Artist, Track } from "../spotify/types";

vi.mock("../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	getTrack: vi.fn(async () => null),
	getArtist: vi.fn(async () => ({ images: [], genres: [] }) as unknown as Artist),
}));

const api = await import("../spotify/endpoints");
const { useAuth } = await import("../spotify/auth");
const { resetArtSession, useArt, useKnownIds } = await import("./art");

const TRACK = "4uLU6hMCjMI75M1A2tKUQC";

/** What another program, an older version or a hand edit could have left in `ss.art`. */
function seedCache(value: unknown) {
	localStorage.setItem("ss.art", typeof value === "string" ? value : JSON.stringify(value));
	resetArtSession();
}

beforeEach(() => {
	vi.clearAllMocks();
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" },
	});
});
afterEach(() => {
	useAuth.setState({ status: "signed-out", tokens: null });
	resetArtSession();
});

describe("the saved picture cache", () => {
	it("survives a cache whose tables are missing or not objects", async () => {
		for (const tables of [{ tracks: null, artists: null, names: null }, { tracks: "x", artists: 1, names: [] }, {}]) {
			seedCache({ v: 1, ...tables });
			const { result, unmount } = renderHook(() => [
				useArt({ kind: "track", uri: `spotify:track:${TRACK}` }),
				useArt({ kind: "artist", name: "Mara Vale", uri: null }),
				useKnownIds(`spotify:track:${TRACK}`, "Mara Vale"),
			]);
			expect(result.current).toEqual([undefined, undefined, { album: null, artist: null }]);
			await waitFor(() => expect(api.getTrack).toHaveBeenCalledWith(TRACK));
			unmount();
			vi.clearAllMocks();
		}
	});

	it("drops malformed entries and picture links that aren't https, keeping good ones", () => {
		const now = Date.now();
		seedCache({
			v: 1,
			tracks: {
				[TRACK]: {
					img: ["https://i.scdn.co/image/good"],
					artists: [
						["artist1", "Mara Vale"],
						[{}, 5],
					],
					album: "album1",
					at: now,
				},
				bad1aaaaaa: { img: ["javascript:alert(1)"], artists: [], at: now },
				bad2: { img: "https://i.scdn.co/image/x", artists: [], at: now },
				bad3: { img: [], artists: null, at: now },
			},
			artists: {
				artist1: { img: ["https://i.scdn.co/image/face"], genres: ["indie", 7], at: now },
				artist2: { img: [{ url: "x" }], at: "soon" },
			},
			names: { "mara vale": "artist1", other: { id: 1 } },
		});
		const { result } = renderHook(() => ({
			cover: useArt({ kind: "track", uri: `spotify:track:${TRACK}` }),
			face: useArt({ kind: "artist", name: "Mara Vale", uri: null }),
			ids: useKnownIds(`spotify:track:${TRACK}`, "Mara Vale"),
			bad: useArt({ kind: "track", uri: "spotify:track:bad1aaaaaa" }),
		}));
		expect(result.current.cover?.map((i) => i.url)).toEqual(["https://i.scdn.co/image/good"]);
		expect(result.current.face?.map((i) => i.url)).toEqual(["https://i.scdn.co/image/face"]);
		expect(result.current.ids).toEqual({ album: "album1", artist: "artist1" });
		expect(result.current.bad).toBeUndefined();
	});

	it("treats artist names like constructor and __proto__ as names, not as Object's own members", async () => {
		seedCache({ v: 1, tracks: {}, artists: {}, names: {} });
		const { result } = renderHook(() => [
			useKnownIds(null, "Constructor"),
			useKnownIds(null, "__proto__"),
			useArt({ kind: "artist", name: "constructor", uri: null }),
		]);
		expect(result.current).toEqual([{ album: null, artist: null }, { album: null, artist: null }, undefined]);
		await new Promise((r) => setTimeout(r, 10));
		expect(api.getArtist).not.toHaveBeenCalled();
		expect(Object.prototype).not.toHaveProperty("img");
	});

	it("learns an artist called __proto__ from a track like any other", async () => {
		seedCache("not json");
		vi.mocked(api.getTrack).mockResolvedValueOnce({
			album: { id: "al", images: [] },
			artists: [{ id: "artistP", name: "__proto__" }],
		} as unknown as Track);
		const { result } = renderHook(() => useKnownIds(`spotify:track:${TRACK}`, "__proto__"));
		renderHook(() => useArt({ kind: "track", uri: `spotify:track:${TRACK}` }));
		await waitFor(() => expect(result.current.artist).toBe("artistP"));
		expect(({} as Record<string, unknown>).artistP).toBeUndefined();
	});
});
