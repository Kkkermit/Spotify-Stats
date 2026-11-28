/**
 * Optional in-app playback via Spotify's Web Playback SDK (Premium only).
 * Loaded on demand so it costs nothing unless the user asks for it. The SDK needs Widevine
 * DRM: Chrome/Edge/Firefox have it, but desktop WebViews (WebView2/WebKitGTK) usually don't,
 * so the desktop app normally controls the Spotify app instead.
 */
import { getAccessToken } from "../spotify/auth";
import { transferPlayback } from "../spotify/endpoints";
import { usePlayer } from "./store";

const SDK_URL = "https://sdk.scdn.co/spotify-player.js";
let sdkPromise: Promise<void> | null = null;
let instance: Spotify.Player | null = null;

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
	const store = usePlayer.getState();
	if (store.webPlayerStatus === "ready" && store.webDeviceId) {
		await store.transfer(store.webDeviceId, true);
		return;
	}
	stopWebPlayer();
	usePlayer.setState({ webPlayerStatus: "starting", webPlayerError: null });
	try {
		await loadSdk();
		const deviceId = await new Promise<string>((resolve, reject) => {
			const player = new window.Spotify.Player({
				name: "Spotify Stats",
				// After sign-out there is no token; the SDK just stays unauthenticated.
				getOAuthToken: (cb) => void getAccessToken().then(cb, () => undefined),
				volume: 0.7,
			});
			const fail = (message: string) => () => reject(new Error(message));
			player.addListener("ready", ({ device_id }) => resolve(device_id));
			player.addListener("initialization_error", fail("This window can't play protected audio (no DRM support). Use the Spotify app as the output instead."));
			player.addListener("authentication_error", fail("Spotify rejected the session. Sign out and in again."));
			player.addListener("account_error", fail("In-app playback needs Spotify Premium."));
			player.addListener("not_ready", () => usePlayer.setState({ webPlayerStatus: "off", webDeviceId: null }));
			player.addListener("player_state_changed", () => void usePlayer.getState().refresh());
			void player.connect().then((ok) => {
				if (!ok) reject(new Error("Couldn't connect Spotify's web player."));
			});
			instance = player;
		});
		usePlayer.setState({ webDeviceId: deviceId, webPlayerStatus: "ready" });
		await transferPlayback(deviceId, false);
		await usePlayer.getState().refresh();
	} catch (err) {
		instance?.disconnect();
		instance = null;
		usePlayer.setState({ webPlayerStatus: "unsupported", webPlayerError: (err as Error).message });
		throw err;
	}
}

export function stopWebPlayer(): void {
	instance?.disconnect();
	instance = null;
	usePlayer.setState({ webPlayerStatus: "off", webDeviceId: null });
}
