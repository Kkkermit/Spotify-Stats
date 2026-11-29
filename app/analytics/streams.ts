/**
 * Streams over a time window: the presets on the Streams page (24 hours ... 1 year), custom
 * date ranges, and chart buckets that always cover the whole window (so "last 24 hours"
 * shows 24 hourly bars even when some are empty). Times are the user's local time.
 */
import { FLAG, rangeIndices, type Dataset } from "../history/dataset";
import { STREAM_MS } from "./history";

export type StreamRangeId = "24h" | "1w" | "1m" | "6m" | "1y" | "all" | "custom";
export type StreamBucket = "hour" | "day" | "week" | "month";

export const STREAM_RANGES: { id: StreamRangeId; label: string; short: string }[] = [
	{ id: "24h", label: "Last 24 hours", short: "24 hours" },
	{ id: "1w", label: "Last week", short: "1 week" },
	{ id: "1m", label: "Last month", short: "1 month" },
	{ id: "6m", label: "Last 6 months", short: "6 months" },
	{ id: "1y", label: "Last year", short: "1 year" },
	{ id: "all", label: "All time", short: "All time" },
	{ id: "custom", label: "Custom range", short: "Custom" },
];

export interface Window {
	from: number;
	to: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Same clock time `months` months earlier (31 March - 1 month = 28/29 February). */
function monthsBefore(t: number, months: number): number {
	const d = new Date(t);
	const day = d.getDate();
	const target = new Date(d.getFullYear(), d.getMonth() - months, 1, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
	const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
	target.setDate(Math.min(day, lastDay));
	return target.getTime();
}

/** "YYYY-MM-DD" in local time, for date inputs. */
export function toDateInput(t: number): string {
	const d = new Date(t);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Local midnight at the start of a "YYYY-MM-DD" date, or null if it isn't a real date. */
export function fromDateInput(value: string | null | undefined): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
	if (!m) return null;
	const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
	const date = new Date(y, mo, d);
	if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d || y < 2000 || y > 2100) return null;
	return date.getTime();
}

/**
 * The window for a preset, or for a custom range of whole local days (from the start of
 * `custom.from` to the end of `custom.to`, swapped if given backwards; the last two weeks
 * when not given).
 */
export function resolveWindow(id: StreamRangeId, now: number, custom?: { from: number | null; to: number | null }, firstPlay?: number | null): Window {
	switch (id) {
		case "24h":
			return { from: now - DAY, to: now };
		case "1w":
			return { from: now - 7 * DAY, to: now };
		case "1m":
			return { from: monthsBefore(now, 1), to: now };
		case "6m":
			return { from: monthsBefore(now, 6), to: now };
		case "1y":
			return { from: monthsBefore(now, 12), to: now };
		case "all": {
			// From the start of the day of your first play (a year back when there's none).
			if (firstPlay == null || !Number.isFinite(firstPlay) || firstPlay >= now) return { from: monthsBefore(now, 12), to: now };
			const f = new Date(firstPlay);
			return { from: new Date(f.getFullYear(), f.getMonth(), f.getDate()).getTime(), to: now };
		}
		case "custom": {
			// Calendar arithmetic, not 24-hour steps, so daylight-saving changes don't shift days.
			const n = new Date(now);
			let a = custom?.from ?? new Date(n.getFullYear(), n.getMonth(), n.getDate() - 13).getTime();
			let b = custom?.to ?? new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
			if (a > b) [a, b] = [b, a];
			const end = new Date(b);
			return { from: a, to: new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1).getTime() };
		}
	}
}

/** The window just before this one, of the same length, for "vs previous period". */
export function previousWindow(w: Window): Window {
	return { from: w.from - (w.to - w.from), to: w.from };
}

export function bucketFor(w: Window): StreamBucket {
	const span = w.to - w.from;
	if (span <= 2 * DAY + HOUR) return "hour";
	if (span <= 62 * DAY) return "day";
	if (span <= 190 * DAY) return "week";
	return "month";
}

/** Start of the local hour, day, week (Monday) or month containing `t`. */
function bucketStart(t: number, bucket: StreamBucket): number {
	const d = new Date(t);
	// Hours step on the instant: building a local clock time is ambiguous in the hour the clocks go back.
	if (bucket === "hour") return t - ((d.getMinutes() * 60 + d.getSeconds()) * 1000 + d.getMilliseconds());
	if (bucket === "day") return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	if (bucket === "week") return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
	return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

/** Start of the bucket after the one starting at `t`. */
function nextBucketStart(t: number, bucket: StreamBucket): number {
	if (bucket === "hour") return t + HOUR;
	const d = new Date(t);
	if (bucket === "day") return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
	if (bucket === "week") return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7).getTime();
	return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
}

export interface StreamPoint {
	t: number;
	end: number;
	streams: number;
	ms: number;
}

/** Streams and listening time per bucket across the whole window, empty buckets included. */
export function streamSeries(ds: Dataset, w: Window, bucket: StreamBucket = bucketFor(w)): StreamPoint[] {
	const out: StreamPoint[] = [];
	for (let t = bucketStart(w.from, bucket); t < w.to && out.length < 1_000; ) {
		const end = nextBucketStart(t, bucket);
		out.push({ t, end, streams: 0, ms: 0 });
		t = end;
	}
	if (!out.length) return out;
	const [s, e] = rangeIndices(ds, w.from, w.to);
	let k = 0;
	for (let i = s; i < e; i++) {
		const ts = ds.ts[i];
		while (k < out.length - 1 && ts >= out[k].end) k++;
		if (ts < out[k].t || ts >= out[k].end) continue;
		out[k].ms += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) out[k].streams++;
	}
	return out;
}

export interface WindowTotals {
	plays: number;
	streams: number;
	ms: number;
	songs: number;
	artists: number;
	skipped: number;
}

export function windowTotals(ds: Dataset, w: Window): WindowTotals {
	const [s, e] = rangeIndices(ds, w.from, w.to);
	const seenSong = new Uint8Array(ds.tracks.length);
	const seenArtist = new Uint8Array(ds.artists.length);
	const totals: WindowTotals = { plays: e - s, streams: 0, ms: 0, songs: 0, artists: 0, skipped: 0 };
	for (let i = s; i < e; i++) {
		const t = ds.track[i];
		totals.ms += ds.ms[i];
		if (ds.ms[i] >= STREAM_MS) totals.streams++;
		if (ds.flags[i] & FLAG.skipped) totals.skipped++;
		if (!seenSong[t]) {
			seenSong[t] = 1;
			totals.songs++;
			const a = ds.tracks[t].a;
			if (!seenArtist[a]) {
				seenArtist[a] = 1;
				totals.artists++;
			}
		}
	}
	return totals;
}

export interface PlayEntry {
	index: number;
	ts: number;
	ms: number;
	name: string;
	artist: string;
	album: string;
	uri: string | null;
	image: string | null;
	skipped: boolean;
	estimated: boolean;
}

/** The newest `limit` plays in the window, newest first, and how many it holds in all. */
export function playsInWindow(ds: Dataset, w: Window, limit: number): { items: PlayEntry[]; total: number } {
	const [s, e] = rangeIndices(ds, w.from, w.to);
	const items: PlayEntry[] = [];
	for (let i = e - 1; i >= s && items.length < limit; i--) {
		const t = ds.tracks[ds.track[i]];
		items.push({
			index: i,
			ts: ds.ts[i],
			ms: ds.ms[i],
			name: t.n,
			artist: ds.artists[t.a] ?? "",
			album: ds.albums[t.al] ?? "",
			uri: t.u,
			image: t.i ?? null,
			skipped: (ds.flags[i] & FLAG.skipped) !== 0,
			estimated: (ds.flags[i] & FLAG.estimated) !== 0,
		});
	}
	return { items, total: e - s };
}
