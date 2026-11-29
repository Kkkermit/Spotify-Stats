/**
 * Simulated regression suite for "Start Spotify hidden automatically" (player/autostart.ts and
 * its use in player/store.ts).
 *
 * A small fake Spotify Connect world stands in for the Web API and the Rust launcher:
 * - `sim.others` are devices that are online anyway (a phone, a speaker, another PC...).
 * - Launching Spotify (when `sim.launchResult.ok`) makes the PC come online `sim.bootMs` later
 *   (null: never, e.g. it is stuck on its login screen).
 * - Player commands fail with NO_ACTIVE_DEVICE until something is active, like the real API.
 * Fake timers drive the clock, so the 25-second waits take no real time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";
import type * as Platform from "../lib/platform";
import type { LaunchResult } from "../lib/platform";
import type { Device, PlaybackState, Track } from "../spotify/types";

const env = vi.hoisted(() => ({ desktop: true }));

vi.mock("../lib/platform", async (original) => ({
	...(await original<typeof Platform>()),
	// Read on every use, so a test can switch between the desktop and the web build.
	get IS_DESKTOP() {
		return env.desktop;
	},
	launchSpotifyHidden: vi.fn(),
	openExternal: vi.fn(async () => true),
}));

vi.mock("../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	getDevices: vi.fn(),
	getPlaybackState: vi.fn(),
	transferPlayback: vi.fn(),
	play: vi.fn(),
	pause: vi.fn(),
	next: vi.fn(),
	previous: vi.fn(),
	seek: vi.fn(),
	setVolume: vi.fn(),
	setShuffle: vi.fn(),
	setRepeat: vi.fn(),
	addToQueue: vi.fn(),
}));

const api = await import("../spotify/endpoints");
const platform = await import("../lib/platform");
const { SpotifyError } = await import("../spotify/client");
const { queryClient } = await import("../spotify/queries");
const { AUTOSTART, canAutostart, isComputer, resetAutostart, startSpotifyHidden } = await import("./autostart");
const { usePlayer } = await import("./store");
const { useResume } = await import("./resume");
const { useSettings } = await import("../settings/store");
const { useAuth } = await import("../spotify/auth");
const { useAnnouncer, useToasts } = await import("../lib/notify");

/* ---------------- The simulated world ---------------- */

const T0 = Date.UTC(2026, 10, 28, 12);

function dev(id: string, type: string, extra: Partial<Device> = {}): Device {
	return {
		id,
		name: id.toUpperCase(),
		type,
		isActive: false,
		isRestricted: false,
		volumePercent: 50,
		supportsVolume: true,
		...extra,
	};
}
/** This PC's Spotify app, once it has been started and has come online. */
const PC = dev("pc", "Computer", { name: "DESKTOP-PC" });
const PHONE = dev("phone", "Smartphone", { name: "Pixel" });
const SPEAKER = dev("speaker", "Speaker", { name: "Kitchen" });
const OTHER_PC = dev("laptop", "Computer", { name: "Work laptop" });

interface Sim {
	others: Device[];
	launchResult: LaunchResult;
	bootMs: number | null;
	launchedAt: number | null;
	pcRestricted: boolean;
	active: string | null;
	state: PlaybackState | null;
}
let sim: Sim;
/** When each GET /me/player/devices was made. */
let deviceCalls: number[] = [];

function listed(): Device[] {
	const pcUp = sim.launchedAt !== null && sim.bootMs !== null && Date.now() - sim.launchedAt >= sim.bootMs;
	const all = [...sim.others, ...(pcUp ? [{ ...PC, isRestricted: sim.pcRestricted }] : [])];
	return all.map((d) => ({ ...d, isActive: d.isActive || d.id === sim.active }));
}

const noActiveDevice = () => new SpotifyError("Player command failed: No active device found", 404, "no_active_device");

/** Like the real API: a command goes to `deviceId`, or else to the active device. */
function command(deviceId?: string | null): void {
	const target = deviceId ?? sim.active;
	if (!target || !listed().some((d) => d.id === target && !d.isRestricted)) throw noActiveDevice();
	sim.active = target;
}

const TRACK = { id: "t1", uri: "spotify:track:t1", name: "Song", durationMs: 200_000, artists: [] } as unknown as Track;
function snapshot(isPlaying: boolean, progressMs = 30_000): PlaybackState {
	return {
		device: null,
		isPlaying,
		progressMs,
		shuffle: false,
		repeat: "off",
		item: TRACK,
		context: null,
		fetchedAt: Date.now(),
		actions: { disallows: {} },
	};
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const settle = () => vi.advanceTimersByTimeAsync(0);
const player = () => usePlayer.getState();
const launches = () => vi.mocked(platform.launchSpotifyHidden).mock.calls.length;
const transfers = () => vi.mocked(api.transferPlayback).mock.calls;
const playCalls = () => vi.mocked(api.play).mock.calls.map(([req]) => req);
/** Polls made by the wait, i.e. device lookups after the first `n` (made by the presses). */
const pollsAfter = (n: number) => deviceCalls.length - n;

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

beforeEach(() => {
	vi.useFakeTimers({ now: T0 });
	vi.clearAllMocks();
	sim = {
		others: [],
		launchResult: { ok: true, via: "test" },
		bootMs: 2_500,
		launchedAt: null,
		pcRestricted: false,
		active: null,
		state: null,
	};
	deviceCalls = [];
	env.desktop = true;
	resetAutostart();
	usePlayer.getState().resetAll();
	useSettings.setState({ startSpotifyHidden: true, resumeSongs: true });
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: T0 + 3_600_000, scope: "" },
	});
	useResume.getState().clear();
	useToasts.setState({ toasts: [] });

	vi.mocked(platform.launchSpotifyHidden).mockImplementation(async () => {
		if (!env.desktop) return { ok: false, reason: "unsupported" };
		if (sim.launchResult.ok) sim.launchedAt ??= Date.now();
		return sim.launchResult;
	});
	vi.mocked(api.getDevices).mockImplementation(async () => {
		deviceCalls.push(Date.now());
		return listed();
	});
	vi.mocked(api.getPlaybackState).mockImplementation(async () => sim.state);
	vi.mocked(api.transferPlayback).mockImplementation(async (id: string) => {
		if (!listed().some((d) => d.id === id && !d.isRestricted))
			throw new SpotifyError("Device not found", 404, "not_found");
		sim.active = id;
	});
	vi.mocked(api.play).mockImplementation(async (req = {}) => command(req.deviceId));
	vi.mocked(api.pause).mockImplementation(async (id) => command(id));
	vi.mocked(api.next).mockImplementation(async (id) => command(id));
	vi.mocked(api.previous).mockImplementation(async (id) => command(id));
	vi.mocked(api.seek).mockImplementation(async () => command());
	vi.mocked(api.setVolume).mockImplementation(async () => command());
	vi.mocked(api.setShuffle).mockImplementation(async () => command());
	vi.mocked(api.setRepeat).mockImplementation(async () => command());
	vi.mocked(api.addToQueue).mockImplementation(async () => command());
});

afterEach(() => {
	// Drop anything still waiting so it can't touch the next test.
	usePlayer.getState().resetAll();
	resetAutostart();
	vi.clearAllTimers();
	vi.useRealTimers();
});

/* ---------------- autostart.ts on its own ---------------- */

describe("canAutostart / isComputer", () => {
	it("is on only in the desktop app, signed in to a real account, with the setting on", () => {
		expect(canAutostart()).toBe(true);
		useSettings.setState({ startSpotifyHidden: false });
		expect(canAutostart()).toBe(false);
		useSettings.setState({ startSpotifyHidden: true });
		for (const status of ["demo", "signed-out", "signing-in"] as const) {
			useAuth.setState({ status });
			expect(canAutostart()).toBe(false);
		}
		useAuth.setState({ status: "signed-in" });
		env.desktop = false;
		expect(canAutostart()).toBe(false);
	});

	it("counts only usable computers", () => {
		expect(isComputer(PC)).toBe(true);
		expect(isComputer(dev("x", "computer"))).toBe(true);
		expect(isComputer(dev("x", "COMPUTER"))).toBe(true);
		expect(isComputer({ ...PC, isRestricted: true })).toBe(false);
		expect(isComputer({ ...PC, id: null })).toBe(false);
		expect(isComputer(PHONE)).toBe(false);
		expect(isComputer(SPEAKER)).toBe(false);
		expect(isComputer(undefined)).toBe(false);
		expect(isComputer(null)).toBe(false);
	});
});

describe("startSpotifyHidden", () => {
	it("starts Spotify once and polls once a second until it comes online", async () => {
		const outcome = startSpotifyHidden();
		await settle();
		expect(launches()).toBe(1);
		expect(deviceCalls).toEqual([]);
		await advance(2_999);
		expect(deviceCalls).toEqual([T0 + 1_000, T0 + 2_000]);
		await advance(1);
		await expect(outcome).resolves.toEqual({ device: expect.objectContaining({ id: "pc", type: "Computer" }) });
		expect(deviceCalls).toHaveLength(3);
		await advance(60_000);
		expect(deviceCalls).toHaveLength(3);
	});

	it("leaves no timers behind once Spotify is online", async () => {
		const outcome = startSpotifyHidden();
		await advance(3_000);
		await expect(outcome).resolves.toHaveProperty("device");
		// The developer log batches its updates into the next frame.
		await advance(100);
		// Each poll's deadline guard is cleared once that poll answers, not left for the full wait.
		expect(vi.getTimerCount()).toBe(0);
	});

	it("concurrent calls share one attempt", async () => {
		const a = startSpotifyHidden();
		const b = startSpotifyHidden();
		const c = startSpotifyHidden();
		expect(b).toBe(a);
		expect(c).toBe(a);
		await advance(3_000);
		const [ra, rb, rc] = await Promise.all([a, b, c]);
		expect(ra).toEqual(rb);
		expect(rb).toEqual(rc);
		expect(launches()).toBe(1);
		expect(deviceCalls).toHaveLength(3);
	});

	it("gives up after the timeout and never polls after the deadline", async () => {
		sim.bootMs = null;
		let result: unknown;
		void startSpotifyHidden().then((r) => (result = r));
		await advance(AUTOSTART.timeoutMs - 1);
		expect(result).toBeUndefined();
		await advance(1);
		expect(result).toEqual({ error: "timeout" });
		expect(deviceCalls.length).toBeLessThanOrEqual(AUTOSTART.timeoutMs / AUTOSTART.pollMs);
		expect(Math.max(...deviceCalls)).toBeLessThanOrEqual(T0 + AUTOSTART.timeoutMs);
		const polls = deviceCalls.length;
		await advance(5 * 60_000);
		expect(deviceCalls).toHaveLength(polls);
	});

	it("reports a missing install, and any other launch failure, without polling", async () => {
		sim.launchResult = { ok: false, reason: "not_installed" };
		await expect(startSpotifyHidden()).resolves.toEqual({ error: "not_installed" });
		sim.launchResult = { ok: false, reason: "failed", message: "Couldn't start Spotify: access denied" };
		// The reason from the desktop app is kept, for the "Couldn't start Spotify" toast.
		await expect(startSpotifyHidden()).resolves.toEqual({ error: "failed", message: "Couldn't start Spotify: access denied" });
		sim.launchResult = { ok: false, reason: "unsupported" };
		await expect(startSpotifyHidden()).resolves.toMatchObject({ error: "failed" });
		await advance(60_000);
		expect(deviceCalls).toEqual([]);
		// A failed launch doesn't start the cooldown: every attempt tries again.
		expect(launches()).toBe(3);
	});

	it("once Spotify came online, quitting it lets the next attempt start it again at once", async () => {
		sim.bootMs = 500;
		const first = startSpotifyHidden();
		await advance(1_000);
		await expect(first).resolves.toHaveProperty("device");
		expect(launches()).toBe(1);

		// Spotify was quit a few seconds later: no 30 s wait (and the desktop app itself
		// won't start a second copy if one is still running).
		await advance(5_000);
		sim.launchedAt = null;
		const second = startSpotifyHidden();
		await advance(1_000);
		await expect(second).resolves.toHaveProperty("device");
		expect(launches()).toBe(2);
	});

	it("inside the cooldown, waits for the Spotify already starting instead of starting another", async () => {
		sim.bootMs = null; // e.g. it is showing its login screen
		const first = startSpotifyHidden();
		await advance(AUTOSTART.timeoutMs);
		await expect(first).resolves.toEqual({ error: "timeout" });
		// The user signs in to Spotify; it comes online at t = 27 s.
		sim.bootMs = 27_000;
		const second = startSpotifyHidden();
		await advance(2_000);
		await expect(second).resolves.toHaveProperty("device.id", "pc");
		expect(launches()).toBe(1);
	});

	it("stops waiting when cancelled, with no further polls", async () => {
		sim.bootMs = null;
		let cancelled = false;
		let result: unknown;
		void startSpotifyHidden(() => cancelled).then((r) => (result = r));
		await advance(1_500);
		expect(deviceCalls).toHaveLength(1);
		cancelled = true;
		await advance(500);
		expect(result).toEqual({ error: "cancelled" });
		await advance(60_000);
		expect(deviceCalls).toHaveLength(1);
	});

	it("a poll that answers after cancellation is ignored, even if Spotify is online by then", async () => {
		let cancelled = false;
		const late = deferred<Device[]>();
		vi.mocked(api.getDevices).mockImplementationOnce(() => late.promise);
		const outcome = startSpotifyHidden(() => cancelled);
		await advance(1_000);
		cancelled = true;
		late.resolve([PC]);
		await expect(outcome).resolves.toEqual({ error: "cancelled" });
	});

	it("keeps waiting through device-list errors (429, network, 5xx, anything)", async () => {
		sim.bootMs = 0;
		vi.mocked(api.getDevices)
			.mockRejectedValueOnce(new SpotifyError("Too many requests", 429, "rate_limited"))
			.mockRejectedValueOnce(new SpotifyError("Can't reach Spotify. Check your internet connection.", 0, "network"))
			.mockRejectedValueOnce(new SpotifyError("Server error", 503, "server"))
			.mockRejectedValueOnce(new TypeError("Failed to fetch"));
		const outcome = startSpotifyHidden();
		await advance(5_000);
		await expect(outcome).resolves.toHaveProperty("device.id", "pc");
	});

	it("ignores phones, speakers and restricted computers while it waits", async () => {
		sim.others = [PHONE, SPEAKER, dev("tv", "TV"), dev("locked", "Computer", { isRestricted: true })];
		sim.bootMs = 2_000;
		const outcome = startSpotifyHidden();
		await advance(2_000);
		await expect(outcome).resolves.toHaveProperty("device.id", "pc");
	});

	// BUG: a device lookup is never bounded by the deadline. `spotify()` waits out 429s
	// (Retry-After up to 30 s, three times) and fetch has no timeout, so one slow poll stretches
	// the "25 s" wait to minutes, and one that never answers wedges autostart for good.
	it("a slow, rate-limited device lookup can't stretch the wait past the timeout", async () => {
		sim.bootMs = null;
		vi.mocked(api.getDevices).mockImplementationOnce(() => new Promise((r) => setTimeout(() => r([]), 90_000)));
		let result: unknown;
		void startSpotifyHidden().then((r) => (result = r));
		await advance(AUTOSTART.timeoutMs + AUTOSTART.pollMs);
		expect(result).toEqual({ error: "timeout" });
	});

	// BUG: callers share the first caller's isCancelled. A caller from a new session that
	// arrives before the old attempt notices its cancellation gets "cancelled" back.
	it("a caller that isn't cancelled doesn't inherit an earlier caller's cancellation", async () => {
		let oldSessionOver = false;
		void startSpotifyHidden(() => oldSessionOver);
		await advance(300);
		oldSessionOver = true;
		const fresh = startSpotifyHidden(() => false);
		await advance(5_000);
		await expect(fresh).resolves.toHaveProperty("device.id", "pc");
	});
});

/* ---------------- The player store ---------------- */

describe("Play with nothing to play on", () => {
	it("starts Spotify hidden, waits for it, moves playback there and plays", async () => {
		usePlayer.setState({ issue: "spotify_offline" }); // left over from an earlier try
		const press = player().togglePlay();
		await settle();
		expect(player().launching).toBe(true);
		expect(launches()).toBe(1);
		await advance(50);
		expect(useAnnouncer.getState().message).toBe("Starting Spotify in the background");

		await advance(2_000);
		expect(player().launching).toBe(true);
		expect(transfers()).toEqual([]);
		await advance(1_000);
		await press;

		expect(player().launching).toBe(false);
		expect(player().issue).toBeNull();
		expect(launches()).toBe(1);
		expect(pollsAfter(1)).toBe(3);
		expect(transfers()).toEqual([["pc", false]]);
		expect(playCalls()).toEqual([{ deviceId: undefined }, { deviceId: "pc" }]);
		const order = (fn: unknown) => vi.mocked(fn as () => void).mock.invocationCallOrder;
		expect(order(api.transferPlayback)[0]).toBeLessThan(order(api.play)[1]);
		expect(sim.active).toBe("pc");
	});

	it("next and previous are retried on the new device too", async () => {
		const skip = player().next();
		await advance(3_000);
		await skip;
		expect(transfers()).toEqual([["pc", false]]);
		expect(vi.mocked(api.next).mock.calls).toEqual([[undefined], ["pc"]]);
	});

	it("Spotify not installed: says so and doesn't transfer or retry", async () => {
		sim.launchResult = { ok: false, reason: "not_installed" };
		usePlayer.setState({ state: snapshot(false) });
		await player().togglePlay();
		expect(player().issue).toBe("no_spotify");
		expect(player().launching).toBe(false);
		expect(transfers()).toEqual([]);
		expect(playCalls()).toHaveLength(1);
		// The optimistic "playing" is rolled back.
		expect(player().state?.isPlaying).toBe(false);
	});

	it("launch failed: falls back to the plain no-device message", async () => {
		sim.launchResult = { ok: false, reason: "failed", message: "Couldn't start Spotify: permission denied" };
		await player().togglePlay();
		expect(player().issue).toBe("no_device");
		expect(player().launching).toBe(false);
		expect(transfers()).toEqual([]);
	});

	it("Spotify never comes online: spotify_offline after the timeout, then polling stops", async () => {
		sim.bootMs = null;
		const press = player().togglePlay();
		await advance(AUTOSTART.timeoutMs - 1);
		expect(player().launching).toBe(true);
		expect(player().issue).toBeNull();
		await advance(1);
		await press;
		expect(player().issue).toBe("spotify_offline");
		expect(player().launching).toBe(false);
		expect(transfers()).toEqual([]);
		expect(Math.max(...deviceCalls)).toBeLessThanOrEqual(T0 + AUTOSTART.timeoutMs);
		const polls = deviceCalls.length;
		await advance(5 * 60_000);
		expect(deviceCalls).toHaveLength(polls);
	});

	it("a lookup that fails before the launch doesn't stop it", async () => {
		vi.mocked(api.getDevices).mockRejectedValueOnce(new SpotifyError("Too many requests", 429, "rate_limited"));
		const press = player().togglePlay();
		await advance(3_000);
		await press;
		expect(launches()).toBe(1);
		expect(transfers()).toEqual([["pc", false]]);
		expect(player().issue).toBeNull();
	});

	it("device-list errors during the wait don't break it", async () => {
		sim.bootMs = 0;
		vi.mocked(api.getDevices)
			.mockImplementationOnce(async () => listed()) // the press's own lookup
			.mockRejectedValueOnce(new SpotifyError("Too many requests", 429, "rate_limited"))
			.mockRejectedValueOnce(new SpotifyError("Can't reach Spotify. Check your internet connection.", 0, "network"))
			.mockRejectedValueOnce(new Error("boom"));
		const press = player().togglePlay();
		await advance(4_000);
		await press;
		expect(transfers()).toEqual([["pc", false]]);
		expect(player().issue).toBeNull();
		expect(player().launching).toBe(false);
	});
});

describe("rapid presses", () => {
	it("5 x Play, Next and Previous at once: one launch, one shared wait, only the last press runs", async () => {
		const presses = [...Array.from({ length: 5 }, () => player().togglePlay()), player().next(), player().previous()];
		await settle();
		expect(launches()).toBe(1);
		expect(player().launching).toBe(true);
		await advance(3_000);
		await Promise.all(presses);

		expect(launches()).toBe(1);
		expect(pollsAfter(7)).toBe(3); // one shared wait, not seven
		// One move to this PC and one command: the latest press (Previous); the others had
		// joined the same wait and are dropped instead of all replaying afterwards.
		expect(transfers()).toEqual([["pc", false]]);
		expect(playCalls().filter((r) => r?.deviceId === "pc")).toHaveLength(0);
		expect(vi.mocked(api.next).mock.calls.filter(([id]) => id === "pc")).toHaveLength(0);
		expect(vi.mocked(api.previous).mock.calls.at(-1)).toEqual(["pc"]);
		expect(player().launching).toBe(false);
		expect(player().issue).toBeNull();
	});

	it("a press during the wait joins it instead of starting another", async () => {
		const first = player().togglePlay();
		await advance(2_000);
		const second = player().next();
		await advance(1_000);
		await Promise.all([first, second]);
		expect(launches()).toBe(1);
		expect(transfers().every(([id]) => id === "pc")).toBe(true);
	});

	it("once Spotify is up, the next press goes straight to it", async () => {
		const first = player().togglePlay();
		await advance(3_000);
		await first;
		sim.active = null; // it went idle
		await player().togglePlay();
		expect(launches()).toBe(1);
		expect(transfers().at(-1)).toEqual(["pc", false]);
		expect(player().launching).toBe(false);
	});

	it("volume, seek, shuffle and queue never start Spotify", async () => {
		const drags = Array.from({ length: 10 }, (_, i) => player().setVolume(10 + i * 5));
		await advance(3_000);
		await Promise.all(drags);
		await player().seek(10_000);
		await player().toggleShuffle();
		await advance(30_000);
		expect(launches()).toBe(0);
		expect(transfers()).toHaveLength(0);
		expect(player().issue).toBe("no_device");
	});
});

describe("cooldown in the player", () => {
	it("a second Play inside 30 s doesn't start Spotify again but still waits for it", async () => {
		sim.bootMs = null;
		const first = player().togglePlay();
		await advance(AUTOSTART.timeoutMs);
		await first;
		expect(player().issue).toBe("spotify_offline");

		await advance(1_000); // t = 26 s
		sim.bootMs = 28_000; // the user signs in to Spotify; it comes online at t = 28 s
		const second = player().togglePlay();
		await settle();
		expect(player().launching).toBe(true);
		await advance(2_000);
		await second;
		expect(launches()).toBe(1);
		expect(transfers()).toEqual([["pc", false]]);
		expect(player().issue).toBeNull();
		expect(player().launching).toBe(false);
	});

	it("after 30 s, Play may start Spotify again", async () => {
		sim.bootMs = null;
		const first = player().togglePlay();
		await advance(AUTOSTART.timeoutMs);
		await first;
		await advance(AUTOSTART.cooldownMs - AUTOSTART.timeoutMs);
		sim.bootMs = 31_000;
		const second = player().togglePlay();
		await advance(1_000);
		await second;
		expect(launches()).toBe(2);
		expect(transfers()).toEqual([["pc", false]]);
	});
});

describe("session changes", () => {
	it("signing out mid-wait cancels it: no transfer, no issue, not launching", async () => {
		sim.bootMs = 5_000;
		const press = player().togglePlay();
		await advance(1_500);
		player().resetAll();
		useAuth.setState({ status: "signed-out", tokens: null });
		await advance(30_000);
		await press;
		expect(transfers()).toEqual([]);
		expect(playCalls()).toHaveLength(1);
		expect(player().issue).toBeNull();
		expect(player().launching).toBe(false);
		expect(player().devices).toEqual([]);
		// The wait stopped at the next tick: the press's own lookup plus one poll.
		expect(deviceCalls).toHaveLength(2);
	});

	it("a poll that answers after sign-out is ignored", async () => {
		const late = deferred<Device[]>();
		vi.mocked(api.getDevices)
			.mockImplementationOnce(async () => listed())
			.mockImplementationOnce(() => late.promise);
		const press = player().togglePlay();
		await advance(1_000);
		player().resetAll();
		useAuth.setState({ status: "signed-out", tokens: null });
		late.resolve([PC]);
		await advance(0);
		await press;
		expect(transfers()).toEqual([]);
		expect(player().issue).toBeNull();
		expect(player().launching).toBe(false);
	});

	it("nothing carries over into the next session", async () => {
		sim.bootMs = null;
		const press = player().togglePlay();
		await advance(2_000);
		player().resetAll();
		useAuth.setState({ status: "signed-in" }); // e.g. the other account
		await advance(2_000);
		await press;
		expect(player().launching).toBe(false);
		expect(player().issue).toBeNull();

		// The new session's Play works normally. Spotify was started 4 s ago, so it waits for it.
		sim.bootMs = 6_000;
		const next = player().togglePlay();
		await settle();
		expect(player().launching).toBe(true);
		await advance(2_000);
		await next;
		expect(launches()).toBe(1);
		expect(transfers()).toEqual([["pc", false]]);
		expect(player().launching).toBe(false);
		expect(player().issue).toBeNull();
	});

	it("the devices-dialog button is cancelled the same way", async () => {
		sim.bootMs = null;
		const start = player().startSpotify();
		await advance(3_000);
		player().resetAll();
		await advance(1_000);
		await expect(start).resolves.toBe(false);
		expect(player().issue).toBeNull();
		expect(player().launching).toBe(false);
	});

	// BUG: the new session's press joins the old session's attempt (autostart.ts shares the
	// first caller's isCancelled) and gets "cancelled" back, so Play silently does nothing.
	it("Play straight after a session change isn't swallowed by the old session's wait", async () => {
		sim.bootMs = 3_500;
		const first = player().togglePlay();
		await advance(400);
		player().resetAll();
		useAuth.setState({ status: "signed-in" });
		const second = player().togglePlay();
		await advance(5_000);
		await Promise.all([first, second]);
		expect(transfers()).toEqual([["pc", false]]);
		expect(playCalls().at(-1)).toEqual({ deviceId: "pc" });
	});

	// BUG (older than autostart, same branch): there is no generation check between the first
	// device lookup and the transfer, and refreshDevices stores its result unconditionally.
	it("signing out while the first device lookup is in flight leaks nothing into the next session", async () => {
		sim.others = [PHONE];
		const lookup = deferred<Device[]>();
		vi.mocked(api.getDevices).mockImplementationOnce(() => lookup.promise);
		const press = player().togglePlay();
		await settle();
		player().resetAll();
		useAuth.setState({ status: "signed-out", tokens: null });
		lookup.resolve([PHONE]);
		await settle();
		await press;
		expect(transfers()).toEqual([]);
		expect(player().devices).toEqual([]);
		expect(player().issue).toBeNull();
	});
});

describe("which device", () => {
	it("a phone is online but no computer: still starts Spotify and uses the computer", async () => {
		sim.others = [PHONE];
		const press = player().togglePlay();
		await advance(3_000);
		await press;
		expect(launches()).toBe(1);
		expect(transfers()).toEqual([["pc", false]]);
		expect(playCalls().at(-1)).toEqual({ deviceId: "pc" });
	});

	it.each([
		["launch fails", { ok: false, reason: "failed" } as LaunchResult, null, 0],
		["not installed", { ok: false, reason: "not_installed" } as LaunchResult, null, 0],
		["it never comes online", { ok: true, via: "test" } as LaunchResult, null, AUTOSTART.timeoutMs],
	])("a phone is online and %s: falls back to the phone", async (_label, launchResult, bootMs, waitMs) => {
		sim.others = [PHONE, SPEAKER];
		sim.launchResult = launchResult;
		sim.bootMs = bootMs;
		const press = player().togglePlay();
		await advance(waitMs);
		await press;
		expect(transfers()).toEqual([["phone", false]]);
		expect(playCalls().at(-1)).toEqual({ deviceId: "phone" });
		expect(player().issue).toBeNull();
		expect(player().launching).toBe(false);
	});

	it("a computer already online: no launch at all", async () => {
		sim.others = [PHONE, OTHER_PC];
		await player().togglePlay();
		expect(launches()).toBe(0);
		expect(player().launching).toBe(false);
		expect(transfers()).toEqual([["laptop", false]]);
		expect(deviceCalls).toHaveLength(1);
	});

	it("a restricted computer doesn't count: Spotify is started and the usable one is used", async () => {
		sim.others = [dev("locked", "Computer", { isRestricted: true })];
		const press = player().togglePlay();
		await advance(3_000);
		await press;
		expect(launches()).toBe(1);
		expect(transfers()).toEqual([["pc", false]]);
	});

	it("this PC's Spotify reports itself restricted at first: keeps waiting until it's usable", async () => {
		sim.pcRestricted = true;
		sim.bootMs = 500;
		const press = player().togglePlay();
		await advance(2_000);
		expect(transfers()).toEqual([]);
		sim.pcRestricted = false;
		await advance(1_000);
		await press;
		expect(transfers()).toEqual([["pc", false]]);
	});

	it("only a restricted computer, ever: spotify_offline after the timeout", async () => {
		sim.pcRestricted = true;
		const press = player().togglePlay();
		await advance(AUTOSTART.timeoutMs);
		await press;
		expect(transfers()).toEqual([]);
		expect(player().issue).toBe("spotify_offline");
	});

	it("the in-app web player, when it's the chosen device, is used without starting Spotify", async () => {
		const web = dev("web", "Computer", { name: "Statsify" });
		sim.others = [PHONE, web];
		usePlayer.setState({ webDeviceId: "web", webPlayerStatus: "ready" });
		await player().togglePlay();
		expect(launches()).toBe(0);
		expect(transfers()).toEqual([["web", false]]);
	});

	it("a remembered web player that isn't online any more doesn't block the launch", async () => {
		usePlayer.setState({ webDeviceId: "gone" });
		const press = player().togglePlay();
		await advance(3_000);
		await press;
		expect(launches()).toBe(1);
		expect(transfers()).toEqual([["pc", false]]);
	});

	// BUG (minor): pickDevice prefers a device flagged active, so a stale "active" phone hides
	// the computer that is already online and Spotify is started for nothing (then the wait
	// finds the computer that was there all along).
	it("a computer already online stops the launch even when a phone is flagged active", async () => {
		sim.others = [{ ...PHONE, isActive: true }, OTHER_PC];
		const press = player().togglePlay();
		await advance(1_000);
		await press;
		expect(launches()).toBe(0);
		expect(transfers()).toEqual([["laptop", false]]);
	});
});

describe("when autostart is off", () => {
	const gates: [string, () => void][] = [
		["the setting is off", () => useSettings.setState({ startSpotifyHidden: false })],
		["in demo mode", () => useAuth.setState({ status: "demo" })],
		["in the web build", () => (env.desktop = false)],
		["signed out", () => useAuth.setState({ status: "signed-out", tokens: null })],
		["while signing in", () => useAuth.setState({ status: "signing-in" })],
	];

	it.each(gates)("%s: never launches, says no_device", async (_label, gate) => {
		gate();
		await player().togglePlay();
		await advance(60_000);
		expect(launches()).toBe(0);
		expect(player().launching).toBe(false);
		expect(player().issue).toBe("no_device");
		expect(transfers()).toEqual([]);
		expect(deviceCalls).toHaveLength(1);
	});

	it.each(gates)("%s: falls back to the first usable device as before", async (_label, gate) => {
		gate();
		sim.others = [dev("locked", "Computer", { isRestricted: true }), SPEAKER, PHONE];
		await player().togglePlay();
		expect(launches()).toBe(0);
		expect(transfers()).toEqual([["speaker", false]]);
		expect(player().issue).toBeNull();
	});
});

describe("startSpotify (devices dialog)", () => {
	it("starts Spotify and makes it the active device without playing", async () => {
		const invalidate = vi.spyOn(queryClient, "invalidateQueries");
		const start = player().startSpotify();
		await settle();
		expect(player().launching).toBe(true);
		await advance(3_000);
		await expect(start).resolves.toBe(true);
		expect(transfers()).toEqual([["pc", false]]);
		expect(api.play).not.toHaveBeenCalled();
		expect(player().launching).toBe(false);
		expect(player().issue).toBeNull();
		expect(invalidate).toHaveBeenCalled();
	});

	it.each([
		["not installed", { ok: false, reason: "not_installed" } as LaunchResult, 2_500, "no_spotify"],
		["launch failed", { ok: false, reason: "failed" } as LaunchResult, 2_500, "no_device"],
		["never online", { ok: true, via: "test" } as LaunchResult, null, "spotify_offline"],
	] as const)("%s: returns false with the right issue", async (_label, launchResult, bootMs, issue) => {
		sim.launchResult = launchResult;
		sim.bootMs = bootMs;
		const start = player().startSpotify();
		await advance(AUTOSTART.timeoutMs);
		await expect(start).resolves.toBe(false);
		expect(player().issue).toBe(issue);
		expect(player().launching).toBe(false);
		expect(transfers()).toEqual([]);
	});

	it("the button and Play pressed together share one launch", async () => {
		const start = player().startSpotify();
		const press = player().togglePlay();
		await advance(3_000);
		await expect(start).resolves.toBe(true);
		await press;
		expect(launches()).toBe(1);
		expect(transfers().every(([id]) => id === "pc")).toBe(true);
		expect(playCalls().at(-1)).toEqual({ deviceId: "pc" });
	});

	// BUG (minor): transfer() swallows its error (handleError), so startSpotify reports success
	// and the dialog closes although nothing became active.
	it("returns false when the transfer to the new device fails", async () => {
		vi.mocked(api.transferPlayback).mockRejectedValueOnce(
			new SpotifyError("Premium required", 403, "premium_required"),
		);
		const start = player().startSpotify();
		await advance(3_000);
		await expect(start).resolves.toBe(false);
	});
});

describe("resume fallback after the launch", () => {
	const last = { uri: "spotify:track:abc", positionMs: 83_000, durationMs: 200_000, name: "Abc", at: T0 };

	it("the retried play still continues the last song in its playlist from where it stopped", async () => {
		useResume.getState().setLast({ ...last, contextUri: "spotify:playlist:pl" });
		const press = player().togglePlay();
		await advance(3_000);
		await press;
		const resume = { contextUri: "spotify:playlist:pl", offset: { uri: "spotify:track:abc" }, positionMs: 83_000 };
		expect(playCalls()).toEqual([
			{ deviceId: undefined, ...resume },
			{ deviceId: "pc", ...resume },
		]);
	});

	it("…or the song on its own when it had no playlist or album", async () => {
		useResume.getState().setLast({ ...last, contextUri: "spotify:artist:a" });
		const press = player().togglePlay();
		await advance(3_000);
		await press;
		expect(playCalls().at(-1)).toEqual({
			deviceId: "pc",
			uris: ["spotify:track:abc"],
			offset: { uri: "spotify:track:abc" },
			positionMs: 83_000,
		});
	});

	it("with resuming off, the retried play is a plain play", async () => {
		useSettings.setState({ resumeSongs: false });
		useResume.getState().setLast({ ...last, contextUri: "spotify:playlist:pl" });
		const press = player().togglePlay();
		await advance(3_000);
		await press;
		expect(playCalls().at(-1)).toEqual({ deviceId: "pc" });
	});

	it("falling back to a phone carries the resume request too", async () => {
		sim.others = [PHONE];
		sim.launchResult = { ok: false, reason: "failed" };
		useResume.getState().setLast({ ...last, contextUri: "spotify:album:al" });
		await player().togglePlay();
		expect(playCalls().at(-1)).toEqual({
			deviceId: "phone",
			contextUri: "spotify:album:al",
			offset: { uri: "spotify:track:abc" },
			positionMs: 83_000,
		});
	});
});

describe("playback state around the retry", () => {
	it("while waiting, the button shows the press; on failure it's rolled back", async () => {
		sim.bootMs = null;
		usePlayer.setState({ state: snapshot(false) });
		const press = player().togglePlay();
		await settle();
		expect(player().state?.isPlaying).toBe(true);
		await advance(AUTOSTART.timeoutMs);
		await press;
		expect(player().state?.isPlaying).toBe(false);
		expect(player().issue).toBe("spotify_offline");
	});

	// BUG (minor): the first-try success path bumps lastLocalChange after the command reaches
	// Spotify; the retry path doesn't, so a poll that started before the retried play was
	// applied (and answers with the old state) is shown and flips the button back to Play.
	it("a poll that started before the retried play reached Spotify doesn't undo it", async () => {
		usePlayer.setState({ state: snapshot(false) });
		vi.mocked(api.transferPlayback).mockImplementationOnce(async (id: string) => {
			await new Promise((r) => setTimeout(r, 300));
			sim.active = id;
		});
		const press = player().togglePlay();
		await advance(3_100); // the device is up; the transfer is in flight
		const stale = deferred<PlaybackState | null>();
		vi.mocked(api.getPlaybackState).mockImplementationOnce(() => stale.promise);
		const poll = player().refresh(); // the regular 5 s poll happens to start now
		await advance(200);
		await press;
		expect(playCalls().at(-1)).toEqual({ deviceId: "pc" });
		stale.resolve(snapshot(false));
		await poll;
		expect(player().state?.isPlaying).toBe(true);
	});

	// BUG / design: withDevice starts Spotify for any control, so pressing Pause on a stale
	// "playing" state (Spotify was quit < 5-30 s ago, e.g. from the tray) starts Spotify hidden
	// only to pause it.
	it("Pause with no device doesn't start Spotify", async () => {
		usePlayer.setState({ state: snapshot(true) });
		const press = player().togglePlay();
		await advance(3_000);
		await press;
		expect(launches()).toBe(0);
	});
});
