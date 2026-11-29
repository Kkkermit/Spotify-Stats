/**
 * Songs, artists and albums in your listening history: ranked lists with every sort the
 * Streams page offers, and the numbers behind each one's detail view (streams, minutes,
 * first and last listen, rank, listening over time, top songs).
 *
 * Albums are told apart by album and artist together, so two different "Greatest Hits"
 * stay separate.
 */
import { FLAG, rangeIndices, UNKNOWN, UNKNOWN_ALBUM, type Dataset } from "../history/dataset";
import { autoBucket, bucketOfDay, dayStart, localDay, nextBucket, STREAM_MS, type Bucket, type Range } from "./history";

export type EntityKind = "track" | "artist" | "album";

/** Which song, artist or album: dataset indices (stable for the life of a dataset). */
export type EntityRef =
	| { kind: "track"; track: number }
	| { kind: "artist"; artist: number }
	| { kind: "album"; album: number; artist: number };

export interface EntityRow {
	ref: EntityRef;
	key: string;
	name: string;
	/** Artist for songs and albums; how many songs for artists. */
	artist: string;
	/** Plays of 30 s or more. */
	streams: number;
	/** Every play, however short. */
	plays: number;
	ms: number;
	skips: number;
	/** Different songs played (artists and albums). */
	songs: number;
	firstTs: number;
	lastTs: number;
	/** A song to look up pictures with (the most played one), and artwork if already known. */
	uri: string | null;
	image: string | null;
}

export type EntitySort =
	"streams" | "streams-asc" | "ms" | "ms-asc" | "last" | "last-asc" | "first" | "first-asc" | "name";

export const ENTITY_SORTS: { value: EntitySort; label: string }[] = [
	{ value: "streams", label: "Most streams" },
	{ value: "ms", label: "Most minutes" },
	{ value: "streams-asc", label: "Fewest streams" },
	{ value: "ms-asc", label: "Fewest minutes" },
	{ value: "last", label: "Last listened: newest" },
	{ value: "last-asc", label: "Last listened: oldest" },
	{ value: "first", label: "First listened: newest" },
	{ value: "first-asc", label: "First listened: oldest" },
	{ value: "name", label: "Name A–Z" },
];

export function isEntitySort(v: unknown): v is EntitySort {
	return ENTITY_SORTS.some((s) => s.value === v);
}

export function entityKey(ref: EntityRef): string {
	return ref.kind === "track"
		? `t${ref.track}`
		: ref.kind === "artist"
			? `a${ref.artist}`
			: `al${ref.album}-${ref.artist}`;
}

/** Is song `t` (a dataset track index) this song, or one of this artist's or album's? */
function trackMatcher(ds: Dataset, ref: EntityRef): (t: number) => boolean {
	if (ref.kind === "track") return (t) => t === ref.track;
	if (ref.kind === "artist") return (t) => ds.tracks[t].a === ref.artist;
	return (t) => ds.tracks[t].al === ref.album && ds.tracks[t].a === ref.artist;
}

function groupOf(ds: Dataset, kind: EntityKind): { group: Int32Array; refs: EntityRef[] } {
	const group = new Int32Array(ds.tracks.length);
	const refs: EntityRef[] = [];
	if (kind === "track") {
		for (let t = 0; t < ds.tracks.length; t++) {
			group[t] = t;
			refs.push({ kind: "track", track: t });
		}
	} else if (kind === "artist") {
		for (let t = 0; t < ds.tracks.length; t++) group[t] = ds.tracks[t].a;
		for (let a = 0; a < ds.artists.length; a++) refs.push({ kind: "artist", artist: a });
	} else {
		const ids = new Map<number, number>();
		const width = ds.artists.length + 1;
		for (let t = 0; t < ds.tracks.length; t++) {
			const m = ds.tracks[t];
			const k = m.al * width + m.a;
			let g = ids.get(k);
			if (g === undefined) {
				g = refs.length;
				ids.set(k, g);
				refs.push({ kind: "album", album: m.al, artist: m.a });
			}
			group[t] = g;
		}
	}
	return { group, refs };
}

/** Every song, artist or album played in the range, with its totals. */
export function entityRows(ds: Dataset, kind: EntityKind, range: Range = {}): EntityRow[] {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const { group, refs } = groupOf(ds, kind);
	const n = refs.length;
	const ms = new Float64Array(n);
	const streams = new Uint32Array(n);
	const plays = new Uint32Array(n);
	const skips = new Uint32Array(n);
	const songs = new Uint32Array(n);
	const first = new Float64Array(n);
	const last = new Float64Array(n);
	const trackStreams = new Uint32Array(ds.tracks.length);
	const trackSeen = new Uint8Array(ds.tracks.length);
	for (let i = s; i < e; i++) {
		const t = ds.track[i];
		const g = group[t];
		if (!plays[g]) first[g] = ds.ts[i];
		plays[g]++;
		ms[g] += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) {
			streams[g]++;
			trackStreams[t]++;
		}
		if (ds.flags[i] & FLAG.skipped) skips[g]++;
		if (!trackSeen[t]) {
			trackSeen[t] = 1;
			songs[g]++;
		}
		last[g] = ds.ts[i];
	}
	// The most played song of each group (preferring one with artwork) stands in for its picture.
	const pick = new Int32Array(n).fill(-1);
	for (let t = 0; t < ds.tracks.length; t++) {
		if (!trackSeen[t]) continue;
		const g = group[t];
		const cur = pick[g];
		if (cur < 0) {
			pick[g] = t;
			continue;
		}
		const better = (ds.tracks[t].i ? 1 : 0) - (ds.tracks[cur].i ? 1 : 0) || trackStreams[t] - trackStreams[cur];
		if (better > 0) pick[g] = t;
	}
	const out: EntityRow[] = [];
	for (let g = 0; g < n; g++) {
		if (!plays[g]) continue;
		const ref = refs[g];
		const rep = ds.tracks[pick[g]];
		let name: string;
		let artist: string;
		if (ref.kind === "track") {
			name = rep.n;
			artist = ds.artists[rep.a];
		} else if (ref.kind === "artist") {
			name = ds.artists[ref.artist];
			artist = "";
		} else {
			name = ds.albums[ref.album];
			artist = ds.artists[ref.artist];
		}
		out.push({
			ref,
			key: entityKey(ref),
			name,
			artist,
			streams: streams[g],
			plays: plays[g],
			ms: ms[g],
			skips: skips[g],
			songs: songs[g],
			firstTs: first[g],
			lastTs: last[g],
			uri: rep.u,
			image: rep.i ?? null,
		});
	}
	if (kind === "album") return out.filter((r) => r.name !== UNKNOWN_ALBUM);
	return out;
}

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

export function sortEntities(rows: EntityRow[], sort: EntitySort): EntityRow[] {
	const by: Record<EntitySort, (a: EntityRow, b: EntityRow) => number> = {
		streams: (a, b) => b.streams - a.streams || b.ms - a.ms,
		"streams-asc": (a, b) => a.streams - b.streams || a.ms - b.ms,
		ms: (a, b) => b.ms - a.ms || b.streams - a.streams,
		"ms-asc": (a, b) => a.ms - b.ms || a.streams - b.streams,
		last: (a, b) => b.lastTs - a.lastTs,
		"last-asc": (a, b) => a.lastTs - b.lastTs,
		first: (a, b) => b.firstTs - a.firstTs,
		"first-asc": (a, b) => a.firstTs - b.firstTs,
		name: (a, b) => collator.compare(a.name, b.name) || collator.compare(a.artist, b.artist),
	};
	return [...rows].sort((a, b) => by[sort](a, b) || collator.compare(a.name, b.name));
}

export interface EntitySeriesPoint {
	t: number;
	streams: number;
	ms: number;
}

export interface EntityPlay {
	ts: number;
	ms: number;
	track: number;
	skipped: boolean;
}

export interface EntityDetail {
	/** All-time totals. */
	all: EntityRow;
	/** Totals in the range it was opened from, when there was one. */
	inRange: EntityRow | null;
	/** Position among all songs / artists / albums, by streams and by time. */
	rank: { streams: number; ms: number; of: number };
	series: EntitySeriesPoint[];
	bucket: Bucket;
	/** Top songs (artists and albums) and top albums (artists), all time. */
	songs: EntityRow[];
	albums: EntityRow[];
	/** Most recent plays, newest first. */
	recent: EntityPlay[];
	/** The very first play. */
	firstPlay: EntityPlay | null;
	/** Day with the most streams. */
	bestDay: { t: number; streams: number; ms: number } | null;
	/** Share of plays skipped, when the history says (Spotify's extended history only). */
	skipRate: number | null;
	/** How many different days it was played on. */
	days: number;
}

/** Streams and minutes per bucket (quiet buckets as zero) and per local day, for some plays. */
function playsOverTime(ds: Dataset, indices: number[], bucket: Bucket): { series: EntitySeriesPoint[]; perDay: Map<number, { streams: number; ms: number }> } {
	const series: EntitySeriesPoint[] = [];
	const perDay = new Map<number, { streams: number; ms: number }>();
	if (!indices.length) return { series, perDay };
	const byBucket = new Map<number, EntitySeriesPoint>();
	for (const i of indices) {
		const day = localDay(ds.ts[i]);
		const b = bucketOfDay(day, bucket);
		const p = byBucket.get(b) ?? { t: b, streams: 0, ms: 0 };
		const d = perDay.get(day) ?? { streams: 0, ms: 0 };
		p.ms += ds.ms[i];
		d.ms += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) {
			p.streams++;
			d.streams++;
		}
		byBucket.set(b, p);
		perDay.set(day, d);
	}
	// Capped in case of a very long history.
	const end = bucketOfDay(localDay(ds.ts[indices[indices.length - 1]]), bucket);
	for (let t = bucketOfDay(localDay(ds.ts[indices[0]]), bucket); t <= end && series.length < 600; t = nextBucket(t, bucket)) {
		series.push(byBucket.get(t) ?? { t, streams: 0, ms: 0 });
	}
	return { series, perDay };
}

/** Share of plays skipped, counting only plays that say (Spotify's extended history), as Insights does. */
function skipRateOf(ds: Dataset, indices: number[]): number | null {
	let detailed = 0;
	let skipped = 0;
	for (const i of indices) {
		if ((ds.flags[i] & FLAG.estimated) !== 0 || ds.platform[i] === UNKNOWN) continue;
		detailed++;
		if (ds.flags[i] & FLAG.skipped) skipped++;
	}
	return detailed ? skipped / detailed : null;
}

/** Everything the detail view shows for one song, artist or album. */
export function entityDetail(ds: Dataset, ref: EntityRef, range?: Range): EntityDetail | null {
	const allRows = entityRows(ds, ref.kind);
	const key = entityKey(ref);
	const all = allRows.find((r) => r.key === key);
	if (!all) return null;
	const byStreams = sortEntities(allRows, "streams").findIndex((r) => r.key === key) + 1;
	const byMs = sortEntities(allRows, "ms").findIndex((r) => r.key === key) + 1;
	const inRange =
		range && (range.from !== undefined || range.to !== undefined)
			? (entityRows(ds, ref.kind, range).find((r) => r.key === key) ?? null)
			: null;

	const belongs = trackMatcher(ds, ref);
	const indices: number[] = [];
	for (let i = 0; i < ds.ts.length; i++) if (belongs(ds.track[i])) indices.push(i);

	const bucket = autoBucket(all.lastTs - all.firstTs);
	const { series, perDay } = playsOverTime(ds, indices, bucket);
	let bestDay: EntityDetail["bestDay"] = null;
	for (const [day, d] of perDay) {
		if (!bestDay || d.streams > bestDay.streams || (d.streams === bestDay.streams && d.ms > bestDay.ms)) bestDay = { t: day, streams: d.streams, ms: d.ms };
	}
	const play = (i: number): EntityPlay => ({
		ts: ds.ts[i],
		ms: ds.ms[i],
		track: ds.track[i],
		skipped: Boolean(ds.flags[i] & FLAG.skipped),
	});

	const songs = ref.kind === "track" ? [] : sortEntities(entityRows(ds, "track").filter((r) => r.ref.kind === "track" && belongs(r.ref.track)), "streams").slice(0, 10);
	const albums =
		ref.kind === "artist"
			? sortEntities(
					entityRows(ds, "album").filter((r) => r.ref.kind === "album" && r.ref.artist === ref.artist),
					"streams",
				).slice(0, 6)
			: [];

	return {
		all,
		inRange,
		rank: { streams: byStreams, ms: byMs, of: allRows.length },
		series,
		bucket,
		songs,
		albums,
		recent: indices.slice(-8).reverse().map(play),
		firstPlay: indices.length ? play(indices[0]) : null,
		bestDay: bestDay ? { ...bestDay, t: dayStart(bestDay.t) } : null,
		skipRate: skipRateOf(ds, indices),
		days: perDay.size,
	};
}

/** Find a song, artist or album by name (for pages that only know the name). */
export function findEntity(ds: Dataset, kind: EntityKind, name: string, artist?: string): EntityRef | null {
	const n = name.trim().toLowerCase();
	const a = artist?.trim().toLowerCase();
	if (kind === "artist") {
		const i = ds.artists.findIndex((x) => x.toLowerCase() === n);
		return i >= 0 ? { kind: "artist", artist: i } : null;
	}
	const artistIdx = a ? ds.artists.findIndex((x) => x.toLowerCase() === a) : -1;
	// An artist you've never played can't have a song or album in your history, even if
	// another artist has one with the same name.
	if (a && artistIdx < 0) return null;
	if (kind === "album") {
		const al = ds.albums.findIndex((x) => x.toLowerCase() === n);
		if (al < 0) return null;
		const t = ds.tracks.find((m) => m.al === al && (artistIdx < 0 || m.a === artistIdx));
		return t ? { kind: "album", album: al, artist: t.a } : null;
	}
	const t = ds.tracks.findIndex((m) => m.n.toLowerCase() === n && (artistIdx < 0 || m.a === artistIdx));
	return t >= 0 ? { kind: "track", track: t } : null;
}

/** A song from Spotify (by its link, else by name and artist) in your listening history. */
export function findTrack(ds: Dataset, uri: string | null, name: string, artist?: string): EntityRef | null {
	if (uri) {
		const i = ds.tracks.findIndex((m) => m.u === uri);
		if (i >= 0) return { kind: "track", track: i };
	}
	return findEntity(ds, "track", name, artist);
}

export interface GenreShare {
	name: string;
	/** Listening time of the artists tagged with it. */
	ms: number;
	streams: number;
	/** How many of those artists. */
	artists: number;
	/** Share of the listening time of artists with any genre (0-1). */
	share: number;
}

/**
 * Your genres, weighted by how much you listened to each artist (Spotify tags artists, not
 * songs). Artists without genre data are left out of the shares.
 */
export function genreShares(artists: EntityRow[], genresByName: Map<string, string[]>, limit = 15): { genres: GenreShare[]; coveredMs: number; totalMs: number } {
	const map = new Map<string, GenreShare>();
	let coveredMs = 0;
	let totalMs = 0;
	for (const a of artists) {
		totalMs += a.ms;
		const genres = genresByName.get(a.name);
		if (!genres?.length) continue;
		coveredMs += a.ms;
		for (const g of new Set(genres.map((x) => x.trim().toLowerCase()).filter(Boolean))) {
			const row = map.get(g) ?? { name: g, ms: 0, streams: 0, artists: 0, share: 0 };
			row.ms += a.ms;
			row.streams += a.streams;
			row.artists++;
			map.set(g, row);
		}
	}
	const genres = [...map.values()]
		.sort((x, y) => y.ms - x.ms || y.artists - x.artists || x.name.localeCompare(y.name))
		.slice(0, limit)
		.map((g) => ({ ...g, share: coveredMs ? g.ms / coveredMs : 0 }));
	return { genres, coveredMs, totalMs };
}

