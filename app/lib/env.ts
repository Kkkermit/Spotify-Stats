/**
 * Runtime configuration. Nothing here is secret: Spotify's PKCE flow has no client secret,
 * and the Client ID is supplied by each user (in-app setup or a local, git-ignored .env).
 */

export const DESKTOP_SIGN_IN_PORT = 43821;
export const DESKTOP_REDIRECT_URI = `http://127.0.0.1:${DESKTOP_SIGN_IN_PORT}/callback`;

export const SPOTIFY_DASHBOARD_URL = "https://developer.spotify.com/dashboard";
export const SPOTIFY_DATA_REQUEST_URL = "https://www.spotify.com/account/privacy/";
export const SPOTIFY_DOWNLOAD_URL = "https://www.spotify.com/download/";
export const REPO_URL = "https://github.com/Kkkermit/Statsify";

export const IS_DESKTOP: boolean =
	typeof window !== "undefined" && ("__TAURI_INTERNALS__" in window || Boolean(import.meta.env.TAURI_ENV_PLATFORM));

export type DesktopOs = "windows" | "macos" | "linux";

/**
 * The system a desktop build runs on, from the platform the Tauri CLI built it for
 * (`TAURI_ENV_PLATFORM`: "windows", "darwin", "linux"). Only the end-to-end tests' fake desktop
 * runs without one: there a Mac's user agent means macOS, and anything else Windows, as before.
 */
export function desktopOs(platform: string | undefined, userAgent: string): DesktopOs {
	if (platform === "darwin") return "macos";
	if (platform === "windows") return "windows";
	if (platform) return "linux";
	// "Macintosh", not "Mac OS X": iPhones and iPads say "like Mac OS X" too.
	return /Macintosh/.test(userAgent) ? "macos" : "windows";
}

/**
 * The macOS desktop app, which keeps the system's own window frame (traffic lights, rounded
 * corners, native full screen) where Windows and Linux draw their own. Decided once at start-up,
 * like IS_DESKTOP.
 */
export const IS_MAC: boolean =
	IS_DESKTOP && desktopOs(import.meta.env.TAURI_ENV_PLATFORM, typeof navigator === "undefined" ? "" : navigator.userAgent) === "macos";

export function envClientId(): string | undefined {
	const id = import.meta.env.VITE_SPOTIFY_CLIENT_ID;
	return id && isValidClientId(id) ? id.trim() : undefined;
}

export function isValidClientId(id: string): boolean {
	return /^[a-f0-9]{32}$/i.test(id.trim());
}

/**
 * A Client ID shortened to its first and last four characters ("1a2b…9f0e"): enough to tell
 * which one is in use, or that a paste went wrong, without filling the screen.
 */
export function maskClientId(id: string): string {
	const trimmed = id.trim();
	return trimmed.length > 12 ? `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}` : trimmed;
}

/** Redirect URI for the browser build. Overridable for hosted deployments. */
export function webRedirectUri(): string {
	const override = import.meta.env.VITE_SPOTIFY_REDIRECT_URI;
	if (override) return override;
	return `${window.location.origin}/callback`;
}

/** Spotify rejects `localhost` redirect URIs; the loopback IP literal works. */
export function isLocalhostOrigin(): boolean {
	// The desktop app's own origin is tauri://localhost; it signs in via the loopback IP instead.
	return !IS_DESKTOP && typeof window !== "undefined" && window.location.hostname === "localhost";
}
