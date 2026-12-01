import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import type { Track } from "../spotify/types";
import { readCachedLyrics, writeCachedLyrics } from "./cache";
import { fetchLyrics, LyricsError } from "./lrclib";
import { buildLyrics } from "./timeline";
import type { Lyrics, LyricsRecord } from "./types";

/** Cache key: the Spotify track, or (for local files) what identifies the song. */
function lyricsKey(track: Pick<Track, "id" | "name" | "artists" | "durationMs">): string {
	return track.id ? `t:${track.id}` : `l:${track.artists[0]?.name ?? ""}|${track.name}|${Math.round(track.durationMs / 1000)}`;
}

async function loadLyrics(track: Track, signal: AbortSignal): Promise<LyricsRecord | null> {
	const key = lyricsKey(track);
	const cached = await readCachedLyrics(key);
	if (cached) return cached.record;
	const record = await fetchLyrics({ track: track.name, artist: track.artists[0]?.name ?? "", album: track.album.name, durationMs: track.durationMs }, signal);
	void writeCachedLyrics(key, record);
	return record;
}

type LyricsStatus = "off" | "unsupported" | "loading" | "error" | "ready";

/** Lyrics for a track, laid out on its timeline. Fetched once per track and cached. */
export function useLyrics(track: Track | null | undefined) {
	const enabled = useSettings((s) => s.lyrics);
	const demo = useAuth((s) => s.status === "demo");
	const usable = Boolean(track && track.kind === "track" && track.name);
	const query = useQuery({
		queryKey: ["lyrics", demo ? "demo" : "lrclib", track ? lyricsKey(track) : null],
		enabled: enabled && usable,
		queryFn: ({ signal }) => {
			if (!track) return null;
			return demo ? import("./demo").then((m) => m.demoLyrics(track)) : loadLyrics(track, signal);
		},
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 30 * 60_000,
		retry: (count, err) => count < 2 && err instanceof LyricsError && err.code !== "unavailable",
		retryDelay: (attempt) => 1_000 * 2 ** attempt,
	});
	const durationMs = track?.durationMs ?? 0;
	const lyrics: Lyrics | null = useMemo(() => (query.isSuccess ? buildLyrics(query.data, durationMs) : null), [query.isSuccess, query.data, durationMs]);
	const status: LyricsStatus = !enabled ? "off" : !usable ? "unsupported" : query.isError ? "error" : lyrics ? "ready" : "loading";
	return { status, lyrics, error: query.error, retry: () => void query.refetch() };
}

export type LyricsState = ReturnType<typeof useLyrics>;

/** Whether there are words to show, synced or not: not for missing or instrumental lyrics, lyrics turned off, podcasts, errors or while loading. */
export function hasWords(state: Pick<LyricsState, "status" | "lyrics">): boolean {
	return state.status === "ready" && (state.lyrics?.kind === "synced" || state.lyrics?.kind === "plain");
}

/**
 * Whether a lyrics view should lay out the words (true) or show the cover instead (false). While a
 * song's lyrics are loading it keeps the answer it last gave (words, to begin with), so the view
 * doesn't swap to the cover and back, or the other way, every time the song changes.
 */
export function useShowWords(state: Pick<LyricsState, "status" | "lyrics">): boolean {
	const words = hasWords(state);
	const loading = state.status === "loading";
	const [last, setLast] = useState(true);
	if (!loading && last !== words) setLast(words);
	return loading ? last : words;
}
