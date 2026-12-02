/**
 * Optional in-app playback via Spotify's Web Playback SDK (Premium only).
 * Loaded on demand so it costs nothing unless the user asks for it. The SDK needs Widevine
 * DRM: Chrome/Edge/Firefox have it, but desktop WebViews (WebView2/WebKitGTK) usually don't,
 * so the desktop app normally controls the Spotify app instead.
 */
import { getAccessToken, WEB_PLAYER_SCOPES } from "../spotify/auth";
import { ensureScopes } from "../spotify/consent";
import { transferPlayback } from "../spotify/endpoints";
import { usePlayer } from "./store";

const SDK_URL = "https://sdk.scdn.co/spotify-player.js";
let sdkPromise: Promise<void> | null = null;
let instance: Spotify.Player | null = null;

interface StartAttempt {
	/** Ends the wait for the SDK's "ready" event. */
	abandon?: () => void;
}
let starting: StartAttempt | null = null;

function loadSdk(): Promise<void> {
	sdkPromise ??= new Promise<void>((resolve, reject) => {
		if (window.Spotify) return resolve();
		window.onSpotifyWebPlaybackSDKReady = () => resolve();
		const script = document.createElement("script");
		script.src = SDK_URL;
		script.async = true;
		script.onerror = () => {
			sdkPromise = null;
			reject(new Error("Couldn't load Spotify's web player. Check your connection."));
		};
		document.head.appendChild(script);
	});
	return sdkPromise;
}

export async function startWebPlayer(): Promise<void> {
	// A sign-in from before Statsify asked for these gets "Sign in again", not the SDK's
	// "authentication_error", which would only say the session was rejected.
	if (!ensureScopes(WEB_PLAYER_SCOPES, "browser")) return;
	const store = usePlayer.getState();
	if (store.webPlayerStatus === "ready" && store.webDeviceId) {
		await store.transfer(store.webDeviceId, true);
		return;
	}
	stopWebPlayer();
	const attempt: StartAttempt = {};
	starting = attempt;
	// A stop (sign-out) or a second start takes over; this one then leaves the player state alone.
	const superseded = () => starting !== attempt;
	usePlayer.setState({ webPlayerStatus: "starting", webPlayerError: null });
	try {
		await loadSdk();
		if (superseded()) return;
		const deviceId = await new Promise<string>((resolve, reject) => {
			attempt.abandon = () => reject(new Error("The web player was stopped."));
			const player = new window.Spotify.Player({
				name: "Statsify",
				// After sign-out there is no token; the SDK just stays unauthenticated.
				getOAuthToken: (cb) => void getAccessToken().then(cb, () => undefined),
				volume: 0.7,
			});
			const fail = (message: string) => () => reject(new Error(message));
			player.addListener("ready", ({ device_id }) => resolve(device_id));
			player.addListener("initialization_error", fail("This window can't play protected audio (no DRM support). Use the Spotify app as the output instead."));
			player.addListener("authentication_error", fail("Spotify rejected the session. Sign out and in again."));
			player.addListener("account_error", fail("In-app playback needs Spotify Premium."));
			player.addListener("not_ready", () => {
				if (instance === player) usePlayer.setState({ webPlayerStatus: "off", webDeviceId: null });
			});
			player.addListener("player_state_changed", () => void usePlayer.getState().refresh());
			void player.connect().then((ok) => {
				if (!ok) reject(new Error("Couldn't connect Spotify's web player."));
			});
			instance = player;
		});
		if (superseded()) return;
		usePlayer.setState({ webDeviceId: deviceId, webPlayerStatus: "ready" });
		await transferPlayback(deviceId, false);
		if (superseded()) return;
		await usePlayer.getState().refresh();
	} catch (err) {
		if (superseded()) return;
		instance?.disconnect();
		instance = null;
		usePlayer.setState({ webPlayerStatus: "unsupported", webPlayerError: err instanceof Error ? err.message : String(err) });
		throw err;
	} finally {
		if (starting === attempt) starting = null;
	}
}

export function stopWebPlayer(): void {
	const pending = starting;
	starting = null;
	pending?.abandon?.();
	instance?.disconnect();
	instance = null;
	usePlayer.setState({ webPlayerStatus: "off", webDeviceId: null });
}
