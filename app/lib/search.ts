import type { Track } from "../spotify/types";

/** Case-insensitive match on title, album or any artist. */
export function matchesTrack(t: Track, q: string): boolean {
	if (!q) return true;
	const needle = q.toLowerCase();
	return t.name.toLowerCase().includes(needle) || t.album.name.toLowerCase().includes(needle) || t.artists.some((a) => a.name.toLowerCase().includes(needle));
}
