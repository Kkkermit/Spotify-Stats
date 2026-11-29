import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DatasetBuilder, emptyDataset } from "../history/dataset";
import { bucketFor, fromDateInput, playsInWindow, previousWindow, resolveWindow, streamSeries, toDateInput, windowTotals } from "./streams";

const H = 3_600_000;
const D = 24 * H;
const NOW = new Date(2025, 2, 31, 15, 30).getTime(); // 31 March 2025, 15:30 local

function dataset(plays: { at: number; n: number; ms?: number; skipped?: boolean }[]) {
	const b = new DatasetBuilder(emptyDataset("me"));
	for (const p of plays) b.add({ ts: p.at, ms: p.ms ?? 180_000, track: `Song ${p.n}`, artist: `Artist ${p.n % 2}`, album: "Album", uri: null, flags: p.skipped ? 1 : 0, platform: null, country: null });
	return b.finish();
}

describe("resolveWindow", () => {
	it("gives each preset the right span ending now", () => {
		expect(resolveWindow("24h", NOW)).toEqual({ from: NOW - D, to: NOW });
		expect(resolveWindow("1w", NOW)).toEqual({ from: NOW - 7 * D, to: NOW });
		// Calendar months: 31 March minus a month is the end of February.
		expect(new Date(resolveWindow("1m", NOW).from)).toEqual(new Date(2025, 1, 28, 15, 30));
		expect(new Date(resolveWindow("6m", NOW).from)).toEqual(new Date(2024, 8, 30, 15, 30));
		expect(new Date(resolveWindow("1y", NOW).from)).toEqual(new Date(2024, 2, 31, 15, 30));
	});

	it("turns a custom range into whole local days, either way round", () => {
		const w = resolveWindow("custom", NOW, { from: fromDateInput("2025-03-10"), to: fromDateInput("2025-03-01") });
		expect(new Date(w.from)).toEqual(new Date(2025, 2, 1));
		expect(new Date(w.to)).toEqual(new Date(2025, 2, 11));
		const fallback = resolveWindow("custom", NOW);
		expect(new Date(fallback.from)).toEqual(new Date(2025, 2, 18));
		expect(new Date(fallback.to)).toEqual(new Date(2025, 3, 1));
	});

	it("reads and writes date inputs, rejecting impossible dates", () => {
		expect(toDateInput(NOW)).toBe("2025-03-31");
		expect(fromDateInput("2025-02-29")).toBeNull();
		expect(fromDateInput("2025-13-01")).toBeNull();
		expect(fromDateInput("not a date")).toBeNull();
		expect(fromDateInput("")).toBeNull();
	});

	it("knows the period before", () => {
		expect(previousWindow({ from: 10, to: 30 })).toEqual({ from: -10, to: 10 });
	});
});

describe("streamSeries", () => {
	it("shows 24 or 25 hourly bars for the last day, counting only 30 s+ plays as streams", () => {
		const w = resolveWindow("24h", NOW);
		expect(bucketFor(w)).toBe("hour");
		const ds = dataset([
			{ at: NOW - 30 * 60_000, n: 1 },
			{ at: NOW - 20 * 60_000, n: 2, ms: 10_000 },
			{ at: NOW - 23 * H, n: 3 },
			{ at: NOW - 2 * D, n: 4 }, // outside the window
		]);
		const series = streamSeries(ds, w);
		expect(series.length).toBeGreaterThanOrEqual(24);
		expect(series.length).toBeLessThanOrEqual(25);
		expect(series.reduce((n, p) => n + p.streams, 0)).toBe(2);
		expect(series.at(-1)!.streams).toBe(1);
		expect(series.at(-1)!.ms).toBe(190_000);
	});

	it("uses days, weeks and months for longer windows", () => {
		expect(bucketFor(resolveWindow("1w", NOW))).toBe("day");
		expect(streamSeries(dataset([]), resolveWindow("1w", NOW))).toHaveLength(8);
		expect(bucketFor(resolveWindow("1m", NOW))).toBe("day");
		expect(bucketFor(resolveWindow("6m", NOW))).toBe("week");
		expect(bucketFor(resolveWindow("1y", NOW))).toBe("month");
		expect(streamSeries(dataset([]), resolveWindow("1y", NOW))).toHaveLength(13);
	});

	it("never produces a runaway number of buckets", () => {
		expect(streamSeries(dataset([]), { from: 0, to: NOW }, "hour").length).toBeLessThanOrEqual(1_000);
	});
});

describe("streamSeries across daylight-saving changes", () => {
	// Node applies a changed TZ straight away.
	beforeAll(() => {
		vi.stubEnv("TZ", "Europe/London");
	});
	afterAll(() => {
		vi.unstubAllEnvs();
	});

	it("keeps every hourly bar one hour long, including both 1 AMs when the clocks go back", () => {
		// 26 October 2025: 02:00 BST becomes 01:00 GMT, so 1 AM happens twice.
		const ds = dataset([
			{ at: Date.UTC(2025, 9, 26, 0, 30), n: 1 },
			{ at: Date.UTC(2025, 9, 26, 1, 30), n: 2 },
		]);
		const series = streamSeries(ds, { from: Date.UTC(2025, 9, 25, 12), to: Date.UTC(2025, 9, 26, 12) }, "hour");
		expect(series).toHaveLength(24);
		expect(series.every((p) => p.end - p.t === H)).toBe(true);
		expect(series.filter((p) => new Date(p.t).getHours() === 1).map((p) => p.streams)).toEqual([1, 1]);
	});

	it("skips the hour that doesn't exist when the clocks go forward", () => {
		const series = streamSeries(dataset([]), { from: Date.UTC(2025, 2, 29, 12), to: Date.UTC(2025, 2, 30, 12) }, "hour");
		expect(series).toHaveLength(24);
		expect(series.map((p) => new Date(p.t).getHours())).not.toContain(1);
	});
});

describe("windowTotals and playsInWindow", () => {
	const ds = dataset([
		{ at: NOW - 3 * H, n: 1 },
		{ at: NOW - 2 * H, n: 1, skipped: true, ms: 5_000 },
		{ at: NOW - H, n: 2 },
		{ at: NOW - 3 * D, n: 3 },
	]);

	it("totals streams, time, songs and artists in the window", () => {
		expect(windowTotals(ds, resolveWindow("24h", NOW))).toEqual({ plays: 3, streams: 2, ms: 365_000, songs: 2, artists: 2, skipped: 1 });
		expect(windowTotals(ds, resolveWindow("1w", NOW)).plays).toBe(4);
	});

	it("lists plays newest first, a page at a time", () => {
		const page1 = playsInWindow(ds, resolveWindow("1w", NOW), 2);
		expect(page1.total).toBe(4);
		expect(page1.items.map((p) => p.name)).toEqual(["Song 2", "Song 1"]);
		expect(page1.items[1].skipped).toBe(true);
		const page2 = playsInWindow(ds, resolveWindow("1w", NOW), 2, 2);
		expect(page2.items.map((p) => p.name)).toEqual(["Song 1", "Song 3"]);
	});
});
