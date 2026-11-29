import { describe, expect, it } from "vitest";
import { DatasetBuilder, emptyDataset, FLAG } from "../history/dataset";
import { formatAgo } from "../lib/format";
import { trackIdOf } from "../media/art";
import { clampScale, sanitizeSettings } from "../settings/store";
import { entityDetail, entityRows, findEntity, findTrack, genreShares, sortEntities, type EntityRow } from "./entities";
import { resolveWindow } from "./streams";
import { calendarDays, heatmapDetail, localDay } from "./history";

const DAY = 86_400_000;
const T0 = new Date(2024, 0, 1, 12).getTime(); // a Monday, noon local time

function dataset() {
	const b = new DatasetBuilder(emptyDataset("me"));
	const add = (day: number, track: string, artist: string, album: string, ms: number, flags = 0) =>
		b.add({ ts: T0 + day * DAY, ms, track, artist, album, uri: `spotify:track:${track.replace(/\W/g, "").padEnd(22, "x").slice(0, 22)}`, flags, platform: "windows", country: "GB" });
	// Alpha: 3 streams of "One" (days 0, 1, 10), 1 of "Two" (day 5); a 10 s skip of "Two" on day 6.
	add(0, "One", "Alpha", "Greatest Hits", 200_000);
	add(1, "One", "Alpha", "Greatest Hits", 200_000);
	add(5, "Two", "Alpha", "Greatest Hits", 180_000);
	add(6, "Two", "Alpha", "Greatest Hits", 10_000, FLAG.skipped);
	add(10, "One", "Alpha", "Greatest Hits", 200_000);
	// Beta: another "Greatest Hits", longer but fewer plays; first heard later.
	add(3, "Three", "Beta", "Greatest Hits", 600_000);
	add(12, "Three", "Beta", "Greatest Hits", 600_000);
	return b.finish();
}

const names = (rows: EntityRow[]) => rows.map((r) => r.name);

describe("rankings", () => {
	const ds = dataset();

	it("totals songs, artists and albums, counting streams of 30 s or more", () => {
		const songs = entityRows(ds, "track");
		const one = songs.find((r) => r.name === "One")!;
		expect(one).toMatchObject({ streams: 3, plays: 3, ms: 600_000, artist: "Alpha" });
		const two = songs.find((r) => r.name === "Two")!;
		expect(two).toMatchObject({ streams: 1, plays: 2, skips: 1 });
		const alpha = entityRows(ds, "artist").find((r) => r.name === "Alpha")!;
		expect(alpha).toMatchObject({ streams: 4, plays: 5, songs: 2, firstTs: T0, lastTs: T0 + 10 * DAY });
	});

	it("keeps two albums with the same name apart", () => {
		const albums = entityRows(ds, "album");
		expect(albums).toHaveLength(2);
		expect(albums.map((a) => `${a.name}/${a.artist}`).sort()).toEqual(["Greatest Hits/Alpha", "Greatest Hits/Beta"]);
	});

	it("sorts every way the Streams page offers", () => {
		const songs = entityRows(ds, "track");
		expect(names(sortEntities(songs, "streams"))).toEqual(["One", "Three", "Two"]);
		expect(names(sortEntities(songs, "streams-asc"))[0]).toBe("Two");
		expect(names(sortEntities(songs, "ms"))).toEqual(["Three", "One", "Two"]);
		expect(names(sortEntities(songs, "ms-asc"))[0]).toBe("Two");
		expect(names(sortEntities(songs, "first-asc"))).toEqual(["One", "Three", "Two"]);
		expect(names(sortEntities(songs, "first"))).toEqual(["Two", "Three", "One"]);
		expect(names(sortEntities(songs, "last"))).toEqual(["Three", "One", "Two"]);
		expect(names(sortEntities(songs, "last-asc"))[0]).toBe("Two");
		expect(names(sortEntities(songs, "name"))).toEqual(["One", "Three", "Two"]);
	});

	it("limits totals to a date range", () => {
		const songs = entityRows(ds, "track", { from: T0 + 4 * DAY, to: T0 + 11 * DAY });
		expect(songs.find((r) => r.name === "One")).toMatchObject({ streams: 1, firstTs: T0 + 10 * DAY });
		expect(songs.find((r) => r.name === "Three")).toBeUndefined();
	});
});

describe("detail view", () => {
	const ds = dataset();

	it("gives all-time and in-period numbers, rank and recent plays for a song", () => {
		const ref = findEntity(ds, "track", "one", "alpha")!;
		const d = entityDetail(ds, ref, { from: T0 + 9 * DAY, to: T0 + 11 * DAY })!;
		expect(d.all).toMatchObject({ streams: 3, ms: 600_000 });
		expect(d.inRange).toMatchObject({ streams: 1 });
		expect(d.rank).toEqual({ streams: 1, ms: 2, of: 3 });
		expect(d.recent.map((p) => p.ts)).toEqual([T0 + 10 * DAY, T0 + DAY, T0]);
		expect(d.firstPlay?.ts).toBe(T0);
		expect(d.days).toBe(3);
		expect(d.series.reduce((n, p) => n + p.streams, 0)).toBe(3);
	});

	it("lists an artist's top songs and albums, and their skip rate", () => {
		const ref = findEntity(ds, "artist", "Alpha")!;
		const d = entityDetail(ds, ref)!;
		expect(names(d.songs)).toEqual(["One", "Two"]);
		expect(d.skipRate).toBeCloseTo(1 / 5);
		expect(d.inRange).toBeNull();
	});

	it("returns null for something not in the history", () => {
		expect(entityDetail(ds, { kind: "track", track: 999 })).toBeNull();
		expect(findEntity(ds, "artist", "Nobody")).toBeNull();
	});

	it("finds a Spotify song by its link first, then by name and artist", () => {
		const one = findEntity(ds, "track", "One")!;
		expect(findTrack(ds, ds.tracks[(one as { track: number }).track].u, "renamed")).toEqual(one);
		expect(findTrack(ds, "spotify:track:unknown", "Three", "Beta")).toMatchObject({ kind: "track" });
		expect(findTrack(ds, null, "Missing")).toBeNull();
	});

	it("never stands in another artist's song or album with the same name", () => {
		expect(findTrack(ds, "spotify:track:unknown", "One", "Somebody Else")).toBeNull();
		expect(findEntity(ds, "album", "Greatest Hits", "Somebody Else")).toBeNull();
		expect(findEntity(ds, "album", "Greatest Hits", "beta")).toMatchObject({ kind: "album" });
	});
});

describe("heatmap and calendar", () => {
	const ds = dataset();

	it("counts plays per weekday and hour, and how many of each weekday the range covers", () => {
		const h = heatmapDetail(ds);
		const total = h.plays.flat().reduce((a, b) => a + b, 0);
		expect(total).toBe(7);
		// Day 0 is a Monday at noon.
		expect(h.plays[0][12]).toBeGreaterThanOrEqual(1);
		expect(h.weekdayCount.reduce((a, b) => a + b, 0)).toBe(13);
	});

	it("totals each calendar day and leaves empty days at zero", () => {
		const c = calendarDays(ds)!;
		expect(c.firstDay).toBe(localDay(T0));
		expect(c.ms.length).toBe(13);
		expect(c.plays[0]).toBe(1);
		expect(c.ms[2]).toBe(0);
		expect(c.ms[12]).toBe(600_000);
		expect(calendarDays(ds, { from: T0 + 100 * DAY, to: T0 + 101 * DAY })).toBeNull();
	});
});

describe("small helpers", () => {
	it("keeps the interface size in range and in 5 % steps", () => {
		expect(clampScale(1.03)).toBe(1.05);
		expect(clampScale(3)).toBe(1.5);
		expect(clampScale(0.1)).toBe(0.75);
		expect(sanitizeSettings({ uiScale: "big" }).uiScale).toBe(1);
		expect(sanitizeSettings({ uiScale: 1.27 }).uiScale).toBe(1.25);
	});

	it("reads track ids only from track links", () => {
		expect(trackIdOf("spotify:track:4uLU6hMCjMI75M1A2tKUQC")).toBe("4uLU6hMCjMI75M1A2tKUQC");
		expect(trackIdOf("spotify:episode:4uLU6hMCjMI75M1A2tKUQC")).toBeNull();
		expect(trackIdOf("spotify:track:../../me")).toBeNull();
		expect(trackIdOf(null)).toBeNull();
	});

	it("says how long ago in words that stay useful", () => {
		const now = new Date(2026, 5, 15).getTime();
		expect(formatAgo(now - 20 * DAY, now)).toMatch(/3 weeks ago/);
		expect(formatAgo(new Date(2026, 0, 10).getTime(), now)).toMatch(/5 months ago/);
		expect(formatAgo(new Date(2023, 5, 1).getTime(), now)).toMatch(/3 years ago/);
	});
});

describe("all time", () => {
	const ds = dataset();

	it("weights genres by listening time and leaves out artists without genres", () => {
		const artists = entityRows(ds, "artist");
		const { genres, coveredMs, totalMs } = genreShares(
			artists,
			new Map([
				["Alpha", ["Indie Pop", "indie pop", "rock"]],
				["Beta", ["rock"]],
			]),
		);
		// Alpha 790 s, Beta 1,200 s: rock covers both, indie pop (tagged twice, counted once) only Alpha.
		expect(genres.map((g) => [g.name, g.artists])).toEqual([
			["rock", 2],
			["indie pop", 1],
		]);
		expect(genres[0].share).toBeCloseTo(1);
		expect(genres[1].share).toBeCloseTo(790 / 1990);
		expect(coveredMs).toBe(totalMs);
		expect(genreShares(artists, new Map([["Beta", ["rock"]]])).coveredMs).toBe(1_200_000);
		expect(genreShares(artists, new Map()).genres).toEqual([]);
	});

	it("runs from the day of the first play to now", () => {
		const now = T0 + 400 * DAY;
		const w = resolveWindow("all", now, undefined, T0 + 3 * 3_600_000);
		expect(w.to).toBe(now);
		expect(w.from).toBe(new Date(new Date(T0).getFullYear(), new Date(T0).getMonth(), new Date(T0).getDate()).getTime());
		// No history: a year, like "1 year".
		expect(resolveWindow("all", now, undefined, null)).toEqual(resolveWindow("1y", now));
	});

	it("can be the default range on Top charts", () => {
		expect(sanitizeSettings({ defaultRange: "all_time" }).defaultRange).toBe("all_time");
		expect(sanitizeSettings({ defaultRange: "forever" }).defaultRange).toBe("short_term");
	});
});

