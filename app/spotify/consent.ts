/**
 * Asking for a permission the current sign-in doesn't have. Statsify asks Spotify only for what
 * its features use, so a feature added later (saving playlists, liking songs, adding to
 * playlists) finds older sign-ins without its scope. Every such feature asks the same way: one
 * dialog (components/auth/ConsentDialog.tsx) that explains why and offers to sign in again, which
 * grants every scope Statsify uses today.
 */
import { create } from "zustand";
import { hasScope, useAuth } from "./auth";
import { SpotifyError } from "./client";

/** What the person was doing when a permission was missing; the dialog explains it in those words. */
export type ConsentFeature = "playlists" | "like" | "add" | "browser";

export const useConsent = create<{ feature: ConsentFeature | null }>(() => ({ feature: null }));

export function askConsent(feature: ConsentFeature): void {
	useConsent.setState({ feature });
}

export function closeConsent(): void {
	useConsent.setState({ feature: null });
}

/** True when the sign-in has every scope; otherwise asks for them and returns false. */
export function ensureScopes(scopes: string[], feature: ConsentFeature): boolean {
	if (scopes.every(hasScope)) return true;
	askConsent(feature);
	return false;
}

/**
 * Spotify's 403 for a token that lacks a scope ("Insufficient client scope"). Seen when the
 * stored sign-in didn't record its scopes, so `hasScope` had to let the request through.
 */
export const isMissingScope = (err: unknown): boolean =>
	err instanceof SpotifyError && err.status === 403 && /scope/i.test(err.message);

// A question about the previous account (or the demo) is no question for the next one.
useAuth.subscribe((state, previous) => {
	if (state.status !== previous.status || state.session !== previous.session) closeConsent();
});
