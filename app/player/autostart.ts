/**
 * Start Spotify hidden when there's nothing to play on (desktop app).
 *
 * Statsify is a remote: music plays in the Spotify app. When Play finds no active device and
 * no computer is online, this starts the Spotify app minimised to the tray (no window),
 * waits for it to come online as a Spotify Connect device and hands it back, so the player
 * can move playback there and carry on. Rapid presses share one attempt, and Spotify is
 * started at most once every 30 seconds (it can take a while to come online).
 */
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

export type AutostartOutcome = { device: Device } | { error: "not_installed" | "failed" | "timeout" | "cancelled" };

let inFlight: Promise<AutostartOutcome> | null = null;
let lastLaunchAt = 0;

/** Desktop app, signed in to a real account, and the setting is on. */
export function canAutostart(): boolean {
	return IS_DESKTOP && useAuth.getState().status === "signed-in" && useSettings.getState().startSpotifyHidden;
}

export function isComputer(d: Device | undefined | null): boolean {
	return Boolean(d?.id) && !d!.isRestricted && d!.type.toLowerCase() === "computer";
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function attempt(isCancelled: () => boolean): Promise<AutostartOutcome> {
	if (Date.now() - lastLaunchAt >= AUTOSTART.cooldownMs) {
		const launched = await launchSpotifyHidden();
		if (!launched.ok) return { error: launched.reason === "not_installed" ? "not_installed" : "failed" };
		lastLaunchAt = Date.now();
	}
	const deadline = Date.now() + AUTOSTART.timeoutMs;
	while (Date.now() < deadline) {
		await sleep(AUTOSTART.pollMs);
		if (isCancelled()) return { error: "cancelled" };
		const devices = await api.getDevices().catch(() => [] as Device[]);
		if (isCancelled()) return { error: "cancelled" };
		const device = devices.find((d) => isComputer(d));
		if (device) return { device };
	}
	return { error: "timeout" };
}

/**
 * Start Spotify hidden and wait for a computer to come online. Calls made while one attempt
 * is running share it. `isCancelled` stops the wait (e.g. after signing out).
 */
export function startSpotifyHidden(isCancelled: () => boolean = () => false): Promise<AutostartOutcome> {
	inFlight ??= attempt(isCancelled).finally(() => {
		inFlight = null;
	});
	return inFlight;
}

/** For tests: forget the last launch and any attempt in progress. */
export function resetAutostart(): void {
	inFlight = null;
	lastLaunchAt = 0;
}
