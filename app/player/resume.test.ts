import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useToasts } from "../lib/notify";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import type { PlaybackState, Track } from "../spotify/types";
import { resumeRequest, stoppedAt, useResume, watchPlayback } from "./resume";
import { usePlayer } from "./store";

const MIN = 60_000;

function track(id: string, durationMs = 4 * MIN): Track {
	return {
		id,
		kind: "track",
		name: `Song ${id}`,
		uri: `spotify:track:${id}`,
		durationMs,
		explicit: false,
		popularity: null,
		previewUrl: null,
		artists: [{ id: "ar", name: "Artist", uri: "spotify:artist:ar" }],
		album: { id: "al", name: "Album", uri: "spotify:album:al", images: [] } as unknown as Track["album"],
		trackNumber: 1,
		isLocal: false,
		url: "",
	};
}

function state(item: Track | null, progressMs: number, fetchedAt: number, isPlaying = true, context: string | null = "spotify:playlist:pl"): PlaybackState {
	return { device: null, isPlaying, progressMs, shuffle: false, repeat: "off", item, context: context ? { type: "playlist", uri: context } : null, fetchedAt, actions: { disallows: {} } };
}

describe("where a song stopped", () => {
	it("is the last position plus the time it kept playing until the next song began", () => {
		const prev = state(track("a"), 60_000, 1_000_000);
		// The next song had played 5 s when seen at t = 1,030,000, so it began at 1,025,000.
		expect(stoppedAt(prev, state(track("b"), 5_000, 1_030_000))).toBe(85_000);
		// Paused: exactly where it was.
		expect(stoppedAt(state(track("a"), 60_000, 1_000_000, false), null)).toBe(60_000);
		// Never past the end.
		expect(stoppedAt(prev, state(track("b"), 0, 9_000_000, false))).toBe(4 * MIN);
	});

	it("continues the last song in its playlist or album, or on its own", () => {
		const last = { uri: "spotify:track:a", contextUri: "spotify:album:x", positionMs: 90_000, durationMs: 4 * MIN, name: "A", at: 0 };
		expect(resumeRequest(last)).toEqual({ contextUri: "spotify:album:x", offset: { uri: "spotify:track:a" }, positionMs: 90_000 });
		expect(resumeRequest({ ...last, contextUri: "spotify:artist:y" })).toEqual({ uris: ["spotify:track:a"], offset: { uri: "spotify:track:a" }, positionMs: 90_000 });
		// Almost finished: start it again rather than play the last few seconds.
		expect(resumeRequest({ ...last, positionMs: 4 * MIN - 5_000 }).positionMs).toBe(0);
	});
});

describe("resuming", () => {
	let stop: () => void;
	const seek = vi.fn(async () => {});
	beforeEach(() => {
		localStorage.clear();
		useResume.getState().clear();
		useSettings.setState({ resumeSongs: true });
		useToasts.setState({ toasts: [] });
		seek.mockClear();
		usePlayer.setState({ state: null, seek });
		stop = watchPlayback();
	});
	afterEach(() => stop());

	const now = Date.now();

	it("remembers where a skipped song stopped and picks it up next time, with Start over", () => {
		usePlayer.setState({ state: state(track("a"), 70_000, now) });
		usePlayer.setState({ state: state(track("b"), 1_000, now + 1_000) });
		expect(useResume.getState().songs["spotify:track:a"].ms).toBe(70_000);
		expect(seek).not.toHaveBeenCalled();

		usePlayer.setState({ state: state(track("a"), 2_000, now + 60_000) });
		expect(seek).toHaveBeenCalledWith(70_000);
		expect(useResume.getState().songs["spotify:track:a"]).toBeUndefined();
		const t = useToasts.getState().toasts.at(-1)!;
		expect(t.title).toMatch(/Picked up “Song a” at 1:10/);
		t.action!.run();
		expect(seek).toHaveBeenLastCalledWith(0);
	});

	it("forgets songs that finished, barely started, or are already well under way", () => {
		usePlayer.setState({ state: state(track("a"), 4 * MIN - 5_000, now, false) });
		usePlayer.setState({ state: state(track("b"), 10_000, now + 1_000, false) });
		expect(useResume.getState().songs["spotify:track:a"]).toBeUndefined();
		usePlayer.setState({ state: state(track("c"), 0, now + 2_000, false) });
		expect(useResume.getState().songs["spotify:track:b"]).toBeUndefined();

		useResume.getState().remember("spotify:track:d", 100_000, 4 * MIN);
		usePlayer.setState({ state: state(track("d"), 50_000, now + 3_000) });
		expect(seek).not.toHaveBeenCalled();
	});

	it("does nothing when turned off", () => {
		useSettings.setState({ resumeSongs: false });
		useResume.getState().remember("spotify:track:a", 100_000, 4 * MIN);
		usePlayer.setState({ state: state(track("a"), 1_000, now) });
		expect(seek).not.toHaveBeenCalled();
	});

	it("remembers the song playing when Spotify closes, for Play to continue it", () => {
		usePlayer.setState({ state: state(track("a"), 95_000, now, false) });
		usePlayer.setState({ state: null });
		expect(useResume.getState().last).toMatchObject({ uri: "spotify:track:a", contextUri: "spotify:playlist:pl", positionMs: 95_000 });
		expect(useResume.getState().songs["spotify:track:a"].ms).toBe(95_000);
	});

	it("ignores podcasts and drops bad saved data", () => {
		useResume.getState().remember("spotify:episode:x", 100_000, 30 * MIN);
		expect(useResume.getState().songs).toEqual({});
		localStorage.setItem("ss.resume", JSON.stringify({ state: { songs: { "spotify:track:ok": { ms: 1, at: Date.now() }, "javascript:alert(1)": { ms: 1, at: 1 }, "spotify:track:old": { ms: 1, at: 0 } }, last: { uri: "nope" } }, version: 0 }));
		void useResume.persist.rehydrate();
		expect(Object.keys(useResume.getState().songs)).toEqual(["spotify:track:ok"]);
		expect(useResume.getState().last).toBeNull();
	});
});

describe("across sessions", () => {
	const remembered = () => {
		useResume.getState().remember("spotify:track:a", 100_000, 4 * MIN);
		useResume.getState().setLast({ uri: "spotify:track:a", contextUri: null, positionMs: 100_000, durationMs: 4 * MIN, name: "A", at: Date.now() });
	};
	const forgotten = () => expect(useResume.getState()).toMatchObject({ songs: {}, last: null });
	afterEach(() => useAuth.setState({ status: "signed-out", tokens: null }));

	it("forgets where songs stopped when the session ends", () => {
		useAuth.setState({ status: "signed-in" });
		remembered();
		useAuth.setState({ status: "signed-out", tokens: null });
		forgotten();
	});

	it("never carries the demo's made-up songs into a real account", () => {
		useAuth.setState({ status: "demo" });
		remembered();
		useAuth.setState({ status: "signing-in" });
		forgotten();
	});

	it("keeps them while the session carries on", () => {
		useAuth.setState({ status: "signed-in" });
		remembered();
		useAuth.setState({ status: "signed-in" });
		expect(useResume.getState().last?.uri).toBe("spotify:track:a");
	});
});
