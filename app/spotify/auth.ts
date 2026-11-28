/**
 * Spotify sign-in (Authorization Code + PKCE) and token lifecycle.
 *
 * - Browser build: redirect to Spotify, come back to /callback.
 * - Desktop build: open the consent page in the user's normal browser and receive the
 *   redirect on a 127.0.0.1 loopback listener owned by the Rust shell.
 * Tokens live only on this machine (localStorage of the app's WebView profile).
 */
import { create } from "zustand";
import { DESKTOP_OAUTH_PORT, envClientId, IS_DESKTOP, webRedirectUri } from "../lib/env";
import { desktopOAuthListen, openExternal } from "../lib/platform";
import { readJSON, removeKey, writeJSON } from "../lib/storage";
import { useSettings } from "../settings/store";
import { codeChallenge, randomString } from "./pkce";

export const SCOPES = [
	"user-read-private",
	"user-read-email",
	"user-top-read",
	"user-read-recently-played",
	"user-library-read",
	"playlist-read-private",
	"playlist-read-collaborative",
	"user-follow-read",
	"user-read-playback-state",
	"user-modify-playback-state",
	"user-read-currently-playing",
	"user-read-playback-position",
	"streaming",
];

const AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const TOKENS_KEY = "ss.auth";
const PENDING_KEY = "ss.auth.pending";
const DEMO_KEY = "ss.demo";

export interface Tokens {
	accessToken: string;
	refreshToken: string;
	expiresAt: number;
	scope: string;
}

interface PendingLogin {
	verifier: string;
	state: string;
	redirectUri: string;
	createdAt: number;
}

export type AuthStatus = "signed-out" | "signing-in" | "signed-in" | "demo";

interface AuthStore {
	status: AuthStatus;
	tokens: Tokens | null;
	error: string | null;
	/** Desktop: the consent URL, shown for copying if the browser couldn't be opened. */
	manualUrl: string | null;
	setError: (error: string | null) => void;
}

function initialState(): Pick<AuthStore, "status" | "tokens"> {
	if (readJSON<boolean>(DEMO_KEY, false)) return { status: "demo", tokens: null };
	const tokens = readJSON<Tokens | null>(TOKENS_KEY, null);
	if (tokens?.accessToken && tokens.refreshToken) return { status: "signed-in", tokens };
	return { status: "signed-out", tokens: null };
}

export const useAuth = create<AuthStore>()((set) => ({
	...initialState(),
	error: null,
	manualUrl: null,
	setError: (error) => set({ error }),
}));

export function clientId(): string | null {
	const fromSettings = useSettings.getState().clientId.trim();
	return fromSettings || envClientId() || null;
}

export function isDemo(): boolean {
	return useAuth.getState().status === "demo";
}

function saveTokens(tokens: Tokens) {
	writeJSON(TOKENS_KEY, tokens);
	useAuth.setState({ tokens, status: "signed-in", error: null });
}

export class AuthError extends Error {
	constructor(
		message: string,
		public readonly code: "no_client_id" | "denied" | "state_mismatch" | "exchange_failed" | "expired" | "cancelled",
	) {
		super(message);
		this.name = "AuthError";
	}
}

async function buildAuthorizeUrl(redirectUri: string): Promise<string> {
	const id = clientId();
	if (!id) throw new AuthError("Add your Spotify Client ID first.", "no_client_id");
	const verifier = randomString(64);
	const state = randomString(24);
	const pending: PendingLogin = { verifier, state, redirectUri, createdAt: Date.now() };
	writeJSON(PENDING_KEY, pending);
	const params = new URLSearchParams({
		client_id: id,
		response_type: "code",
		redirect_uri: redirectUri,
		code_challenge_method: "S256",
		code_challenge: await codeChallenge(verifier),
		state,
		scope: SCOPES.join(" "),
	});
	return `${AUTHORIZE_URL}?${params.toString()}`;
}

let desktopCancel: (() => void) | null = null;

/** Start sign-in. Resolves once signed in (desktop) or when the page navigates away (web). */
export async function beginLogin(): Promise<void> {
	useAuth.setState({ error: null });
	if (!IS_DESKTOP) {
		const url = await buildAuthorizeUrl(webRedirectUri());
		window.location.assign(url);
		return;
	}
	useAuth.setState({ status: "signing-in", manualUrl: null });
	try {
		const listener = await desktopOAuthListen(DESKTOP_OAUTH_PORT);
		desktopCancel = listener.cancel;
		const url = await buildAuthorizeUrl(`http://127.0.0.1:${listener.port}/callback`).catch((err) => {
			listener.cancel();
			throw err;
		});
		// If no browser could be opened, keep listening and let the user copy the link instead.
		await openExternal(url).catch(() => useAuth.setState({ manualUrl: url }));
		const callbackUrl = await listener.waitForCallback;
		await completeLogin(callbackUrl);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		useAuth.setState({ status: "signed-out", error: message === "Sign-in cancelled" ? null : message });
		throw err;
	} finally {
		desktopCancel = null;
		useAuth.setState({ manualUrl: null });
	}
}

export function cancelLogin(): void {
	desktopCancel?.();
}

/** Finish sign-in from the redirect URL (`?code=...&state=...` or `?error=...`). */
export async function completeLogin(callbackUrl: string): Promise<void> {
	const url = new URL(callbackUrl);
	const error = url.searchParams.get("error");
	const code = url.searchParams.get("code");
	const state = url.searchParams.get("state");
	const pending = readJSON<PendingLogin | null>(PENDING_KEY, null);
	removeKey(PENDING_KEY);

	if (error) {
		throw new AuthError(
			error === "access_denied" ? "Spotify sign-in was cancelled." : `Spotify returned an error: ${error}`,
			"denied",
		);
	}
	if (!code || !pending || state !== pending.state) {
		throw new AuthError("This sign-in link is invalid or has expired. Please try again.", "state_mismatch");
	}
	const id = clientId();
	if (!id) throw new AuthError("Add your Spotify Client ID first.", "no_client_id");

	const response = await fetch(TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "authorization_code",
			code,
			redirect_uri: pending.redirectUri,
			client_id: id,
			code_verifier: pending.verifier,
		}),
	});
	const data = await response.json().catch(() => ({}));
	if (!response.ok || !data.access_token) {
		throw new AuthError(
			data.error_description || "Could not complete sign-in. Check the Client ID and redirect URI in your Spotify app.",
			"exchange_failed",
		);
	}
	exitDemoSilently();
	saveTokens({
		accessToken: data.access_token,
		refreshToken: data.refresh_token,
		expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000,
		scope: data.scope ?? "",
	});
}

let refreshing: Promise<string> | null = null;

async function refresh(tokens: Tokens): Promise<string> {
	const id = clientId();
	if (!id) throw new AuthError("Client ID missing", "no_client_id");
	const response = await fetch(TOKEN_URL, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refreshToken, client_id: id }),
	});
	const data = await response.json().catch(() => ({}));
	if (!response.ok || !data.access_token) {
		if (response.status === 400 || response.status === 401) {
			signOut("Your Spotify session expired. Please sign in again.");
			throw new AuthError("Session expired", "expired");
		}
		throw new Error(`Token refresh failed (${response.status})`);
	}
	const next: Tokens = {
		accessToken: data.access_token,
		refreshToken: data.refresh_token ?? tokens.refreshToken,
		expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000,
		scope: data.scope ?? tokens.scope,
	};
	saveTokens(next);
	return next.accessToken;
}

/** A valid access token, refreshed one minute before expiry. Concurrent callers share one refresh. */
export async function getAccessToken(forceRefresh = false): Promise<string> {
	const tokens = useAuth.getState().tokens;
	if (!tokens) throw new AuthError("Not signed in", "expired");
	if (!forceRefresh && tokens.expiresAt - Date.now() > 60_000) return tokens.accessToken;
	refreshing ??= refresh(tokens).finally(() => {
		refreshing = null;
	});
	return refreshing;
}

export function signOut(message: string | null = null): void {
	removeKey(TOKENS_KEY);
	removeKey(PENDING_KEY);
	removeKey(DEMO_KEY);
	useAuth.setState({ status: "signed-out", tokens: null, error: message });
}

export function enterDemo(): void {
	writeJSON(DEMO_KEY, true);
	useAuth.setState({ status: "demo", error: null });
}

function exitDemoSilently() {
	removeKey(DEMO_KEY);
}
