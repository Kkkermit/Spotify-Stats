/**
 * Analytics over a listening-history Dataset. All functions are pure and run as single
 * passes over typed arrays, so full-lifetime stats on 200k+ plays take milliseconds.
 * Times are bucketed in the user's local time zone.
 */
import { FLAG, rangeIndices, UNKNOWN, UNKNOWN_ALBUM, type Dataset, type ShowKind } from "../history/dataset";

export interface Range {
	from?: number;
	to?: number;
}

/** A play counts as a "stream" at 30 s, matching Spotify's own threshold. */
export const STREAM_MS = 30_000;

const DAY = 86_400_000;

/** Every time zone offset, and every change of one, is a multiple of 15 minutes. */
const SLOT = 15 * 60_000;

/** Weekday of a local day number, Monday = 0 (1970-01-01 was a Thursday). */
const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;

/** Local calendar day number (days since 1970-01-01 in the user's time zone), DST-correct. */
export function localDay(t: number): number {
	return Math.floor((t - new Date(t).getTimezoneOffset() * 60_000) / DAY);
}

const dayStartCache = new Map<number, number>();
/** Local midnight (epoch ms) of a local day number. */
export function dayStart(day: number): number {
	let v = dayStartCache.get(day);
	if (v === undefined) {
		const d = new Date(day * DAY);
		v = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
		if (dayStartCache.size > 50_000) dayStartCache.clear();
		dayStartCache.set(day, v);
	}
	return v;
}

interface LocalColumns {
	day: Int32Array;
	hour: Uint8Array;
	/** Monday = 0 */
	weekday: Uint8Array;
}

const columnCache = new WeakMap<Dataset, LocalColumns>();

/**
 * Local day/hour/weekday of every play, computed once per dataset. The time zone offset is
 * looked up once per 15-minute slot, so this is one cheap pass even for 300k+ plays, and
 * every analysis after it avoids creating Date objects entirely.
 */
function localColumns(ds: Dataset): LocalColumns {
	const cached = columnCache.get(ds);
	if (cached) return cached;
	const n = ds.ts.length;
	const day = new Int32Array(n);
	const hour = new Uint8Array(n);
	const weekday = new Uint8Array(n);
	let lastSlot = Number.NaN;
	let offset = 0;
	for (let i = 0; i < n; i++) {
		const t = ds.ts[i];
		const slot = Math.floor(t / SLOT);
		if (slot !== lastSlot) {
			offset = new Date(t).getTimezoneOffset() * 60_000;
			lastSlot = slot;
		}
		const local = t - offset;
		const d = Math.floor(local / DAY);
		day[i] = d;
		hour[i] = Math.floor((local - d * DAY) / 3_600_000);
		weekday[i] = weekdayOf(d);
	}
	const cols = { day, hour, weekday };
	columnCache.set(ds, cols);
	return cols;
}

export interface Summary {
	totalMs: number;
	plays: number;
	streams: number;
	uniqueTracks: number;
	uniqueArtists: number;
	uniqueAlbums: number;
	activeDays: number;
	avgMsPerActiveDay: number;
	firstTs: number | null;
	lastTs: number | null;
	skipRate: number | null;
	longestStreak: { days: number; start: number | null; end: number | null };
	currentStreak: number;
	estimatedShare: number;
}

export function summary(ds: Dataset, range: Range = {}, now = Date.now()): Summary {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const cols = localColumns(ds);
	// Typed-array marks are far cheaper than Sets for 100k+ plays.
	const seenTrack = new Uint8Array(ds.tracks.length);
	const seenArtist = new Uint8Array(ds.artists.length);
	const seenAlbum = new Uint8Array(ds.albums.length);
	const unknownAlbum = ds.albums.indexOf(UNKNOWN_ALBUM);
	let uniqueTracks = 0;
	let uniqueArtists = 0;
	let uniqueAlbums = 0;
	const days: number[] = [];
	let totalMs = 0;
	let streams = 0;
	let skips = 0;
	let detailed = 0;
	let estimated = 0;
	for (let i = s; i < e; i++) {
		const ms = ds.ms[i];
		const t = ds.track[i];
		const f = ds.flags[i];
		totalMs += ms;
		if (ms >= STREAM_MS) streams++;
		if (!seenTrack[t]) {
			seenTrack[t] = 1;
			uniqueTracks++;
			const meta = ds.tracks[t];
			if (!seenArtist[meta.a]) {
				seenArtist[meta.a] = 1;
				uniqueArtists++;
			}
			if (!seenAlbum[meta.al]) {
				seenAlbum[meta.al] = 1;
				if (meta.al !== unknownAlbum) uniqueAlbums++;
			}
		}
		// Plays are time-sorted, so local days arrive in order: collect each once.
		const day = cols.day[i];
		if (days.length === 0 || days[days.length - 1] !== day) days.push(day);
		if (f & FLAG.estimated) estimated++;
		else if (ds.platform[i] !== UNKNOWN) {
			detailed++;
			if (f & FLAG.skipped) skips++;
		}
	}
	const plays = e - s;
	let longest: Summary["longestStreak"] = { days: 0, start: null, end: null };
	let run = 0;
	let runStart = 0;
	for (let i = 0; i < days.length; i++) {
		if (i > 0 && days[i] - days[i - 1] === 1) run++;
		else {
			run = 1;
			runStart = days[i];
		}
		if (run > longest.days) longest = { days: run, start: dayStart(runStart), end: dayStart(days[i]) };
	}
	// A streak is still current if the last listen was today or yesterday.
	let current = 0;
	if (days.length && localDay(now) - days[days.length - 1] <= 1) {
		current = 1;
		for (let i = days.length - 1; i > 0 && days[i] - days[i - 1] === 1; i--) current++;
	}
	return {
		totalMs,
		plays,
		streams,
		uniqueTracks,
		uniqueArtists,
		uniqueAlbums,
		activeDays: days.length,
		avgMsPerActiveDay: days.length ? totalMs / days.length : 0,
		firstTs: plays ? ds.ts[s] : null,
		lastTs: plays ? ds.ts[e - 1] : null,
		skipRate: detailed ? skips / detailed : null,
		longestStreak: longest,
		currentStreak: current,
		estimatedShare: plays ? estimated / plays : 0,
	};
}

export type RankBy = "ms" | "plays";

export interface RankedTrack {
	index: number;
	name: string;
	artist: string;
	album: string;
	uri: string | null;
	ms: number;
	plays: number;
	firstTs: number;
	lastTs: number;
}

export interface RankedName {
	name: string;
	ms: number;
	plays: number;
	tracks: number;
	firstTs: number;
	lastTs: number;
}

function sortBy<T extends { ms: number; plays: number }>(items: T[], by: RankBy): T[] {
	return items.sort((a, b) => (by === "ms" ? b.ms - a.ms || b.plays - a.plays : b.plays - a.plays || b.ms - a.ms));
}

function trackTotals(ds: Dataset, range: Range = {}): RankedTrack[] {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const n = ds.tracks.length;
	const ms = new Float64Array(n);
	const plays = new Uint32Array(n);
	const first = new Float64Array(n);
	const last = new Float64Array(n);
	for (let i = s; i < e; i++) {
		const t = ds.track[i];
		if (ms[t] === 0 && plays[t] === 0 && first[t] === 0) first[t] = ds.ts[i];
		ms[t] += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) plays[t]++;
		last[t] = ds.ts[i];
	}
	const out: RankedTrack[] = [];
	for (let t = 0; t < n; t++) {
		if (!last[t]) continue;
		const meta = ds.tracks[t];
		out.push({ index: t, name: meta.n, artist: ds.artists[meta.a], album: ds.albums[meta.al], uri: meta.u, ms: ms[t], plays: plays[t], firstTs: first[t], lastTs: last[t] });
	}
	return out;
}

export function topTracks(ds: Dataset, range: Range = {}, by: RankBy = "ms", limit = 50): RankedTrack[] {
	return sortBy(trackTotals(ds, range), by).slice(0, limit);
}

function groupNames(ds: Dataset, range: Range, key: "a" | "al"): RankedName[] {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const names = key === "a" ? ds.artists : ds.albums;
	const n = names.length;
	const ms = new Float64Array(n);
	const plays = new Uint32Array(n);
	const tracks = new Uint32Array(n);
	const first = new Float64Array(n);
	const last = new Float64Array(n);
	const trackSeen = new Uint8Array(ds.tracks.length);
	for (let i = s; i < e; i++) {
		const t = ds.track[i];
		const k = ds.tracks[t][key];
		if (!last[k]) first[k] = ds.ts[i];
		ms[k] += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) plays[k]++;
		if (!trackSeen[t]) {
			trackSeen[t] = 1;
			tracks[k]++;
		}
		last[k] = ds.ts[i];
	}
	const out: RankedName[] = [];
	for (let k = 0; k < n; k++) {
		if (last[k]) out.push({ name: names[k], ms: ms[k], plays: plays[k], tracks: tracks[k], firstTs: first[k], lastTs: last[k] });
	}
	return out;
}

export function topArtists(ds: Dataset, range: Range = {}, by: RankBy = "ms", limit = 50): RankedName[] {
	return sortBy(groupNames(ds, range, "a"), by).slice(0, limit);
}

export type Bucket = "day" | "week" | "month" | "year";

/** Start (local midnight) of the bucket containing local day `day`. */
export function bucketOfDay(day: number, bucket: Bucket): number {
	if (bucket === "day") return dayStart(day);
	if (bucket === "week") return dayStart(day - weekdayOf(day));
	const d = new Date(dayStart(day));
	return bucket === "month" ? new Date(d.getFullYear(), d.getMonth(), 1).getTime() : new Date(d.getFullYear(), 0, 1).getTime();
}

function bucketStart(t: number, bucket: Bucket): number {
	return bucketOfDay(localDay(t), bucket);
}

export function nextBucket(t: number, bucket: Bucket): number {
	const d = new Date(t);
	if (bucket === "year") return new Date(d.getFullYear() + 1, 0, 1).getTime();
	if (bucket === "month") return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (bucket === "week" ? 7 : 1)).getTime();
}

export interface SeriesPoint {
	t: number;
	ms: number;
	plays: number;
}

/** Listening time per bucket, with empty buckets filled so gaps read as zero. */
export function timeSeries(ds: Dataset, range: Range = {}, bucket: Bucket = "month"): SeriesPoint[] {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	if (e <= s) return [];
	const totals = new Map<number, SeriesPoint>();
	const cols = localColumns(ds);
	let lastDay = Number.NaN;
	let b = 0;
	for (let i = s; i < e; i++) {
		if (cols.day[i] !== lastDay) {
			lastDay = cols.day[i];
			b = bucketOfDay(lastDay, bucket);
		}
		let p = totals.get(b);
		if (!p) {
			p = { t: b, ms: 0, plays: 0 };
			totals.set(b, p);
		}
		p.ms += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) p.plays++;
	}
	const out: SeriesPoint[] = [];
	const end = bucketStart(ds.ts[e - 1], bucket);
	for (let t = bucketStart(ds.ts[s], bucket); t <= end; t = nextBucket(t, bucket)) {
		out.push(totals.get(t) ?? { t, ms: 0, plays: 0 });
		if (out.length > 5000) break;
	}
	return out;
}

/** Pick a bucket size that gives a readable number of points for the span. */
export function autoBucket(spanMs: number): Bucket {
	if (spanMs <= 45 * DAY) return "day";
	if (spanMs <= 400 * DAY) return "week";
	if (spanMs <= 8 * 365 * DAY) return "month";
	return "year";
}

/** 7 x 24 grid of listening ms. Row 0 = Monday. */
export function heatmap(ds: Dataset, range: Range = {}): number[][] {
	const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const cols = localColumns(ds);
	for (let i = s; i < e; i++) grid[cols.weekday[i]][cols.hour[i]] += ds.ms[i];
	return grid;
}

export interface HeatmapDetail {
	/** 7 x 24 listening ms, row 0 = Monday. */
	ms: number[][];
	/** 7 x 24 play counts. */
	plays: number[][];
	/** How many of each weekday the range covers (for per-day averages). */
	weekdayCount: number[];
}

/** The weekday x hour grid with play counts too. */
export function heatmapDetail(ds: Dataset, range: Range = {}): HeatmapDetail {
	const ms = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
	const plays = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
	const weekdayCount = new Array<number>(7).fill(0);
	const [s, e] = rangeIndices(ds, range.from, range.to);
	if (e <= s) return { ms, plays, weekdayCount };
	const cols = localColumns(ds);
	for (let i = s; i < e; i++) {
		ms[cols.weekday[i]][cols.hour[i]] += ds.ms[i];
		plays[cols.weekday[i]][cols.hour[i]]++;
	}
	const first = cols.day[s];
	const last = cols.day[e - 1];
	for (let d = first; d <= last && d - first < 7; d++) weekdayCount[weekdayOf(d)] = Math.floor((last - d) / 7) + 1;
	return { ms, plays, weekdayCount };
}

export interface CalendarDays {
	/** Local day number of index 0. */
	firstDay: number;
	/** Listening ms per day, from firstDay. */
	ms: Float64Array;
	plays: Uint32Array;
}

/** Listening per calendar day (local time) across the range. */
export function calendarDays(ds: Dataset, range: Range = {}): CalendarDays | null {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	if (e <= s) return null;
	const cols = localColumns(ds);
	const firstDay = range.from !== undefined ? localDay(range.from) : cols.day[s];
	const lastDay = range.to !== undefined ? Math.max(localDay(range.to - 1), cols.day[e - 1]) : cols.day[e - 1];
	const n = Math.max(1, lastDay - firstDay + 1);
	const ms = new Float64Array(n);
	const plays = new Uint32Array(n);
	for (let i = s; i < e; i++) {
		const k = cols.day[i] - firstDay;
		if (k < 0 || k >= n) continue;
		ms[k] += ds.ms[i];
		plays[k]++;
	}
	return { firstDay, ms, plays };
}

export function hourly(ds: Dataset, range: Range = {}): number[] {
	return heatmap(ds, range).reduce((acc, row) => acc.map((v, h) => v + row[h]), new Array<number>(24).fill(0));
}

export function weekdays(ds: Dataset, range: Range = {}): number[] {
	return heatmap(ds, range).map((row) => row.reduce((a, b) => a + b, 0));
}

export interface Share {
	name: string;
	ms: number;
	plays: number;
}

function shareBy(ds: Dataset, range: Range, column: Uint8Array, names: string[]): Share[] {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const ms = new Float64Array(256);
	const plays = new Uint32Array(256);
	for (let i = s; i < e; i++) {
		ms[column[i]] += ds.ms[i];
		plays[column[i]]++;
	}
	const out: Share[] = [];
	names.forEach((name, i) => {
		if (plays[i]) out.push({ name, ms: ms[i], plays: plays[i] });
	});
	return out.sort((a, b) => b.ms - a.ms);
}

export function platforms(ds: Dataset, range: Range = {}): Share[] {
	return shareBy(ds, range, ds.platform, ds.platforms);
}

export function countries(ds: Dataset, range: Range = {}): Share[] {
	return shareBy(ds, range, ds.country, ds.countries);
}

/** Tracks you've only played once in the range (the long tail). */
export function leastPlayed(ds: Dataset, range: Range = {}, limit = 30): RankedTrack[] {
	return trackTotals(ds, range)
		.filter((t) => t.plays <= 1)
		.sort((a, b) => b.lastTs - a.lastTs)
		.slice(0, limit);
}

export function oneHitArtistsCount(ds: Dataset, range: Range = {}): number {
	return groupNames(ds, range, "a").filter((a) => a.plays <= 1).length;
}

/** Former favourites: high all-time listening, not played for `quietDays`. */
export function forgottenFavourites(ds: Dataset, now = Date.now(), quietDays = 120, limit = 20): RankedTrack[] {
	const cutoff = now - quietDays * DAY;
	return topTracks(ds, {}, "plays", 400)
		.filter((t) => t.lastTs < cutoff && t.plays >= 5)
		.slice(0, limit);
}

export interface SkipRow {
	name: string;
	artist: string;
	plays: number;
	skips: number;
	rate: number;
}

export function mostSkipped(ds: Dataset, range: Range = {}, minPlays = 4, limit = 15): SkipRow[] {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const map = new Map<number, { plays: number; skips: number }>();
	for (let i = s; i < e; i++) {
		if (ds.flags[i] & FLAG.estimated) continue;
		const row = map.get(ds.track[i]) ?? { plays: 0, skips: 0 };
		row.plays++;
		if (ds.flags[i] & FLAG.skipped) row.skips++;
		map.set(ds.track[i], row);
	}
	return [...map.entries()]
		.filter(([, r]) => r.plays >= minPlays && r.skips > 0)
		.map(([t, r]) => ({ name: ds.tracks[t].n, artist: ds.artists[ds.tracks[t].a], plays: r.plays, skips: r.skips, rate: r.skips / r.plays }))
		.sort((a, b) => b.rate - a.rate || b.skips - a.skips)
		.slice(0, limit);
}

export interface DiscoveryPoint {
	t: number;
	newArtists: number;
	newTracks: number;
}

/** New artists and tracks heard for the first time, per month. */
export function discovery(ds: Dataset, range: Range = {}): DiscoveryPoint[] {
	const cols = localColumns(ds);
	const trackSeen = new Uint8Array(ds.tracks.length);
	const artistSeen = new Uint8Array(ds.artists.length);
	const months = new Map<number, DiscoveryPoint>();
	let lastDay = Number.NaN;
	let point: DiscoveryPoint | null = null;
	for (let i = 0; i < ds.ts.length; i++) {
		const t = ds.track[i];
		const newTrack = !trackSeen[t];
		const a = ds.tracks[t].a;
		const newArtist = !artistSeen[a];
		if (!newTrack && !newArtist) continue;
		trackSeen[t] = 1;
		artistSeen[a] = 1;
		const ts = ds.ts[i];
		if ((range.from !== undefined && ts < range.from) || (range.to !== undefined && ts >= range.to)) continue;
		if (cols.day[i] !== lastDay || !point) {
			lastDay = cols.day[i];
			const b = bucketOfDay(lastDay, "month");
			point = months.get(b) ?? { t: b, newArtists: 0, newTracks: 0 };
			months.set(b, point);
		}
		if (newTrack) point.newTracks++;
		if (newArtist) point.newArtists++;
	}
	return [...months.values()].sort((a, b) => a.t - b.t);
}

export interface Records {
	biggestDay: { date: number; ms: number } | null;
	longestSession: { start: number; end: number; ms: number; plays: number } | null;
	obsession: { name: string; artist: string; date: number; plays: number } | null;
	sessions: number;
	avgSessionMs: number;
}

/**
 * Records in the range: the biggest day, the longest session, the song streamed most in one day,
 * and how many sessions there were and their average length. A session is a run of plays with
 * gaps under 30 minutes.
 */
export function records(ds: Dataset, range: Range = {}): Records {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	if (e <= s) return { biggestDay: null, longestSession: null, obsession: null, sessions: 0, avgSessionMs: 0 };
	const cols = localColumns(ds);
	let longest: Records["longestSession"] = null;
	let sessionStart = ds.ts[s] - ds.ms[s];
	let sessionMs = 0;
	let sessionPlays = 0;
	let sessions = 0;
	let sessionTotal = 0;
	let prevEnd = ds.ts[s];
	const closeSession = (end: number) => {
		sessions++;
		sessionTotal += sessionMs;
		if (!longest || sessionMs > longest.ms) longest = { start: sessionStart, end, ms: sessionMs, plays: sessionPlays };
	};
	// Plays are time-sorted, so each local day is one contiguous run: total it, and count
	// per-track plays in a small map that is reset every day.
	let biggest: Records["biggestDay"] = null;
	let obsession: Records["obsession"] = null;
	let day = cols.day[s];
	let dayTotal = 0;
	let perTrack = new Map<number, number>();
	const closeDay = () => {
		if (!biggest || dayTotal > biggest.ms) biggest = { date: dayStart(day), ms: dayTotal };
		perTrack.forEach((plays, t) => {
			if (!obsession || plays > obsession.plays) obsession = { name: ds.tracks[t].n, artist: ds.artists[ds.tracks[t].a], date: dayStart(day), plays };
		});
	};
	for (let i = s; i < e; i++) {
		const ts = ds.ts[i];
		const ms = ds.ms[i];
		const startOfPlay = ts - ms;
		if (i > s && startOfPlay - prevEnd > 30 * 60_000) {
			closeSession(prevEnd);
			sessionStart = startOfPlay;
			sessionMs = 0;
			sessionPlays = 0;
		}
		sessionMs += ms;
		sessionPlays++;
		prevEnd = ts;
		if (cols.day[i] !== day) {
			closeDay();
			day = cols.day[i];
			dayTotal = 0;
			perTrack = new Map();
		}
		dayTotal += ms;
		if (ms >= STREAM_MS) perTrack.set(ds.track[i], (perTrack.get(ds.track[i]) ?? 0) + 1);
	}
	closeSession(prevEnd);
	closeDay();
	return { biggestDay: biggest, longestSession: longest, obsession, sessions, avgSessionMs: sessions ? sessionTotal / sessions : 0 };
}

export interface YearRow {
	year: number;
	ms: number;
	plays: number;
}

export function years(ds: Dataset): YearRow[] {
	return timeSeries(ds, {}, "year").map((p) => ({ year: new Date(p.t).getFullYear(), ms: p.ms, plays: p.plays }));
}

export interface ArtistHistory {
	ms: number;
	plays: number;
	firstTs: number | null;
	lastTs: number | null;
	tracks: RankedTrack[];
	series: SeriesPoint[];
	rank: number | null;
}

/** Everything the history says about one artist (matched by name, case-insensitive). */
export function artistHistory(ds: Dataset, artistName: string): ArtistHistory | null {
	const target = artistName.trim().toLowerCase();
	const artistIdx = ds.artists.findIndex((a) => a.toLowerCase() === target);
	if (artistIdx < 0) return null;
	const rows = trackTotals(ds).filter((t) => ds.tracks[t.index].a === artistIdx);
	const ms = rows.reduce((n, r) => n + r.ms, 0);
	const plays = rows.reduce((n, r) => n + r.plays, 0);
	const monthly = new Map<number, SeriesPoint>();
	const { day } = localColumns(ds);
	for (let i = 0; i < ds.ts.length; i++) {
		if (ds.tracks[ds.track[i]].a !== artistIdx) continue;
		const b = bucketOfDay(day[i], "month");
		const p = monthly.get(b) ?? { t: b, ms: 0, plays: 0 };
		p.ms += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) p.plays++;
		monthly.set(b, p);
	}
	const ranking = topArtists(ds, {}, "ms", 1000);
	const rank = ranking.findIndex((a) => a.name.toLowerCase() === target);
	return {
		ms,
		plays,
		firstTs: rows.length ? Math.min(...rows.map((r) => r.firstTs)) : null,
		lastTs: rows.length ? Math.max(...rows.map((r) => r.lastTs)) : null,
		tracks: sortBy(rows, "ms").slice(0, 10),
		series: [...monthly.values()].sort((a, b) => a.t - b.t),
		rank: rank >= 0 ? rank + 1 : null,
	};
}

export interface RangePreset {
	id: string;
	label: string;
	range: Range;
}

/** Date-range presets for the Insights filter row, based on the data's actual span. */
export function rangePresets(ds: Dataset, now = Date.now()): RangePreset[] {
	const presets: RangePreset[] = [
		{ id: "all", label: "All time", range: {} },
		{ id: "30d", label: "Last 30 days", range: { from: now - 30 * DAY } },
		{ id: "90d", label: "Last 90 days", range: { from: now - 90 * DAY } },
		{ id: "12m", label: "Last 12 months", range: { from: now - 365 * DAY } },
	];
	const all = new Set(years(ds).map((r) => r.year));
	// Years with only podcasts or audiobooks get a preset too (the log is sorted: one Date per year).
	let nextYear = Number.NEGATIVE_INFINITY;
	for (const [minute] of ds.podcasts?.plays ?? []) {
		const t = minute * 60_000;
		if (t < nextYear) continue;
		const y = new Date(t).getFullYear();
		all.add(y);
		nextYear = new Date(y + 1, 0, 1).getTime();
	}
	for (const y of [...all].sort((a, b) => b - a)) {
		presets.push({ id: `y${y}`, label: String(y), range: { from: new Date(y, 0, 1).getTime(), to: new Date(y + 1, 0, 1).getTime() } });
	}
	return presets;
}

interface ShowRow {
	name: string;
	kind: ShowKind;
	ms: number;
	plays: number;
	firstTs: number;
	lastTs: number;
}

export interface PodcastSummary {
	ms: number;
	plays: number;
	shows: ShowRow[];
	podcastMs: number;
	audiobookMs: number;
}

/** Podcast and audiobook listening in the range, per show (from the per-show log). */
export function podcastSummary(ds: Dataset, range: Range = {}): PodcastSummary | null {
	const log = ds.podcasts;
	if (!log?.plays.length) return null;
	const from = range.from ?? Number.NEGATIVE_INFINITY;
	const to = range.to ?? Number.POSITIVE_INFINITY;
	const rows = new Map<number, ShowRow>();
	let ms = 0;
	let plays = 0;
	let podcastMs = 0;
	let audiobookMs = 0;
	for (const [minute, played, show] of log.plays) {
		const t = minute * 60_000;
		if (t < from || t >= to) continue;
		const meta = log.shows[show];
		if (!meta) continue;
		let r = rows.get(show);
		if (!r) {
			r = { name: meta.n, kind: meta.k, ms: 0, plays: 0, firstTs: t, lastTs: t };
			rows.set(show, r);
		}
		r.ms += played;
		r.plays++;
		r.lastTs = t;
		ms += played;
		plays++;
		if (meta.k === "audiobook") audiobookMs += played;
		else podcastMs += played;
	}
	if (!plays) return null;
	return { ms, plays, shows: [...rows.values()].sort((a, b) => b.ms - a.ms), podcastMs, audiobookMs };
}
