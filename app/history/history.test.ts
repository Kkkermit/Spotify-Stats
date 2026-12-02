import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import * as H from "../analytics/history";
import type { RecentPlay, Track } from "../spotify/types";
import { DatasetBuilder, emptyDataset, FLAG, hasImportedHistory, hasListening, lowerBound, rangeIndices, sanitizePodcasts } from "./dataset";
import { generateDemoDataset } from "./demo";
import { detectKind, importSources, ingestRecords, isHistoryFile, normalizePlatform, parseAccountTime, readZipEntry, sourceSummary, zipEntries } from "./parse";
import { mergeRecentPlays } from "./sync";

const extended = (ts: string, track: string, artist: string, ms: number, extra: Record<string, unknown> = {}) => ({
	ts,
	ms_played: ms,
	master_metadata_track_name: track,
	master_metadata_album_artist_name: artist,
	master_metadata_album_album_name: `${artist} LP`,
	spotify_track_uri: `spotify:track:${track.replace(/\W/g, "").padEnd(22, "0").slice(0, 22)}`,
	platform: "Windows 10 (10.0.19045; x64)",
	conn_country: "GB",
	reason_end: "trackdone",
	shuffle: false,
	skipped: null,
	offline: false,
	...extra,
});

function build(records: unknown[]) {
	const b = new DatasetBuilder(emptyDataset("me"));
	ingestRecords("Streaming_History_Audio_2024.json", records, b);
	return b.finish();
}

describe("export parsing", () => {
	it("detects the export format", () => {
		expect(detectKind([extended("2024-01-01T10:00:00Z", "A", "B", 1000)])).toBe("extended");
		expect(detectKind([{ endTime: "2024-01-01 10:00", artistName: "B", trackName: "A", msPlayed: 1 }])).toBe("account");
		expect(detectKind([{ foo: 1 }])).toBe("unknown");
		expect(detectKind({})).toBe("unknown");
	});

	it("picks history files out of an export", () => {
		expect(isHistoryFile("Spotify Extended Streaming History/Streaming_History_Audio_2019-2021_0.json")).toBe(true);
		expect(isHistoryFile("MyData/StreamingHistory_music_0.json")).toBe(true);
		expect(isHistoryFile("MyData/StreamingHistory0.json")).toBe(true);
		expect(isHistoryFile("Streaming_History_Video_2020.json")).toBe(true);
		expect(isHistoryFile("MyData/YourLibrary.json")).toBe(false);
	});

	it("normalises platform strings", () => {
		expect(normalizePlatform("Windows 10 (10.0.19045; x64)")).toBe("Windows");
		expect(normalizePlatform("Android OS 13 API 33 (Google, Pixel 7)")).toBe("Android");
		expect(normalizePlatform("iOS 17.1 (iPhone15,2)")).toBe("iOS");
		expect(normalizePlatform("web_player windows 10;chrome 120.0.0.0;desktop")).toBe("Web player");
		expect(normalizePlatform("Partner sonos_speaker")).toBe("Speaker / Cast");
		expect(normalizePlatform(null)).toBeNull();
	});

	it("parses account-data timestamps as UTC", () => {
		expect(new Date(parseAccountTime("2024-03-05 14:07")).toISOString()).toBe("2024-03-05T14:07:00.000Z");
	});

	it("reads extended history with skips, shuffle and podcasts", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		const res = ingestRecords("x.json", [
			extended("2024-01-01T10:00:00Z", "Song A", "Band", 200_000),
			extended("2024-01-01T10:04:00Z", "Song B", "Band", 5_000, { skipped: true, reason_end: "fwdbtn", shuffle: true }),
			{ ts: "2024-01-01T11:00:00Z", ms_played: 600_000, master_metadata_track_name: null, episode_name: "Ep 1", spotify_episode_uri: "spotify:episode:1" },
		], b);
		const ds = b.finish();
		expect(res).toMatchObject({ kind: "extended", added: 2, podcasts: 1 });
		expect(ds.podcastMs).toBe(600_000);
		expect(ds.flags[1] & FLAG.skipped).toBeTruthy();
		expect(ds.flags[1] & FLAG.shuffle).toBeTruthy();
		expect(ds.flags[0] & FLAG.completed).toBeTruthy();
		expect(ds.platforms).toEqual(["Windows"]);
		expect(ds.countries).toEqual(["GB"]);
	});

	it("logs podcasts and audiobooks per show, and importing them again changes nothing", () => {
		const records = [
			{ ts: "2024-02-01T08:00:00Z", ms_played: 1_200_000, master_metadata_track_name: null, episode_name: "Ep 1", episode_show_name: "The Show", spotify_episode_uri: "spotify:episode:1" },
			{ ts: "2024-02-02T08:00:00Z", ms_played: 900_000, master_metadata_track_name: null, episode_name: "Ep 2", episode_show_name: "The Show", spotify_episode_uri: "spotify:episode:2" },
			{ ts: "2024-02-03T21:00:00Z", ms_played: 1_800_000, master_metadata_track_name: null, audiobook_title: "A Long Book", audiobook_chapter_title: "Chapter 1", audiobook_uri: "spotify:audiobook:1" },
		];
		const b = new DatasetBuilder(emptyDataset("me"));
		expect(ingestRecords("Streaming_History_Video_2024.json", records, b)).toMatchObject({ podcasts: 3, duplicates: 0 });
		const ds = b.finish();
		expect(ds.podcastMs).toBe(3_900_000);
		expect(ds.podcastPlays).toBe(3);
		expect(ds.podcasts!.shows).toEqual([
			{ n: "The Show", k: "podcast" },
			{ n: "A Long Book", k: "audiobook" },
		]);
		const summary = H.podcastSummary(ds)!;
		expect(summary.shows.map((sh) => [sh.name, sh.plays])).toEqual([["The Show", 2], ["A Long Book", 1]]);
		expect(summary.audiobookMs).toBe(1_800_000);
		expect(H.podcastSummary(ds, { from: Date.UTC(2024, 1, 3) })!.plays).toBe(1);

		const again = new DatasetBuilder(ds);
		expect(ingestRecords("Streaming_History_Video_2024.json", records, again)).toMatchObject({ podcasts: 0, duplicates: 3 });
		const twice = again.finish();
		expect(twice.podcastMs).toBe(3_900_000);
		expect(twice.podcasts!.plays).toHaveLength(3);

		// Account-data podcast files log per show too.
		const acc = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("StreamingHistory_podcast_0.json", [{ endTime: "2024-02-01 08:00", podcastName: "The Show", episodeName: "Ep 1", msPlayed: 60_000 }], acc);
		expect(acc.finish().podcasts!.shows[0]).toEqual({ n: "The Show", k: "podcast" });
	});

	it("counts a history of only podcasts as listening, with its years to pick from", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("Streaming_History_Video_2022.json", [
			{ ts: "2022-06-01T08:00:00Z", ms_played: 1_200_000, master_metadata_track_name: null, episode_name: "Ep 1", episode_show_name: "The Show" },
			{ ts: "2024-02-01T08:00:00Z", ms_played: 1_200_000, master_metadata_track_name: null, episode_name: "Ep 2", episode_show_name: "The Show" },
		], b);
		const ds = b.finish();
		expect(ds.ts.length).toBe(0);
		expect(hasListening(ds)).toBe(true);
		expect(hasListening(emptyDataset("me"))).toBe(false);
		expect(H.rangePresets(ds).map((p) => p.label)).toEqual(["All time", "Last 30 days", "Last 90 days", "Last 12 months", "2024", "2022"]);
	});

	it("drops malformed podcast logs from storage", () => {
		expect(sanitizePodcasts(null)).toBeNull();
		expect(sanitizePodcasts({ shows: "x", plays: [] })).toBeNull();
		const clean = sanitizePodcasts({ shows: [{ n: "S", k: "weird" }], plays: [[2, 5, 0], [1, 5, 7], ["a", 1, 0], [1, -5, 0], [0, 99e9, 0]] })!;
		expect(clean.shows).toEqual([{ n: "S", k: "podcast" }]);
		expect(clean.plays).toEqual([[0, 86_400_000, 0], [2, 5, 0]]);
	});

	it("counts plays it can't use as ignored", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		const res = ingestRecords("x.json", [extended("2024-01-01T10:00:00Z", "A", "B", 1000), extended("not a time", "C", "B", 1000), { ...extended("", "D", "B", 1000), ts: undefined }], b);
		expect(res).toMatchObject({ added: 1, ignored: 2 });
	});

	it("counts an export imported twice once, dated by the latest import", () => {
		const sources = sourceSummary([
			{ kind: "api", label: "Tracked by this app", plays: 50, importedAt: 5 },
			{ kind: "extended", label: "Extended streaming history", plays: 1200, importedAt: 10 },
			{ kind: "extended", label: "Extended streaming history", plays: 0, importedAt: 20 },
		]);
		expect(sources).toEqual([
			{ kind: "api", label: "Tracked by this app", plays: 50, importedAt: 5 },
			{ kind: "extended", label: "Extended streaming history", plays: 1200, importedAt: 20 },
		]);
	});

	it("knows plays saved from recently played aren't an imported history", () => {
		const track = { id: "1", kind: "track", name: "Song A", uri: "spotify:track:SongA00000000000000000", durationMs: 200_000, artists: [{ id: "b", name: "Band", uri: "" }], album: { name: "Band LP" } } as unknown as Track;
		const synced = mergeRecentPlays(emptyDataset("me"), [{ playedAt: "2024-05-01T12:00:00Z", track }]).dataset;
		expect(synced.ts.length).toBe(1);
		expect(hasImportedHistory(synced)).toBe(false);
		expect(hasImportedHistory(null)).toBe(false);
		const b = new DatasetBuilder(synced);
		const results = [ingestRecords("Streaming_History_Audio_2024.json", [extended("2024-05-02T12:00:00Z", "Song B", "Band", 200_000)], b)];
		for (const source of importSources(results, 0)) b.addSource(source);
		expect(hasImportedHistory(b.finish())).toBe(true);
		expect(hasImportedHistory(generateDemoDataset())).toBe(true);
	});

	it("credits an export with the synced plays it upgrades", () => {
		const track = { id: "1", kind: "track", name: "Song A", uri: "spotify:track:SongA00000000000000000", durationMs: 200_000, artists: [{ id: "b", name: "Band", uri: "" }], album: { name: "Band LP" } } as unknown as Track;
		const synced = mergeRecentPlays(emptyDataset("me"), [{ playedAt: "2024-05-01T12:00:00Z", track }]).dataset;
		const b = new DatasetBuilder(synced);
		const results = [ingestRecords("Streaming_History_Audio_2024.json", [extended("2024-05-01T12:03:20Z", "Song A", "Band", 200_000), extended("2024-05-02T12:00:00Z", "Song B", "Band", 200_000)], b)];
		expect(results[0]).toMatchObject({ added: 1, upgraded: 1, duplicates: 1 });
		for (const source of importSources(results, 0)) b.addSource(source);
		const ds = b.finish();
		expect(ds.ts.length).toBe(2);
		expect(ds.sources.reduce((n, s) => n + s.plays, 0)).toBe(2);
	});

	it("de-duplicates the same play across account and extended exports", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("ext.json", [extended("2024-01-01T10:00:41Z", "Song A", "Band", 200_000)], b);
		const second = ingestRecords("acct.json", [{ endTime: "2024-01-01 10:00", artistName: "Band", trackName: "Song A", msPlayed: 200_000 }], b);
		expect(second).toMatchObject({ added: 0, duplicates: 1 });
		const ds = b.finish();
		expect(ds.ts.length).toBe(1);
		expect(ds.tracks[0].u).toBe("spotify:track:SongA00000000000000000");
	});

	it("keeps the extended history's details when Account data was imported first", () => {
		// Account data arrives within days, the extended history weeks later: the usual order.
		const b = new DatasetBuilder(emptyDataset("me"));
		const account = ingestRecords("StreamingHistory_music_0.json", [
			{ endTime: "2024-01-01 10:00", artistName: "Band", trackName: "Song A", msPlayed: 200_000 },
			{ endTime: "2024-01-02 09:00", artistName: "Band", trackName: "Song B", msPlayed: 15_000 },
		], b);
		for (const source of importSources([account], 1)) b.addSource(source);
		const first = b.finish();
		const later = new DatasetBuilder(first);
		const extendedResult = ingestRecords("Streaming_History_Audio_2024.json", [
			extended("2024-01-01T10:00:41Z", "Song A", "Band", 200_000, { shuffle: true }),
			extended("2024-01-02T09:00:05Z", "Song B", "Band", 15_000, { reason_end: "fwdbtn", conn_country: "DE" }),
			extended("2024-01-03T09:00:05Z", "Song C", "Band", 180_000),
		], later);
		expect(extendedResult).toMatchObject({ added: 1, upgraded: 2, duplicates: 2 });
		for (const source of importSources([extendedResult], 2)) later.addSource(source);
		const ds = later.finish();
		expect(ds.ts.length).toBe(3);
		// Each play now has its device, country, shuffle and skip, and each song its album.
		expect([...ds.platform].map((i) => ds.platforms[i])).toEqual(["Windows", "Windows", "Windows"]);
		expect(ds.countries[ds.country[1]]).toBe("DE");
		expect(ds.flags[0] & FLAG.shuffle).toBeTruthy();
		expect(ds.flags[1] & FLAG.skipped).toBeTruthy();
		expect(ds.tracks.map((t) => ds.albums[t.al])).toEqual(["Band LP", "Band LP", "Band LP"]);
		// Every play is counted once, under the source that now provides it.
		expect(sourceSummary(ds.sources).map((s) => [s.kind, s.plays])).toEqual([["account", 0], ["extended", 3]]);
		// Account data again changes nothing.
		const again = new DatasetBuilder(ds);
		expect(ingestRecords("StreamingHistory_music_0.json", [{ endTime: "2024-01-01 10:00", artistName: "Band", trackName: "Song A", msPlayed: 200_000 }], again)).toMatchObject({ added: 0, duplicates: 1 });
		expect(again.finish().platform[0]).toBe(ds.platform[0]);
	});

	it("streams files out of a zip one entry at a time", () => {
		const zip = zipSync({
			"Spotify Extended Streaming History/Streaming_History_Audio_2024.json": strToU8(JSON.stringify([extended("2024-01-01T10:00:00Z", "A", "B", 1000)])),
			"Spotify Extended Streaming History/ReadMeFirst.pdf": strToU8("pdf"),
		});
		const names = zipEntries(zip)
			.filter((e) => isHistoryFile(e.name))
			.map((e) => e.name);
		expect(names).toEqual(["Spotify Extended Streaming History/Streaming_History_Audio_2024.json"]);
		const text = new TextDecoder().decode(readZipEntry(zip, names[0]));
		expect(JSON.parse(text)).toHaveLength(1);
	});
});

describe("dataset", () => {
	it("keeps plays sorted and supports range lookups", () => {
		const ds = build([
			extended("2024-01-03T10:00:00Z", "C", "X", 60_000),
			extended("2024-01-01T10:00:00Z", "A", "X", 60_000),
			extended("2024-01-02T10:00:00Z", "B", "Y", 60_000),
		]);
		expect([...ds.ts]).toEqual([...ds.ts].sort((a, b) => a - b));
		expect(lowerBound(ds.ts, Date.parse("2024-01-02T00:00:00Z"))).toBe(1);
		expect(rangeIndices(ds, Date.parse("2024-01-02T00:00:00Z"), Date.parse("2024-01-03T00:00:00Z"))).toEqual([1, 2]);
	});

	it("merges recently played without double counting exported plays", () => {
		const base = build([extended("2024-05-01T12:03:20Z", "Song A", "Band", 200_000)]);
		const track = { id: "1", kind: "track", name: "Song A", uri: "spotify:track:SongA00000000000000000", durationMs: 200_000, artists: [{ id: "b", name: "Band", uri: "" }], album: { name: "Band LP" } } as unknown as Track;
		const plays: RecentPlay[] = [
			{ playedAt: "2024-05-01T12:00:00Z", track }, // same play, reported at start time
			{ playedAt: "2024-05-01T13:00:00Z", track }, // a new play
		];
		const { dataset, added } = mergeRecentPlays(base, plays);
		expect(added).toBe(1);
		expect(dataset.ts.length).toBe(2);
		expect(dataset.flags[1] & FLAG.estimated).toBeTruthy();
		expect(dataset.sources.find((s) => s.kind === "api")?.plays).toBe(1);
		expect(mergeRecentPlays(dataset, plays).added).toBe(0);
	});

	it("demo history always has plays in the last 24 hours and none in the future", { timeout: 20_000 }, () => {
		// Ten days, just after midnight and just before it (1 November at 23:50 fell in one of the
		// generator's random gaps): the newest days are never left empty, wherever the gaps land.
		for (let day = 0; day < 10; day++) {
			for (const minutes of [10, 23 * 60 + 50]) {
				const now = new Date(2026, 10, 1 + day, 0, minutes).getTime();
				const ds = generateDemoDataset(now);
				expect(ds.ts[ds.ts.length - 1]).toBeLessThanOrEqual(now);
				const [from, to] = rangeIndices(ds, now - 86_400_000, now);
				expect(to - from, new Date(now).toString()).toBeGreaterThan(0);
			}
		}
	});

	it("stores a large history compactly", () => {
		const ds = generateDemoDataset(Date.UTC(2026, 10, 27));
		expect(ds.ts.length).toBeGreaterThan(15_000);
		const bytesPerPlay = (ds.ts.byteLength + ds.ms.byteLength + ds.track.byteLength + ds.flags.byteLength + ds.platform.byteLength + ds.country.byteLength) / ds.ts.length;
		expect(bytesPerPlay).toBeLessThanOrEqual(19);
	});
});

describe("analytics", () => {
	const ds = build([
		extended("2024-01-01T10:03:00Z", "Alpha", "Band", 180_000),
		extended("2024-01-01T10:06:00Z", "Alpha", "Band", 180_000),
		extended("2024-01-01T10:10:00Z", "Beta", "Band", 10_000, { skipped: true, reason_end: "fwdbtn" }),
		extended("2024-01-02T20:00:00Z", "Gamma", "Solo", 240_000, { platform: "Android OS 13", conn_country: "ES" }),
		extended("2024-01-03T20:00:00Z", "Gamma", "Solo", 240_000),
		extended("2024-01-05T09:00:00Z", "Delta", "Solo", 100_000),
	]);

	it("summarises totals, streams, streaks and skip rate", () => {
		const s = H.summary(ds, {}, Date.parse("2024-01-05T12:00:00Z"));
		expect(s.totalMs).toBe(180_000 * 2 + 10_000 + 240_000 * 2 + 100_000);
		expect(s.plays).toBe(6);
		expect(s.streams).toBe(5); // the 10 s skip is not a stream
		expect(s.uniqueTracks).toBe(4);
		expect(s.uniqueArtists).toBe(2);
		expect(s.activeDays).toBe(4);
		expect(s.longestStreak.days).toBe(3);
		expect(s.currentStreak).toBe(1);
		expect(s.skipRate).toBeCloseTo(1 / 6);
	});

	it("doesn't count the placeholder for a missing album as an album", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("ext.json", [extended("2024-01-01T10:00:00Z", "A", "Band", 200_000)], b);
		ingestRecords("acct.json", [{ endTime: "2024-01-02 10:00", artistName: "Other", trackName: "B", msPlayed: 200_000 }], b);
		expect(H.summary(b.finish())).toMatchObject({ uniqueTracks: 2, uniqueAlbums: 1 });
	});

	it("ranks by time or by plays", () => {
		expect(H.topTracks(ds, {}, "ms")[0].name).toBe("Gamma");
		expect(H.topTracks(ds, {}, "plays").slice(0, 2).map((t) => t.name).sort()).toEqual(["Alpha", "Gamma"]);
		const artists = H.topArtists(ds);
		expect(artists[0]).toMatchObject({ name: "Solo", plays: 3, tracks: 2 });
	});

	it("fills empty days in a time series", () => {
		const series = H.timeSeries(ds, {}, "day");
		expect(series.length).toBeGreaterThanOrEqual(5);
		expect(series.some((p) => p.ms === 0)).toBe(true);
	});

	it("places listening on the right weekday/hour cell", () => {
		const grid = H.heatmap(ds);
		const total = grid.flat().reduce((a, b) => a + b, 0);
		expect(total).toBe(H.summary(ds).totalMs);
		expect(grid).toHaveLength(7);
		expect(grid[0]).toHaveLength(24);
	});

	it("finds devices, countries, one-play tracks and skips", () => {
		expect(H.platforms(ds).map((p) => p.name)).toEqual(["Windows", "Android"]);
		expect(H.countries(ds).map((c) => c.name).sort()).toEqual(["ES", "GB"]);
		expect(H.leastPlayed(ds).map((t) => t.name).sort()).toEqual(["Beta", "Delta"]);
		expect(H.mostSkipped(ds, {}, 1)[0]).toMatchObject({ name: "Beta", rate: 1 });
	});

	it("computes records and sessions", () => {
		const r = H.records(ds);
		expect(r.sessions).toBe(4);
		expect(r.obsession).toMatchObject({ name: "Alpha", plays: 2 });
		expect(r.biggestDay?.ms).toBe(370_000);
	});

	it("tracks discovery and per-artist history", () => {
		const d = H.discovery(ds);
		expect(d.reduce((n, p) => n + p.newArtists, 0)).toBe(2);
		const solo = H.artistHistory(ds, "solo")!;
		expect(solo.plays).toBe(3);
		expect(solo.rank).toBe(1);
		expect(H.artistHistory(ds, "nobody")).toBeNull();
	});

	it("offers year presets from the data", () => {
		const presets = H.rangePresets(ds, Date.parse("2024-06-01T00:00:00Z"));
		expect(presets.map((p) => p.id)).toContain("y2024");
	});

	it("runs full-history analytics fast", () => {
		const big = generateDemoDataset(Date.UTC(2026, 10, 27));
		const t0 = performance.now();
		H.summary(big);
		H.topTracks(big);
		H.topArtists(big);
		H.heatmap(big);
		H.timeSeries(big, {}, "month");
		H.records(big);
		expect(performance.now() - t0).toBeLessThan(1500);
	});
});
