import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";

vi.mock("../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	transferPlayback: vi.fn(async () => {}),
	getPlaybackState: vi.fn(async () => null),
}));

const api = await import("../spotify/endpoints");
const { useAuth } = await import("../spotify/auth");
const { useConsent } = await import("../spotify/consent");
const { usePlayer } = await import("./store");
const { startWebPlayer, stopWebPlayer } = await import("./webPlayer");

/** Stands in for Spotify's Web Playback SDK player: the test says when it is ready. */
class FakePlayer {
	static made: FakePlayer[] = [];
	private listeners = new Map<string, (payload: { device_id: string }) => void>();
	disconnect = vi.fn();
	constructor() {
		FakePlayer.made.push(this);
	}
	addListener(event: string, listener: (payload: { device_id: string }) => void) {
		this.listeners.set(event, listener);
		return true;
	}
	connect() {
		return Promise.resolve(true);
	}
	ready(deviceId: string) {
		this.listeners.get("ready")?.({ device_id: deviceId });
	}
}
Object.assign(window, { Spotify: { Player: FakePlayer } });

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the in-app web player", () => {
	const signIn = (scope: string) =>
		useAuth.setState({ status: "signed-in", tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope } });

	beforeEach(() => {
		stopWebPlayer();
		FakePlayer.made = [];
		vi.clearAllMocks();
		useConsent.setState({ feature: null });
		signIn("streaming user-read-email user-read-private user-modify-playback-state");
	});

	it("asks to sign in again, and loads nothing, when the sign-in lacks the SDK's scopes", async () => {
		// A sign-in from before the browser player needed the email scope.
		signIn("streaming user-read-private user-modify-playback-state");
		await startWebPlayer();
		await flush();
		expect(useConsent.getState().feature).toBe("browser");
		expect(FakePlayer.made).toHaveLength(0);
		expect(usePlayer.getState().webPlayerStatus).toBe("off");
	});

	it("becomes the playback device once the SDK is ready", async () => {
		const start = startWebPlayer();
		await flush();
		FakePlayer.made[0].ready("web-1");
		await start;
		expect(usePlayer.getState()).toMatchObject({ webPlayerStatus: "ready", webDeviceId: "web-1" });
		expect(api.transferPlayback).toHaveBeenCalledWith("web-1", false);
	});

	it("a start overtaken by sign-out leaves no web player behind", async () => {
		const start = startWebPlayer();
		await flush();
		stopWebPlayer();
		FakePlayer.made[0].ready("web-2");
		await start;
		expect(usePlayer.getState()).toMatchObject({ webPlayerStatus: "off", webDeviceId: null });
		expect(api.transferPlayback).not.toHaveBeenCalled();
		expect(FakePlayer.made[0].disconnect).toHaveBeenCalled();
	});

	it("starting twice at once makes one player, not two", async () => {
		const first = startWebPlayer();
		const second = startWebPlayer();
		await flush();
		expect(FakePlayer.made).toHaveLength(1);
		FakePlayer.made[0].ready("web-3");
		await Promise.all([first, second]);
		expect(usePlayer.getState()).toMatchObject({ webPlayerStatus: "ready", webDeviceId: "web-3" });
		expect(api.transferPlayback).toHaveBeenCalledTimes(1);
	});
});
