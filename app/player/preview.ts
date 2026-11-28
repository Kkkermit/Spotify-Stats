/**
 * Snippets: a 30-second preview of any track without touching the main player.
 * Uses the track's preview MP3 when Spotify provides one; most apps no longer get those
 * (deprecated Nov 2024), so the fallback is Spotify's official embed player.
 */
import { create } from "zustand";
import type { Track } from "../spotify/types";

interface PreviewStore {
	track: Track | null;
	startedAt: number;
	open: (track: Track) => void;
	close: () => void;
}

export const usePreview = create<PreviewStore>()((set) => ({
	track: null,
	startedAt: 0,
	open: (track) => set({ track, startedAt: Date.now() }),
	close: () => set({ track: null }),
}));

export function embedUrl(track: Track): string {
	const kind = track.kind === "episode" ? "episode" : "track";
	return `https://open.spotify.com/embed/${kind}/${encodeURIComponent(track.id)}?utm_source=spotify-stats&theme=0`;
}
