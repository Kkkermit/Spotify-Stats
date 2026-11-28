import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";
import type { Track } from "../spotify/types";

vi.mock("../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	play: vi.fn(async () => {}),
	pause: vi.fn(async () => {}),
	getPlaybackState: vi.fn(async () => null),
	seek: vi.fn(async () => {}),
}));

const api = await import("../spotify/endpoints");
const { useResume } = await import("./resume");
const { usePlayer } = await import("./store");
const { useSettings } = await import("../settings/store");

describe("Play after Spotify was closed", () => {
	beforeEach(() => {
		vi.mocked(api.play).mockClear();
		useSettings.setState({ resumeSongs: true });
		usePlayer.setState({ state: null });
		useResume.getState().setLast({ uri: "spotify:track:abc", contextUri: "spotify:playlist:pl", positionMs: 83_000, durationMs: 200_000, name: "Abc", at: Date.now() });
	});

	it("continues the last song in its playlist from where it stopped", async () => {
		await usePlayer.getState().togglePlay();
		expect(api.play).toHaveBeenCalledWith({ deviceId: undefined, contextUri: "spotify:playlist:pl", offset: { uri: "spotify:track:abc" }, positionMs: 83_000 });
	});

	it("just resumes Spotify when that's turned off", async () => {
		useSettings.setState({ resumeSongs: false });
		await usePlayer.getState().togglePlay();
		expect(api.play).toHaveBeenCalledWith({ deviceId: undefined });
	});
});

describe("seeking", () => {
	const track = { id: "abc", uri: "spotify:track:abc", name: "Abc", durationMs: 200_000 } as unknown as Track;
	const snapshot = (progressMs: number) => ({ device: null, isPlaying: true, progressMs, shuffle: false, repeat: "off" as const, item: track, context: null, fetchedAt: Date.now(), actions: { disallows: {} } });

	it("keeps the new position when Spotify briefly reports the old one", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		await usePlayer.getState().seek(90_000);
		expect(api.seek).toHaveBeenCalledWith(90_000);
		// A poll answered before Spotify applied the seek still says 0:30.
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(30_500));
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state!.progressMs).toBeGreaterThanOrEqual(90_000);
		expect(usePlayer.getState().state!.progressMs).toBeLessThan(92_000);
		// Once Spotify agrees, its numbers are used as they are.
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(90_400));
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state!.progressMs).toBe(90_400);
	});
});
