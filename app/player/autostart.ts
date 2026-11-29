/**
 * Start Spotify hidden when there's nothing to play on (desktop app).
 *
 * Statsify is a remote: music plays in the Spotify app. When Play finds no active device and
 * no computer is online, this starts the Spotify app minimised to the tray (no window),
 * waits for it to come online as a Spotify Connect device and hands it back, so the player
 * can move playback there and carry on. Rapid presses share one attempt, and Spotify is
 * started at most once every 30 seconds (it can take a while to come online).
 */
import { devlog } from "../lib/devlog";
import { IS_DESKTOP, launchSpotifyHidden } from "../lib/platform";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import * as api from "../spotify/endpoints";
import type { Device } from "../spotify/types";

export const AUTOSTART = {
	/** How often to look for the new device. */
	pollMs: 1_000,
	/** Give up waiting after this long (a cold start on a slow PC can take ~10 s). */
	timeoutMs: 25_000,
	/** Don't start Spotify again within this time; just keep waiting for it. */
	cooldownMs: 30_000,
} as const;

/** A device playback can be moved to: it has an id and isn't restricted. */
type UsableDevice = Device & { id: string };

export type AutostartOutcome = { device: UsableDevice } | { error: "not_installed" | "failed" | "timeout" | "cancelled"; message?: string };

let inFlight: { promise: Promise<AutostartOutcome>; isCancelled: () => boolean } | null = null;
let lastLaunchAt = 0;

/** Desktop app, signed in to a real account, and the setting is on. */
export function canAutostart(): boolean {
	return IS_DESKTOP && useAuth.getState().status === "signed-in" && useSettings.getState().startSpotifyHidden;
}

export function isComputer(d: Device | undefined | null): d is UsableDevice {
	return Boolean(d && d.id && !d.isRestricted && d.type.toLowerCase() === "computer");
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** `promise`, or `fallback` if it hasn't settled after `ms`. The timer is cleared either way. */
function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<T>((resolve) => {
		timer = setTimeout(() => resolve(fallback), ms);
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

async function attempt(isCancelled: () => boolean): Promise<AutostartOutcome> {
	if (Date.now() - lastLaunchAt >= AUTOSTART.cooldownMs) {
		const launched = await launchSpotifyHidden();
		devlog.info("autostart", launched.ok ? `Spotify start requested (${launched.via})` : `Couldn't start Spotify: ${launched.reason}`, launched);
		if (!launched.ok) return launched.reason === "not_installed" ? { error: "not_installed" } : { error: "failed", message: launched.message };
		lastLaunchAt = Date.now();
	}
	const deadline = Date.now() + AUTOSTART.timeoutMs;
	while (Date.now() < deadline) {
		await sleep(AUTOSTART.pollMs);
		if (isCancelled()) return { error: "cancelled" };
		// A request that hangs (or sits out a long rate limit) mustn't hold the wait past its
		// deadline; each poll gets at least one poll interval.
		const devices = await within(
			api.getDevices().catch((): Device[] => []),
			Math.max(AUTOSTART.pollMs, deadline - Date.now()),
			[],
		);
		if (isCancelled()) return { error: "cancelled" };
		const device = devices.find(isComputer);
		if (device) {
			devlog.info("autostart", `Spotify is online: ${device.name}`);
			// It's running: if it goes away later, the next Play may start it again at once.
			lastLaunchAt = 0;
			return { device };
		}
	}
	devlog.warn("autostart", "Spotify didn't come online in time");
	return { error: "timeout" };
}

/**
 * Start Spotify hidden and wait for a computer to come online. Calls made while one attempt
 * is running share it. `isCancelled` stops the wait (e.g. after signing out).
 */
export function startSpotifyHidden(isCancelled: () => boolean = () => false): Promise<AutostartOutcome> {
	// An attempt left over from a session that has ended is finishing as "cancelled": don't join it.
	if (!inFlight || inFlight.isCancelled()) {
		const entry = {
			isCancelled,
			promise: attempt(isCancelled).finally(() => {
				if (inFlight === entry) inFlight = null;
			}),
		};
		inFlight = entry;
	}
	return inFlight.promise;
}

/** For tests: forget the last launch and any attempt in progress. */
export function resetAutostart(): void {
	inFlight = null;
	lastLaunchAt = 0;
}
