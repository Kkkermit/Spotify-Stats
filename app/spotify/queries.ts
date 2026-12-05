import { onlineManager, QueryClient, skipToken, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { currentSession, rememberAccount, useAuth } from "./auth";
import { SpotifyError } from "./client";
import * as api from "./endpoints";
import type { TimeRange } from "./types";

export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			// Stats don't change minute to minute: cache aggressively, refetch rarely.
			staleTime: 5 * 60_000,
			gcTime: 15 * 60_000,
			refetchOnWindowFocus: false,
			// Run even when the browser says it's offline: the demo needs no network, and a real
			// request fails as "You're offline" with a Retry instead of loading forever. Views that
			// failed load again by themselves when the connection comes back (which "always" would
			// otherwise switch off).
			networkMode: "always",
			refetchOnReconnect: true,
			retry: (failureCount, error) => {
				// The client already waited out any Retry-After it could; asking again sooner won't help.
				if (error instanceof SpotifyError && [401, 403, 404, 429].includes(error.status)) return false;
				return failureCount < 1;
			},
		},
	},
});

// TanStack Query assumes it starts online and only follows the online and offline events from
// then on, so an app started without a network (a PC that is still connecting after it boots)
// never heard it come back: what failed meanwhile waited for a click on Try again.
if (typeof navigator !== "undefined" && navigator.onLine === false) onlineManager.setOnline(false);

type Scope = "demo" | "user" | "anon";

const scopeOf = (status: ReturnType<typeof useAuth.getState>["status"]): Scope => (status === "demo" ? "demo" : status === "signed-in" ? "user" : "anon");

/** The cache scope of the session right now, for code outside React that reads or writes the cache. */
export const sessionScope = (): Scope => scopeOf(useAuth.getState().status);

/**
 * The cache scope and whether Spotify can be asked at all. Keys are scoped by session so demo
 * data never mixes with a real account.
 */
function useSession(): { scope: Scope; enabled: boolean } {
	const scope = scopeOf(useAuth((s) => s.status));
	return { scope, enabled: scope !== "anon" };
}

async function getMe() {
	const session = currentSession();
	const me = await api.getMe();
	rememberAccount(me.id, session);
	return me;
}

export function useMe() {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "me"], queryFn: getMe, enabled, staleTime: 30 * 60_000 });
}

/**
 * The signed-in account's Spotify id: Spotify's answer, or until it comes (or when Spotify can't be
 * reached) the one this sign-in had last time. What's kept on this device per account (history,
 * folders) opens with it, without waiting for the network.
 */
export function useAccountId(): string | undefined {
	const { data: me } = useMe();
	const remembered = useAuth((s) => (s.status === "signed-in" ? s.tokens?.account : undefined));
	return me?.id ?? remembered;
}

export function useTopTracks(range: TimeRange) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "top-tracks", range], queryFn: () => api.getTopTracks(range), enabled });
}

export function useTopArtists(range: TimeRange) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "top-artists", range], queryFn: () => api.getTopArtists(range), enabled });
}

export function useRecentlyPlayed() {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "recent"], queryFn: () => api.getRecentlyPlayed(), enabled, staleTime: 60_000 });
}

export function useMyPlaylists() {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "playlists"], queryFn: api.getMyPlaylists, enabled });
}

export function usePlaylist(id: string | undefined) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "playlist", id], queryFn: id ? () => api.getPlaylist(id) : skipToken, enabled });
}

interface LoadProgress {
	loaded: number;
	total: number | null;
}

const NOT_STARTED: LoadProgress = { loaded: 0, total: null };

/**
 * Progress of a paged load. It belongs to one query key: the same page showing another
 * playlist starts from zero instead of where the previous one got to.
 */
function useLoadProgress(key: string): [LoadProgress, (loaded: number, total: number | null) => void] {
	const [state, setState] = useState({ key, ...NOT_STARTED });
	return [state.key === key ? state : NOT_STARTED, (loaded, total) => setState({ key, loaded, total })];
}

/** Loads every item of a playlist, exposing progress for large lists. */
export function usePlaylistItems(id: string | undefined) {
	const { scope, enabled } = useSession();
	const [progress, onProgress] = useLoadProgress(`${scope}:${id}`);
	const query = useQuery({
		queryKey: [scope, "playlist-items", id],
		queryFn: id ? ({ signal }) => api.getPlaylistItems(id, { signal, onProgress }) : skipToken,
		enabled,
		gcTime: 5 * 60_000,
	});
	return { ...query, progress };
}

export function useSavedTracks(wanted = true) {
	const { scope, enabled } = useSession();
	const [progress, onProgress] = useLoadProgress(scope);
	const query = useQuery({ queryKey: [scope, "saved-tracks"], queryFn: () => api.getSavedTracks({ onProgress }), enabled: enabled && wanted });
	return { ...query, progress };
}

/** The cache key of whether a song is in Liked Songs. */
export const likedKey = (scope: Scope, uri: string | null) => [scope, "liked", uri] as const;

/**
 * Whether a song is in Liked Songs, checked once per song and session (one URI per request: they
 * are asked for one at a time, as a song plays or a menu opens). `null` keeps it idle; idle
 * callers share that one key, so a long list makes no cache entry per row.
 */
export function useIsLiked(uri: string | null) {
	const { scope, enabled } = useSession();
	return useQuery({
		queryKey: likedKey(scope, uri),
		queryFn: uri ? async () => (await api.libraryContains([uri]))[0] : skipToken,
		enabled,
		// Liking in the Spotify app shows up here within a minute of looking again.
		staleTime: 60_000,
	});
}

export function useSavedAlbums() {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "saved-albums"], queryFn: api.getSavedAlbums, enabled });
}

export function useFollowedArtists() {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "followed"], queryFn: api.getFollowedArtists, enabled });
}

export function useArtist(id: string | undefined) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "artist", id], queryFn: id ? () => api.getArtist(id) : skipToken, enabled });
}

export function useArtistAlbums(id: string | undefined) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "artist-albums", id], queryFn: id ? () => api.getArtistAlbums(id) : skipToken, enabled });
}

export function useAlbum(id: string | undefined) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "album", id], queryFn: id ? () => api.getAlbum(id) : skipToken, enabled });
}

export function useSearch(q: string) {
	const { scope, enabled } = useSession();
	const term = q.trim();
	return useQuery({
		queryKey: [scope, "search", term],
		queryFn: ({ signal }) => api.search(term, signal),
		enabled: enabled && term.length >= 2,
		staleTime: 10 * 60_000,
		placeholderData: (prev) => prev,
	});
}

export function useQueue(wanted: boolean) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "queue"], queryFn: api.getQueue, enabled: enabled && wanted, staleTime: 5_000 });
}

export function useDevices(wanted: boolean) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "devices"], queryFn: api.getDevices, enabled: enabled && wanted, staleTime: 5_000 });
}
