/**
 * Pick songs up where they stopped.
 *
 * - When a song changes partway through (skipped, or Spotify closed), where it stopped is
 *   remembered. The next time that song starts from the top, it jumps back to that point,
 *   with a "Start over" button in case you wanted the beginning.
 * - The last song playing, and where, is remembered too. If Spotify was closed and has
 *   forgotten it, Play continues that song (in its playlist or album) from the same point.
 *
 * Only songs (not podcasts, which Spotify resumes itself), and only stops between 20 seconds
 * in and 20 seconds from the end. Remembered for two weeks, on this device, for the session
 * that played them.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { formatDuration } from "../lib/format";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import { toast } from "../lib/notify";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import type { PlaybackState } from "../spotify/types";
import type { PlayRequest } from "../spotify/endpoints";
import { liveProgress, setResumeFallback, usePlayer } from "./store";

const EDGE_MS = 20_000;
const KEEP_MS = 14 * 86_400_000;
const MAX_SONGS = 200;
/** A song that has played less than this is "starting from the top". */
const FRESH_START_MS = 10_000;

export interface LastPlayback {
	uri: string;
	contextUri: string | null;
	positionMs: number;
	durationMs: number;
	name: string;
	at: number;
}

interface ResumeStore {
	/** Where unfinished songs stopped: track URI -> position. */
	songs: Record<string, { ms: number; at: number }>;
	last: LastPlayback | null;
	remember: (uri: string, ms: number, durationMs: number) => void;
	forget: (uri: string) => void;
	setLast: (last: LastPlayback | null) => void;
	clear: () => void;
}

const isSong = (uri: string | null | undefined): uri is string => typeof uri === "string" && /^spotify:track:[A-Za-z0-9]+$/.test(uri);
const unfinished = (ms: number, durationMs: number) => durationMs > 2 * EDGE_MS && ms >= EDGE_MS && ms <= durationMs - EDGE_MS;

export const useResume = create<ResumeStore>()(
	persist(
		(set) => ({
			songs: {},
			last: null,
			remember: (uri, ms, durationMs) =>
				set((s) => {
					if (!isSong(uri)) return s;
					const songs = { ...s.songs };
					if (!unfinished(ms, durationMs)) delete songs[uri];
					else songs[uri] = { ms: Math.round(ms), at: Date.now() };
					const keys = Object.keys(songs);
					if (keys.length > MAX_SONGS) {
						keys.sort((a, b) => songs[a].at - songs[b].at)
							.slice(0, keys.length - MAX_SONGS)
							.forEach((k) => delete songs[k]);
					}
					return { songs };
				}),
			forget: (uri) =>
				set((s) => {
					if (!(uri in s.songs)) return s;
					const songs = { ...s.songs };
					delete songs[uri];
					return { songs };
				}),
			setLast: (last) => set({ last }),
			clear: () => set({ songs: {}, last: null }),
		}),
		{
			name: "ss.resume",
			migrate: anyVersion,
			storage: createJSONStorage(() => appStorage),
			partialize: ({ songs, last }) => ({ songs, last }),
			merge: (persisted, current) => {
				const p = (persisted ?? {}) as Partial<ResumeStore>;
				const now = Date.now();
				const songs: ResumeStore["songs"] = {};
				if (p.songs && typeof p.songs === "object") {
					for (const [uri, v] of Object.entries(p.songs)) {
						if (isSong(uri) && v && typeof v.ms === "number" && typeof v.at === "number" && now - v.at < KEEP_MS) songs[uri] = { ms: v.ms, at: v.at };
					}
				}
				const l = p.last;
				const last =
					l && isSong(l.uri) && typeof l.positionMs === "number" && typeof l.durationMs === "number" && now - l.at < KEEP_MS
						? { uri: l.uri, contextUri: typeof l.contextUri === "string" ? l.contextUri : null, positionMs: l.positionMs, durationMs: l.durationMs, name: String(l.name ?? ""), at: l.at }
						: null;
				return { ...current, songs, last };
			},
		},
	),
);
followOtherTabs(useResume);

/**
 * What was played, and when, is listening history, and it isn't stored per account: it goes when
 * a session ends. The demo's made-up songs are dropped too, or the first Play in a real account
 * would ask Spotify for a song that doesn't exist.
 */
useAuth.subscribe((s, prev) => {
	if (s.status === prev.status && s.session === prev.session) return;
	// A new session (another tab may sign in as someone else without the status changing here).
	if (s.session !== prev.session || s.status === "signed-out" || s.status === "demo" || prev.status === "demo") useResume.getState().clear();
});

/**
 * Where song A stopped, given the last snapshot of it and the first snapshot of what came
 * after. The next song began about `next.progressMs` before `next.fetchedAt`.
 */
export function stoppedAt(prev: PlaybackState, next: PlaybackState | null): number {
	const duration = prev.item?.durationMs ?? 0;
	if (!prev.isPlaying) return prev.progressMs;
	const switchedAt = next?.item ? next.fetchedAt - (next.isPlaying ? next.progressMs : 0) : (next?.fetchedAt ?? Date.now());
	const ms = prev.progressMs + Math.max(0, switchedAt - prev.fetchedAt);
	return Math.min(duration || Number.POSITIVE_INFINITY, Math.max(prev.progressMs, ms));
}

/** The play request to continue the last song, when Spotify has nothing loaded. */
export function resumeRequest(last: LastPlayback): Pick<PlayRequest, "contextUri" | "uris" | "offset" | "positionMs"> {
	const positionMs = unfinished(last.positionMs, last.durationMs) ? Math.round(last.positionMs) : 0;
	// Artist "contexts" can't take an offset by song; play the song on its own then.
	if (last.contextUri && /^spotify:(playlist|album):/.test(last.contextUri)) return { contextUri: last.contextUri, offset: { uri: last.uri }, positionMs };
	return { uris: [last.uri], offset: { uri: last.uri }, positionMs };
}

/**
 * Play pressed. If Spotify has nothing loaded (it was closed, or a new device), continue the
 * last song from where it stopped. If it loaded that same song back at the very start, start
 * it from where it stopped instead.
 */
setResumeFallback((state) => {
	if (!useSettings.getState().resumeSongs) return null;
	const last = useResume.getState().last;
	if (!last) return null;
	if (!state?.item) return resumeRequest(last);
	if (state.item.uri === last.uri && state.progressMs < 3_000 && unfinished(last.positionMs, last.durationMs)) return resumeRequest({ ...last, contextUri: state.context?.uri ?? last.contextUri });
	return null;
});

/** Watch playback: remember where songs stop, and resume them. Returns a stop function. */
export function watchPlayback(): () => void {
	let lastSaved = 0;
	return usePlayer.subscribe((state, prevState) => {
		const next = state.state;
		const prev = prevState.state;
		if (next === prev) return;
		const r = useResume.getState();
		const enabled = useSettings.getState().resumeSongs;
		const prevUri = prev?.item?.uri ?? null;
		const nextUri = next?.item?.uri ?? null;

		// The song changed, or playback went away: remember where the old song stopped.
		if (prev?.item && isSong(prevUri) && prevUri !== nextUri) {
			r.remember(prevUri, stoppedAt(prev, next), prev.item.durationMs);
		}

		// Keep "last song" current (at most every few seconds; it is written to storage).
		if (next?.item && isSong(nextUri)) {
			const now = Date.now();
			if (nextUri !== r.last?.uri || now - lastSaved > 4_000) {
				lastSaved = now;
				r.setLast({ uri: nextUri, contextUri: next.context?.uri ?? null, positionMs: liveProgress(next), durationMs: next.item.durationMs, name: next.item.name, at: now });
			}
		}

		// A song starting from the top that stopped partway last time: jump back there.
		if (!enabled || !next?.item || !isSong(nextUri) || !next.isPlaying) return;
		if (nextUri === prevUri && prev?.isPlaying) return;
		const saved = r.songs[nextUri];
		if (!saved) return;
		if (liveProgress(next) > FRESH_START_MS || !unfinished(saved.ms, next.item.durationMs)) return;
		r.forget(nextUri);
		void usePlayer.getState().seek(saved.ms);
		toast(`Picked up “${next.item.name}” at ${formatDuration(saved.ms)}`, {
			description: "Where it stopped last time.",
			action: { label: "Start over", run: () => void usePlayer.getState().seek(0) },
		});
	});
}

/** Mounted once, in the app shell. */
export function useResumePlayback(): void {
	useEffect(() => watchPlayback(), []);
}
