/**
 * Runtime configuration. Nothing here is secret: Spotify's PKCE flow has no client secret,
 * and the Client ID is supplied by each user (in-app setup or a local, git-ignored .env).
 */

export const DESKTOP_OAUTH_PORT = 43821;
export const DESKTOP_REDIRECT_URI = `http://127.0.0.1:${DESKTOP_OAUTH_PORT}/callback`;
export const WEB_DEV_REDIRECT_URI = "http://127.0.0.1:5173/callback";

export const SPOTIFY_DASHBOARD_URL = "https://developer.spotify.com/dashboard";
export const SPOTIFY_DATA_REQUEST_URL = "https://www.spotify.com/account/privacy/";
export const SPOTIFY_DOWNLOAD_URL = "https://www.spotify.com/download/";
export const REPO_URL = "https://github.com/kkkermit/spotify-stats";

export const IS_DESKTOP: boolean =
	typeof window !== "undefined" && ("__TAURI_INTERNALS__" in window || Boolean(import.meta.env.TAURI_ENV_PLATFORM));

export function envClientId(): string | undefined {
	const id = import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined;
	return id && isValidClientId(id) ? id.trim() : undefined;
}

export function isValidClientId(id: string): boolean {
	return /^[a-f0-9]{32}$/i.test(id.trim());
}

/** Redirect URI for the browser build. Overridable for hosted deployments. */
export function webRedirectUri(): string {
	const override = import.meta.env.VITE_SPOTIFY_REDIRECT_URI as string | undefined;
	if (override) return override;
	return `${window.location.origin}/callback`;
}

/** Spotify rejects `localhost` redirect URIs; the loopback IP literal works. */
export function isLocalhostOrigin(): boolean {
	// The desktop app's own origin is tauri://localhost; it signs in via the loopback IP instead.
	return !IS_DESKTOP && typeof window !== "undefined" && window.location.hostname === "localhost";
}
