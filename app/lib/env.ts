/**
 * Runtime configuration. Nothing here is secret: Spotify's PKCE flow has no client secret,
 * and the Client ID is supplied by each user (in-app setup or a local, git-ignored .env).
 */

export const DESKTOP_SIGN_IN_PORT = 43821;
export const DESKTOP_REDIRECT_URI = `http://127.0.0.1:${DESKTOP_SIGN_IN_PORT}/callback`;

export const SPOTIFY_DASHBOARD_URL = "https://developer.spotify.com/dashboard";
export const SPOTIFY_DATA_REQUEST_URL = "https://www.spotify.com/account/privacy/";
export const SPOTIFY_DOWNLOAD_URL = "https://www.spotify.com/download/";
export const REPO_URL = "https://github.com/Kkkermit/Spotify-Stats";

export const IS_DESKTOP: boolean =
	typeof window !== "undefined" && ("__TAURI_INTERNALS__" in window || Boolean(import.meta.env.TAURI_ENV_PLATFORM));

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
