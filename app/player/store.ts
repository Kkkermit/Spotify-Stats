/**
 * Playback state and controls (Spotify Connect via the Web API).
 *
 * The app is a remote control for whichever Spotify device is active, normally the Spotify
 * desktop app on the same PC, so playing music costs this app almost no CPU or memory.
 * State is polled (by the app shell) and progress is interpolated locally between polls.
 */
import { create } from "zustand";
import { announce, toast } from "../lib/notify";
import { IS_DESKTOP, openExternal } from "../lib/platform";
import { SpotifyError } from "../spotify/client";
import * as api from "../spotify/endpoints";
import type { Device, PlaybackState, RepeatState, Track } from "../spotify/types";
import { queryClient } from "../spotify/queries";
import { canAutostart, isComputer, startSpotifyHidden, type AutostartOutcome } from "./autostart";

/**
 * no_device: nothing to play on. no_spotify: the desktop app looked for Spotify to start
 * and it isn't installed. spotify_offline: Spotify was started but never came online.
 */
export type PlayerIssue = "no_device" | "no_spotify" | "spotify_offline" | "premium" | "restricted" | "offline" | null;

interface PlayerStore {
	state: PlaybackState | null;
	devices: Device[];
	issue: PlayerIssue;
	loaded: boolean;
	webDeviceId: string | null;
	webPlayerStatus: "off" | "starting" | "ready" | "unsupported";
	webPlayerError: string | null;
	/** The Spotify app is being started in the background (desktop). */
	launching: boolean;
	refresh: () => Promise<void>;
	refreshDevices: () => Promise<Device[]>;
	togglePlay: () => Promise<void>;
	next: () => Promise<void>;
	previous: () => Promise<void>;
	seek: (ms: number) => Promise<void>;
	toggleShuffle: () => Promise<void>;
	cycleRepeat: () => Promise<void>;
	setVolume: (percent: number) => Promise<void>;
	/** Move playback to a device. Resolves false if Spotify refused. */
	transfer: (deviceId: string, play?: boolean, name?: string) => Promise<boolean>;
	playTracks: (tracks: Track[], startAt?: Track) => Promise<void>;
	playContext: (contextUri: string, options?: { offsetUri?: string; shuffle?: boolean }) => Promise<void>;
	/** Play songs by their spotify:track: links (from listening history). */
	playUris: (uris: string[], label?: string) => Promise<void>;
	addToQueue: (track: Track) => Promise<void>;
	openSpotifyApp: () => Promise<void>;
	/** Desktop: start Spotify hidden and make it the active device (without playing). */
	startSpotify: () => Promise<boolean>;
	clearIssue: () => void;
	resetAll: () => void;
}

const REPEAT_CYCLE: RepeatState[] = ["off", "context", "track"];

let refreshTimers: number[] = [];
/** Presses that wait for Spotify to start share that start; only the latest one carries on. */
let launchWaiter = 0;
/** Bumped by resetAll (session change): results from an older session are dropped. */
let generation = 0;
/** When the user last changed playback locally; polls started earlier are stale. */
let lastLocalChange = 0;
let pollSeq = 0;
let lastAppliedPoll = 0;
/**
 * A seek this app just made. Spotify can report the old position for a moment afterwards;
 * for a few seconds, a poll that disagrees keeps our position instead of jumping back.
 */
let pendingSeek: { ms: number; at: number; uri: string | null } | null = null;
const SEEK_SETTLE_MS = 3_000;

/** Set by resume.ts: what to play when Play is pressed with nothing (or a fresh start) loaded. */
let resumeFallback: ((state: PlaybackState | null) => Omit<api.PlayRequest, "deviceId"> | null) | null = null;
export function setResumeFallback(fn: typeof resumeFallback): void {
	resumeFallback = fn;
}

/** Spotify applies a command a moment after accepting it: look again shortly after, twice. */
function scheduleRefresh(get: () => PlayerStore) {
	refreshTimers.forEach((t) => window.clearTimeout(t));
	refreshTimers = [450, 1600].map((ms) => window.setTimeout(() => void get().refresh(), ms));
}

/** Refetch the cached device list or queue. Query keys are [session scope, kind, ...]. */
function invalidate(kind: "devices" | "queue"): void {
	void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === kind });
}

function pickDevice(devices: Device[], preferredId: string | null): Device | undefined {
	const usable = devices.filter((d) => d.id && !d.isRestricted);
	return (
		usable.find((d) => d.id === preferredId) ??
		usable.find((d) => d.isActive) ??
		usable.find((d) => d.type.toLowerCase() === "computer") ??
		usable[0]
	);
}

export const usePlayer = create<PlayerStore>()((set, get) => {
	/**
	 * Run a control call; if Spotify has no active device, pick one and retry once. With
	 * `autostart` (actions that mean "play something"), the desktop app may start Spotify hidden
	 * first; pausing, seeking, volume and the like never start it.
	 */
	async function withDevice(action: (deviceId?: string | null) => Promise<unknown>, { autostart = false } = {}): Promise<boolean> {
		const gen = generation;
		lastLocalChange = Date.now();
		try {
			await action(undefined);
			// Polls that started before Spotify applied this change would show the old state.
			lastLocalChange = Date.now();
			if (gen === generation) set({ issue: null });
			return true;
		} catch (err) {
			if (!(err instanceof SpotifyError && err.code === "no_active_device")) return handleError(err);
		}
		const device = await retryTarget(gen, autostart);
		if (device === null) return false;
		if (!device?.id) {
			set({ issue: "no_device" });
			return false;
		}
		try {
			await api.transferPlayback(device.id, false);
			await action(device.id);
			if (gen !== generation) return false;
			lastLocalChange = Date.now();
			set({ issue: null });
			return true;
		} catch (retryErr) {
			if (gen !== generation) return false;
			return handleError(retryErr);
		}
	}

	/**
	 * Where to retry a command Spotify found no active device for: undefined when there is
	 * nowhere to play, null to stop quietly (the session changed, a newer press took over, or a
	 * failed launch was already reported).
	 */
	async function retryTarget(gen: number, autostart: boolean): Promise<Device | undefined | null> {
		const devices = await get().refreshDevices().catch((): Device[] => []);
		if (gen !== generation) return null;
		const device = pickDevice(devices, get().webDeviceId);
		// Music belongs on this PC: use it if it's online after all, else start Spotify hidden. A
		// phone or speaker that happens to be online (even one flagged active) is only the fallback.
		if (!autostart || isComputer(device) || device?.id === get().webDeviceId || !canAutostart()) return device;
		const computer = devices.find(isComputer);
		if (computer) return computer;
		const waiter = ++launchWaiter;
		const started = await launchInBackground(gen);
		if (gen !== generation || waiter !== launchWaiter) return null;
		if ("device" in started) return started.device;
		if (device?.id) return device;
		reportLaunchFailure(started);
		return null;
	}

	function reportLaunchFailure(started: Exclude<AutostartOutcome, { device: unknown }>) {
		if (started.error === "cancelled") return;
		set({ issue: started.error === "not_installed" ? "no_spotify" : started.error === "timeout" ? "spotify_offline" : "no_device" });
		if (started.error === "failed") toast("Couldn't start Spotify", { description: started.message, tone: "error" });
	}

	/** Start Spotify hidden and wait for it (shared by Play and the devices dialog). */
	async function launchInBackground(gen: number) {
		set({ launching: true });
		announce("Starting Spotify in the background");
		try {
			return await startSpotifyHidden(() => gen !== generation);
		} finally {
			if (gen === generation) set({ launching: false });
			invalidate("devices");
		}
	}

	function handleError(err: unknown): false {
		// The local change didn't happen, so no poll is too old to show any more.
		lastLocalChange = 0;
		if (err instanceof SpotifyError) {
			if (err.code === "premium_required") set({ issue: "premium" });
			else if (err.code === "no_active_device") set({ issue: "no_device" });
			else if (err.code === "restricted") toast("That control isn't available on this device right now.", { tone: "error" });
			else if (err.code === "network") set({ issue: "offline" });
			else toast("Spotify couldn't do that", { description: err.message, tone: "error" });
		} else {
			toast("Something went wrong", { description: err instanceof Error ? err.message : undefined, tone: "error" });
		}
		void get().refresh();
		return false;
	}

	function patch(update: Partial<PlaybackState>) {
		lastLocalChange = Date.now();
		const s = get().state;
		if (s) set({ state: { ...s, ...update } });
	}

	return {
		state: null,
		devices: [],
		issue: null,
		loaded: false,
		webDeviceId: null,
		webPlayerStatus: "off",
		webPlayerError: null,
		launching: false,

		refresh: async () => {
			const gen = generation;
			const seq = ++pollSeq;
			const startedAt = Date.now();
			try {
				const state = await api.getPlaybackState();
				// Spotify measured the position partway through the request, not when the answer
				// arrived: date it to the middle of the round trip so progress isn't shown late.
				if (state) {
					const finishedAt = Date.now();
					state.fetchedAt = finishedAt - Math.min(400, Math.max(0, (finishedAt - startedAt) / 2));
				}
				// Drop results from a previous session, older than one already shown, or taken
				// before the user's latest local change reached Spotify.
				if (gen !== generation || seq < lastAppliedPoll || startedAt < lastLocalChange) return;
				if (state && pendingSeek && state.fetchedAt - pendingSeek.at < SEEK_SETTLE_MS && (state.item?.uri ?? null) === pendingSeek.uri) {
					const expected = pendingSeek.ms + (state.isPlaying ? state.fetchedAt - pendingSeek.at : 0);
					if (Math.abs(state.progressMs - expected) > 2_500) state.progressMs = Math.max(0, Math.round(expected));
					else pendingSeek = null;
				}
				lastAppliedPoll = seq;
				set({ state, loaded: true, issue: get().issue === "offline" ? null : get().issue });
			} catch (err) {
				if (gen !== generation) return;
				set({ loaded: true });
				if (err instanceof SpotifyError && err.code === "network") set({ issue: "offline" });
			}
		},

		refreshDevices: async () => {
			const gen = generation;
			const devices = await api.getDevices();
			if (gen === generation) set({ devices });
			return devices;
		},

		togglePlay: async () => {
			const s = get().state;
			const playing = Boolean(s?.isPlaying);
			const now = Date.now();
			const resume = playing ? null : (resumeFallback?.(s) ?? null);
			if (s) {
				const progress = resume?.positionMs ?? (playing ? s.progressMs + (now - s.fetchedAt) : s.progressMs);
				patch({ isPlaying: !playing, progressMs: progress, fetchedAt: now });
			}
			// Pausing never starts Spotify; playing may (desktop, nothing to play on).
			const ok = await withDevice((deviceId) => (playing ? api.pause(deviceId) : api.play({ deviceId, ...resume })), { autostart: !playing });
			if (!ok && s) patch({ isPlaying: playing });
			scheduleRefresh(get);
		},

		next: async () => {
			await withDevice((deviceId) => api.next(deviceId), { autostart: true });
			scheduleRefresh(get);
		},

		previous: async () => {
			await withDevice((deviceId) => api.previous(deviceId), { autostart: true });
			scheduleRefresh(get);
		},

		seek: async (ms) => {
			const mine = { ms, at: Date.now(), uri: get().state?.item?.uri ?? null };
			pendingSeek = mine;
			patch({ progressMs: ms, fetchedAt: mine.at });
			const ok = await withDevice(() => api.seek(ms));
			// Refused: the position Spotify reports is the real one, so stop overriding it.
			if (!ok && pendingSeek === mine) pendingSeek = null;
			scheduleRefresh(get);
		},

		toggleShuffle: async () => {
			const next = !get().state?.shuffle;
			patch({ shuffle: next });
			const ok = await withDevice(() => api.setShuffle(next));
			if (ok) announce(next ? "Shuffle on" : "Shuffle off");
			scheduleRefresh(get);
		},

		cycleRepeat: async () => {
			const current = get().state?.repeat ?? "off";
			const next = REPEAT_CYCLE[(REPEAT_CYCLE.indexOf(current) + 1) % REPEAT_CYCLE.length];
			patch({ repeat: next });
			const ok = await withDevice(() => api.setRepeat(next));
			if (ok) announce(next === "off" ? "Repeat off" : next === "track" ? "Repeat one" : "Repeat all");
			scheduleRefresh(get);
		},

		setVolume: async (percent) => {
			const s = get().state;
			if (s?.device) patch({ device: { ...s.device, volumePercent: percent } });
			await withDevice(() => api.setVolume(percent));
		},

		transfer: async (deviceId, playNow = true, name) => {
			let ok = true;
			try {
				await api.transferPlayback(deviceId, playNow);
				set({ issue: null });
				const label = name ?? get().devices.find((d) => d.id === deviceId)?.name;
				if (label) toast(playNow ? `Playing on ${label}` : `Ready to play on ${label}`, { tone: "success" });
			} catch (err) {
				ok = handleError(err);
			}
			scheduleRefresh(get);
			invalidate("devices");
			return ok;
		},

		playTracks: async (tracks, startAt) => {
			const playable = tracks.filter((t) => t.uri && !t.isLocal);
			if (!playable.length) return;
			// The API accepts up to 100 URIs per request; centre the window on the chosen track.
			const startIndex = startAt ? Math.max(0, playable.findIndex((t) => t.id === startAt.id)) : 0;
			const windowStart = Math.max(0, Math.min(startIndex - 10, playable.length - 100));
			const uris = playable.slice(windowStart, windowStart + 100).map((t) => t.uri);
			const target = startAt?.uri ?? uris[0];
			const ok = await withDevice((deviceId) => api.play({ deviceId, uris, offset: { uri: target } }), { autostart: true });
			if (ok) {
				const t = startAt ?? playable[0];
				announce(`Playing ${t.name} by ${t.artists[0]?.name ?? "unknown artist"}`);
			}
			scheduleRefresh(get);
		},

		playContext: async (contextUri, { offsetUri, shuffle } = {}) => {
			if (shuffle !== undefined) {
				// Part of "play this", so it may start Spotify; the play below then finds it ready.
				await withDevice(() => api.setShuffle(shuffle), { autostart: true });
			}
			const ok = await withDevice((deviceId) => api.play({ deviceId, contextUri, offset: offsetUri ? { uri: offsetUri } : undefined }), { autostart: true });
			if (ok) announce(shuffle ? "Shuffle playing" : "Playing");
			scheduleRefresh(get);
		},

		playUris: async (uris, label) => {
			const valid = uris.filter((u) => /^spotify:track:[A-Za-z0-9]+$/.test(u)).slice(0, 100);
			if (!valid.length) return;
			const ok = await withDevice((deviceId) => api.play({ deviceId, uris: valid }), { autostart: true });
			if (ok && label) announce(`Playing ${label}`);
			scheduleRefresh(get);
		},

		addToQueue: async (track) => {
			const ok = await withDevice(() => api.addToQueue(track.uri));
			if (ok) toast(`Added “${track.name}” to the queue`, { tone: "success" });
			invalidate("queue");
		},

		openSpotifyApp: async () => {
			const gen = generation;
			await openExternal("spotify:");
			// Spotify takes a few seconds to register as a Connect device; poll and auto-select it.
			for (let i = 0; i < 8; i++) {
				await new Promise((r) => setTimeout(r, 1500));
				if (gen !== generation) return;
				const devices = await get().refreshDevices().catch(() => []);
				if (gen !== generation) return;
				const device = pickDevice(devices, null);
				if (device?.id) {
					await get().transfer(device.id, false);
					return;
				}
			}
			if (!IS_DESKTOP) toast("Open Spotify on any device, then try again.");
		},

		startSpotify: async () => {
			const gen = generation;
			const online = (await get().refreshDevices().catch((): Device[] => [])).find(isComputer);
			if (gen !== generation) return false;
			if (online) return get().transfer(online.id, false, online.name);
			const started = await launchInBackground(gen);
			if (gen !== generation) return false;
			if (!("device" in started)) {
				reportLaunchFailure(started);
				return false;
			}
			return get().transfer(started.device.id, false, started.device.name);
		},

		clearIssue: () => set({ issue: null }),
		resetAll: () => {
			generation++;
			lastLocalChange = 0;
			pendingSeek = null;
			refreshTimers.forEach((t) => window.clearTimeout(t));
			refreshTimers = [];
			set({ state: null, devices: [], issue: null, loaded: false, webDeviceId: null, webPlayerStatus: "off", webPlayerError: null, launching: false });
		},
	};
});

/** Current progress, interpolated from the last snapshot. */
export function liveProgress(state: PlaybackState | null, now = Date.now()): number {
	if (!state) return 0;
	const elapsed = state.isPlaying ? Math.max(0, now - state.fetchedAt) : 0;
	return Math.min(state.progressMs + elapsed, state.item?.durationMs ?? Number.POSITIVE_INFINITY);
}
