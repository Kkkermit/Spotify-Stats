import { QueryClient, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "./auth";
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
			retry: (failureCount, error) => {
				if (error instanceof SpotifyError && [401, 403, 404].includes(error.status)) return false;
				return failureCount < 1;
			},
		},
	},
});

/** Cache keys are scoped by session so demo data never mixes with a real account. */
function useScope(): string {
	return useAuth((s) => (s.status === "demo" ? "demo" : s.status === "signed-in" ? "user" : "anon"));
}

function useEnabled(): boolean {
	return useAuth((s) => s.status === "signed-in" || s.status === "demo");
}

export function useMe() {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "me"], queryFn: api.getMe, enabled: useEnabled(), staleTime: 30 * 60_000 });
}

export function useTopTracks(range: TimeRange) {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "top-tracks", range], queryFn: () => api.getTopTracks(range), enabled: useEnabled() });
}

export function useTopArtists(range: TimeRange) {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "top-artists", range], queryFn: () => api.getTopArtists(range), enabled: useEnabled() });
}

export function useRecentlyPlayed() {
	const scope = useScope();
	return useQuery({
		queryKey: [scope, "recent"],
		queryFn: () => api.getRecentlyPlayed(),
		enabled: useEnabled(),
		staleTime: 60_000,
	});
}

export function useMyPlaylists() {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "playlists"], queryFn: api.getMyPlaylists, enabled: useEnabled() });
}

export function usePlaylist(id: string | undefined) {
	const scope = useScope();
	return useQuery({
		queryKey: [scope, "playlist", id],
		queryFn: () => api.getPlaylist(id!),
		enabled: useEnabled() && Boolean(id),
	});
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
	const scope = useScope();
	const [progress, onProgress] = useLoadProgress(`${scope}:${id}`);
	const query = useQuery({
		queryKey: [scope, "playlist-items", id],
		queryFn: ({ signal }) => api.getPlaylistItems(id!, { signal, onProgress }),
		enabled: useEnabled() && Boolean(id),
		gcTime: 5 * 60_000,
	});
	return { ...query, progress };
}

export function useSavedTracks(enabled = true) {
	const scope = useScope();
	const [progress, onProgress] = useLoadProgress(scope);
	const query = useQuery({
		queryKey: [scope, "saved-tracks"],
		queryFn: () => api.getSavedTracks({ onProgress }),
		enabled: useEnabled() && enabled,
	});
	return { ...query, progress };
}

export function useSavedAlbums(enabled = true) {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "saved-albums"], queryFn: api.getSavedAlbums, enabled: useEnabled() && enabled });
}

export function useFollowedArtists(enabled = true) {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "followed"], queryFn: api.getFollowedArtists, enabled: useEnabled() && enabled });
}

export function useArtist(id: string | undefined) {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "artist", id], queryFn: () => api.getArtist(id!), enabled: useEnabled() && Boolean(id) });
}

export function useArtistAlbums(id: string | undefined) {
	const scope = useScope();
	return useQuery({
		queryKey: [scope, "artist-albums", id],
		queryFn: () => api.getArtistAlbums(id!),
		enabled: useEnabled() && Boolean(id),
	});
}

export function useAlbum(id: string | undefined) {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "album", id], queryFn: () => api.getAlbum(id!), enabled: useEnabled() && Boolean(id) });
}

export function useSearch(q: string) {
	const scope = useScope();
	const term = q.trim();
	return useQuery({
		queryKey: [scope, "search", term],
		queryFn: ({ signal }) => api.search(term, signal),
		enabled: useEnabled() && term.length >= 2,
		staleTime: 10 * 60_000,
		placeholderData: (prev) => prev,
	});
}

export function useQueue(enabled: boolean) {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "queue"], queryFn: api.getQueue, enabled: useEnabled() && enabled, staleTime: 5_000 });
}

export function useDevices(enabled: boolean) {
	const scope = useScope();
	return useQuery({ queryKey: [scope, "devices"], queryFn: api.getDevices, enabled: useEnabled() && enabled, staleTime: 5_000 });
}
