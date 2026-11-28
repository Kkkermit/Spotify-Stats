/**
 * Analytics over a listening-history Dataset. All functions are pure and run as single
 * passes over typed arrays, so full-lifetime stats on 200k+ plays take milliseconds.
 * Times are bucketed in the user's local time zone.
 */
import { FLAG, rangeIndices, UNKNOWN, type Dataset } from "../history/dataset";

export interface Range {
	from?: number;
	to?: number;
}

/** A play counts as a "stream" at 30 s, matching Spotify's own threshold. */
export const STREAM_MS = 30_000;

const DAY = 86_400_000;

export function dayKey(t: number): number {
	const d = new Date(t);
	return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

function dayKeyToDate(key: number): Date {
	return new Date(Math.floor(key / 10000), Math.floor((key % 10000) / 100) - 1, key % 100);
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
	shuffleRate: number | null;
	offlineRate: number | null;
	longestStreak: { days: number; start: number | null; end: number | null };
	currentStreak: number;
	estimatedShare: number;
}

export function summary(ds: Dataset, range: Range = {}, now = Date.now()): Summary {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const tracks = new Set<number>();
	const artists = new Set<number>();
	const albums = new Set<number>();
	const days = new Set<number>();
	let totalMs = 0;
	let streams = 0;
	let skips = 0;
	let shuffles = 0;
	let offline = 0;
	let detailed = 0;
	let estimated = 0;
	for (let i = s; i < e; i++) {
		const ms = ds.ms[i];
		const t = ds.track[i];
		const f = ds.flags[i];
		totalMs += ms;
		if (ms >= STREAM_MS) streams++;
		tracks.add(t);
		const meta = ds.tracks[t];
		artists.add(meta.a);
		albums.add(meta.al);
		days.add(dayKey(ds.ts[i]));
		if (f & FLAG.estimated) estimated++;
		else if (ds.platform[i] !== UNKNOWN) {
			detailed++;
			if (f & FLAG.skipped) skips++;
			if (f & FLAG.shuffle) shuffles++;
			if (f & FLAG.offline) offline++;
		}
	}
	const plays = e - s;
	const sortedDays = [...days].sort((a, b) => a - b).map((k) => dayKeyToDate(k).getTime());
	let longest = { days: 0, start: null as number | null, end: null as number | null };
	let run = 0;
	let runStart = 0;
	for (let i = 0; i < sortedDays.length; i++) {
		if (i > 0 && Math.round((sortedDays[i] - sortedDays[i - 1]) / DAY) === 1) run++;
		else {
			run = 1;
			runStart = sortedDays[i];
		}
		if (run > longest.days) longest = { days: run, start: runStart, end: sortedDays[i] };
	}
	let current = 0;
	if (sortedDays.length) {
		const today = dayKeyToDate(dayKey(now)).getTime();
		const last = sortedDays[sortedDays.length - 1];
		if (Math.round((today - last) / DAY) <= 1) {
			current = 1;
			for (let i = sortedDays.length - 1; i > 0; i--) {
				if (Math.round((sortedDays[i] - sortedDays[i - 1]) / DAY) === 1) current++;
				else break;
			}
		}
	}
	return {
		totalMs,
		plays,
		streams,
		uniqueTracks: tracks.size,
		uniqueArtists: artists.size,
		uniqueAlbums: albums.size,
		activeDays: days.size,
		avgMsPerActiveDay: days.size ? totalMs / days.size : 0,
		firstTs: plays ? ds.ts[s] : null,
		lastTs: plays ? ds.ts[e - 1] : null,
		skipRate: detailed ? skips / detailed : null,
		shuffleRate: detailed ? shuffles / detailed : null,
		offlineRate: detailed ? offline / detailed : null,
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

export function trackTotals(ds: Dataset, range: Range = {}): RankedTrack[] {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const ms = new Map<number, RankedTrack>();
	for (let i = s; i < e; i++) {
		const t = ds.track[i];
		let row = ms.get(t);
		if (!row) {
			const meta = ds.tracks[t];
			row = {
				index: t,
				name: meta.n,
				artist: ds.artists[meta.a],
				album: ds.albums[meta.al],
				uri: meta.u,
				ms: 0,
				plays: 0,
				firstTs: ds.ts[i],
				lastTs: ds.ts[i],
			};
			ms.set(t, row);
		}
		row.ms += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) row.plays++;
		row.lastTs = ds.ts[i];
	}
	return [...ms.values()];
}

export function topTracks(ds: Dataset, range: Range = {}, by: RankBy = "ms", limit = 50): RankedTrack[] {
	return sortBy(trackTotals(ds, range), by).slice(0, limit);
}

function groupNames(ds: Dataset, range: Range, key: "a" | "al"): RankedName[] {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const map = new Map<number, RankedName & { trackSet: Set<number> }>();
	const names = key === "a" ? ds.artists : ds.albums;
	for (let i = s; i < e; i++) {
		const t = ds.track[i];
		const k = ds.tracks[t][key];
		let row = map.get(k);
		if (!row) {
			row = { name: names[k], ms: 0, plays: 0, tracks: 0, firstTs: ds.ts[i], lastTs: ds.ts[i], trackSet: new Set() };
			map.set(k, row);
		}
		row.ms += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) row.plays++;
		row.trackSet.add(t);
		row.lastTs = ds.ts[i];
	}
	return [...map.values()].map(({ trackSet, ...rest }) => ({ ...rest, tracks: trackSet.size }));
}

export function topArtists(ds: Dataset, range: Range = {}, by: RankBy = "ms", limit = 50): RankedName[] {
	return sortBy(groupNames(ds, range, "a"), by).slice(0, limit);
}

export function topAlbums(ds: Dataset, range: Range = {}, by: RankBy = "ms", limit = 50): RankedName[] {
	return sortBy(
		groupNames(ds, range, "al").filter((a) => a.name !== "Unknown album"),
		by,
	).slice(0, limit);
}

export type Bucket = "day" | "week" | "month" | "year";

function bucketStart(t: number, bucket: Bucket): number {
	const d = new Date(t);
	if (bucket === "year") return new Date(d.getFullYear(), 0, 1).getTime();
	if (bucket === "month") return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
	const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
	if (bucket === "week") {
		const offset = (day.getDay() + 6) % 7; // Monday start
		day.setDate(day.getDate() - offset);
	}
	return day.getTime();
}

function nextBucket(t: number, bucket: Bucket): number {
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
	for (let i = s; i < e; i++) {
		const b = bucketStart(ds.ts[i], bucket);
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
	for (let i = s; i < e; i++) {
		const d = new Date(ds.ts[i] - ds.ms[i] / 2);
		grid[(d.getDay() + 6) % 7][d.getHours()] += ds.ms[i];
	}
	return grid;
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
	const firstArtist = new Map<number, number>();
	const firstTrack = new Map<number, number>();
	for (let i = 0; i < ds.ts.length; i++) {
		const t = ds.track[i];
		if (!firstTrack.has(t)) firstTrack.set(t, ds.ts[i]);
		const a = ds.tracks[t].a;
		if (!firstArtist.has(a)) firstArtist.set(a, ds.ts[i]);
	}
	const months = new Map<number, DiscoveryPoint>();
	const inRange = (ts: number) => (range.from === undefined || ts >= range.from) && (range.to === undefined || ts < range.to);
	const bump = (ts: number, key: "newArtists" | "newTracks") => {
		if (!inRange(ts)) return;
		const b = bucketStart(ts, "month");
		const p = months.get(b) ?? { t: b, newArtists: 0, newTracks: 0 };
		p[key]++;
		months.set(b, p);
	};
	firstArtist.forEach((ts) => bump(ts, "newArtists"));
	firstTrack.forEach((ts) => bump(ts, "newTracks"));
	return [...months.values()].sort((a, b) => a.t - b.t);
}

export interface Records {
	biggestDay: { date: number; ms: number } | null;
	longestSession: { start: number; end: number; ms: number; plays: number } | null;
	obsession: { name: string; artist: string; date: number; plays: number } | null;
	sessions: number;
	avgSessionMs: number;
}

/** Sessions are runs of plays with gaps under 30 minutes. */
export function records(ds: Dataset, range: Range = {}): Records {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	if (e <= s) return { biggestDay: null, longestSession: null, obsession: null, sessions: 0, avgSessionMs: 0 };
	const dayMs = new Map<number, number>();
	const dayTrack = new Map<string, number>();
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
		const dk = dayKey(ts);
		dayMs.set(dk, (dayMs.get(dk) ?? 0) + ms);
		if (ms >= STREAM_MS) {
			const key = `${dk}:${ds.track[i]}`;
			dayTrack.set(key, (dayTrack.get(key) ?? 0) + 1);
		}
	}
	closeSession(prevEnd);
	let biggest: Records["biggestDay"] = null;
	dayMs.forEach((ms, dk) => {
		if (!biggest || ms > biggest.ms) biggest = { date: dayKeyToDate(dk).getTime(), ms };
	});
	let obsession: Records["obsession"] = null;
	dayTrack.forEach((plays, key) => {
		if (!obsession || plays > obsession.plays) {
			const [dk, t] = key.split(":").map(Number);
			obsession = { name: ds.tracks[t].n, artist: ds.artists[ds.tracks[t].a], date: dayKeyToDate(dk).getTime(), plays };
		}
	});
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
	for (let i = 0; i < ds.ts.length; i++) {
		if (ds.tracks[ds.track[i]].a !== artistIdx) continue;
		const b = bucketStart(ds.ts[i], "month");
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
	for (const y of years(ds).map((r) => r.year).reverse()) {
		presets.push({ id: `y${y}`, label: String(y), range: { from: new Date(y, 0, 1).getTime(), to: new Date(y + 1, 0, 1).getTime() } });
	}
	return presets;
}
