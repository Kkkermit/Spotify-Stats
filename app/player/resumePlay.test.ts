import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";

vi.mock("../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	play: vi.fn(async () => {}),
	pause: vi.fn(async () => {}),
	getPlaybackState: vi.fn(async () => null),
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
