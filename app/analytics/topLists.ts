/**
 * Insights computed purely from Spotify's top-items lists (no import needed).
 * Fields removed by Spotify's 2026 changes (popularity, followers) are treated as optional:
 * metrics that need them return null and the UI explains why.
 */
import type { Artist, RecentPlay, Track } from "../spotify/types";

export interface Movement {
	track: Track;
	rank: number;
	previousRank: number | null;
}

/** Rank change of each short-term track compared with a longer range (null = new entry). */
export function rankMovement(current: Track[], previous: Track[] | undefined): Map<string, number | null> {
	const prev = new Map((previous ?? []).map((t, i) => [t.id, i]));
	const out = new Map<string, number | null>();
	current.forEach((t, i) => {
		const p = prev.get(t.id);
		out.set(t.id, p === undefined ? null : p - i);
	});
	return out;
}

export interface TasteShift<T> {
	rising: T[];
	loyal: T[];
	fading: T[];
}

/** Rising: new in the last 4 weeks. Loyal: in all three ranges. Fading: only in the long range. */
export function tasteShift<T extends { id: string }>(short: T[], medium: T[], long: T[]): TasteShift<T> {
	const m = new Set(medium.map((x) => x.id));
	const l = new Set(long.map((x) => x.id));
	const s = new Set(short.map((x) => x.id));
	return {
		rising: short.filter((x) => !m.has(x.id) && !l.has(x.id)),
		loyal: short.filter((x) => m.has(x.id) && l.has(x.id)),
		fading: long.filter((x) => !s.has(x.id) && !m.has(x.id)),
	};
}

export interface Weighted {
	name: string;
	weight: number;
	count: number;
}

/** Genres weighted by artist rank (rank 1 counts most). Empty if Spotify returns no genres. */
export function genreBreakdown(artists: Artist[], limit = 12): Weighted[] {
	const map = new Map<string, Weighted>();
	artists.forEach((a, i) => {
		const w = 1 / Math.sqrt(i + 1);
		for (const g of a.genres) {
			const row = map.get(g) ?? { name: g, weight: 0, count: 0 };
			row.weight += w;
			row.count++;
			map.set(g, row);
		}
	});
	const rows = [...map.values()].sort((a, b) => b.weight - a.weight);
	const total = rows.reduce((n, r) => n + r.weight, 0) || 1;
	return rows.slice(0, limit).map((r) => ({ ...r, weight: r.weight / total }));
}

export interface DecadeRow {
	decade: number;
	label: string;
	count: number;
}

export function decades(tracks: Track[]): DecadeRow[] {
	const map = new Map<number, number>();
	for (const t of tracks) {
		const y = t.album.releaseYear;
		if (!y) continue;
		const d = Math.floor(y / 10) * 10;
		map.set(d, (map.get(d) ?? 0) + 1);
	}
	return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([decade, count]) => ({ decade, label: `${decade}s`, count }));
}

export interface TrackStats {
	count: number;
	explicitShare: number;
	avgDurationMs: number;
	avgPopularity: number | null;
	avgReleaseYear: number | null;
	uniqueArtists: number;
	/** Distinct artists / tracks: 1 = every track by a different artist. */
	diversity: number;
	totalDurationMs: number;
}

export function trackStats(tracks: Track[]): TrackStats {
	const n = tracks.length;
	if (!n)
		return { count: 0, explicitShare: 0, avgDurationMs: 0, avgPopularity: null, avgReleaseYear: null, uniqueArtists: 0, diversity: 0, totalDurationMs: 0 };
	const withPop = tracks.filter((t) => t.popularity != null);
	const withYear = tracks.filter((t) => t.album.releaseYear != null);
	const artists = new Set(tracks.map((t) => t.artists[0]?.id ?? t.artists[0]?.name));
	const total = tracks.reduce((s, t) => s + t.durationMs, 0);
	return {
		count: n,
		explicitShare: tracks.filter((t) => t.explicit).length / n,
		avgDurationMs: total / n,
		avgPopularity: withPop.length >= Math.ceil(n / 3) ? withPop.reduce((s, t) => s + (t.popularity ?? 0), 0) / withPop.length : null,
		avgReleaseYear: withYear.length ? Math.round(withYear.reduce((s, t) => s + (t.album.releaseYear ?? 0), 0) / withYear.length) : null,
		uniqueArtists: artists.size,
		diversity: artists.size / n,
		totalDurationMs: total,
	};
}

export interface PopularityExtremes {
	most: Track[];
	least: Track[];
}

/** Most and least globally popular tracks, when Spotify still provides popularity. */
export function popularityExtremes(tracks: Track[], limit = 5): PopularityExtremes | null {
	const rated = tracks.filter((t) => t.popularity != null);
	if (rated.length < 5) return null;
	const sorted = [...rated].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
	return { most: sorted.slice(0, limit), least: sorted.slice(-limit).reverse() };
}

export interface AlbumRank {
	id: string;
	name: string;
	artist: string;
	images: Track["album"]["images"];
	uri: string;
	score: number;
	tracks: number;
	releaseYear: number | null;
}

/** Albums ranked from your top tracks (Spotify has no "top albums" endpoint). */
export function topAlbumsFromTracks(tracks: Track[]): AlbumRank[] {
	const map = new Map<string, AlbumRank>();
	tracks.forEach((t, i) => {
		const key = t.album.id || t.album.name;
		const row =
			map.get(key) ??
			({
				id: t.album.id,
				name: t.album.name,
				artist: t.album.artists[0]?.name ?? t.artists[0]?.name ?? "",
				images: t.album.images,
				uri: t.album.uri,
				score: 0,
				tracks: 0,
				releaseYear: t.album.releaseYear,
			} satisfies AlbumRank);
		row.score += 1 / Math.sqrt(i + 1);
		row.tracks++;
		map.set(key, row);
	});
	return [...map.values()].sort((a, b) => b.score - a.score);
}

export interface RecentSummary {
	plays: number;
	totalMs: number;
	uniqueArtists: number;
	spanMs: number;
	hours: number[];
}

/** Stats over the last-50 "recently played" window. */
export function recentSummary(plays: RecentPlay[]): RecentSummary {
	const hours = new Array<number>(24).fill(0);
	let total = 0;
	for (const p of plays) {
		total += p.track.durationMs;
		hours[new Date(p.playedAt).getHours()] += p.track.durationMs;
	}
	const times = plays.map((p) => Date.parse(p.playedAt));
	return {
		plays: plays.length,
		totalMs: total,
		uniqueArtists: new Set(plays.map((p) => p.track.artists[0]?.name)).size,
		spanMs: times.length ? Math.max(...times) - Math.min(...times) : 0,
		hours,
	};
}
