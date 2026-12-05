/**
 * Lyrics timing per song. LRCLIB's timings are made by different people against different
 * releases, so one song can run early while the next is fine: a nudge here applies to that song
 * only, on top of the default timing for all songs (Settings).
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import { usePlayer } from "../player/store";
import { LYRICS_OFFSET_LIMIT_MS } from "../settings/store";
import type { Track } from "../spotify/types";

/** How many songs' timings are kept (the least recently changed are forgotten first). */
const MAX_SONGS = 500;

interface Store {
	/** Milliseconds by song (Spotify id, or URI for local files); positive shows lyrics sooner. */
	byTrack: Record<string, { ms: number; at: number }>;
	set: (key: string, ms: number) => void;
}

/** Whole tenths of a second, within the limit. */
const clampOffset = (ms: number) => Math.max(-LYRICS_OFFSET_LIMIT_MS, Math.min(LYRICS_OFFSET_LIMIT_MS, Math.round(ms / 100) * 100));

/** The key a song's timing is stored under: the same one the lyrics clock follows. */
export const offsetKey = (track: Pick<Track, "id" | "uri"> | null | undefined): string | null => (track ? track.id || track.uri || null : null);

export const useLyricsOffsets = create<Store>()(
	persist(
		(set) => ({
			byTrack: {},
			set: (key, ms) =>
				set((s) => {
					const byTrack = { ...s.byTrack };
					const value = clampOffset(ms);
					if (value === 0) delete byTrack[key];
					else byTrack[key] = { ms: value, at: Date.now() };
					const keys = Object.keys(byTrack);
					if (keys.length > MAX_SONGS) keys.sort((a, b) => byTrack[a].at - byTrack[b].at).slice(0, keys.length - MAX_SONGS).forEach((k) => delete byTrack[k]);
					return { byTrack };
				}),
		}),
		{
			name: "ss.lyrics-offsets",
			version: 1,
			migrate: anyVersion,
			storage: createJSONStorage(() => appStorage),
			partialize: (s) => ({ byTrack: s.byTrack }),
			// Storage can hold anything: keep well-formed, non-zero entries only.
			merge: (persisted, current) => {
				const raw = (persisted as { byTrack?: unknown } | undefined)?.byTrack;
				const byTrack: Store["byTrack"] = {};
				if (raw && typeof raw === "object") {
					for (const [key, v] of Object.entries(raw as Record<string, { ms?: unknown; at?: unknown }>).slice(0, MAX_SONGS)) {
						// Assigned, "__proto__" would replace the object's prototype rather than add a song.
						if (key.length > 200 || key === "__proto__" || !v || typeof v.ms !== "number" || !Number.isFinite(v.ms)) continue;
						const ms = clampOffset(v.ms);
						if (ms !== 0) byTrack[key] = { ms, at: typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0 };
					}
				}
				return { ...current, byTrack };
			},
		},
	),
);
followOtherTabs(useLyricsOffsets);

/** The playing song's own timing (0 when it has none), and a setter for it. */
export function useSongOffset(): { ms: number; set: (ms: number) => void } {
	const key = usePlayer((s) => offsetKey(s.state?.item));
	const ms = useLyricsOffsets((s) => (key ? (s.byTrack[key]?.ms ?? 0) : 0));
	const save = useLyricsOffsets((s) => s.set);
	return { ms, set: (next) => key && save(key, next) };
}
