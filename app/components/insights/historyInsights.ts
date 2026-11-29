import { entityRows, sortEntities } from "../../analytics/entities";
import * as H from "../../analytics/history";
import { FLAG, rangeIndices, UNKNOWN, type Dataset } from "../../history/dataset";

/** Everything the Listening history tab shows for one period, computed in one pass over the data. */
export function historyInsights(ds: Dataset, range: H.Range, rankBy: H.RankBy, now: number) {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const span = e > s ? ds.ts[e - 1] - ds.ts[s] : 0;
	const bucket = H.autoBucket(span);
	let completed = 0;
	let skipped = 0;
	let shuffle = 0;
	let detailed = 0;
	let offline = 0;
	for (let i = s; i < e; i++) {
		// Only extended-history plays carry skip/shuffle/offline data (same rule as summary()).
		if (ds.flags[i] & FLAG.estimated || ds.platform[i] === UNKNOWN) continue;
		detailed++;
		if (ds.flags[i] & FLAG.skipped) skipped++;
		else completed++;
		if (ds.flags[i] & FLAG.shuffle) shuffle++;
		if (ds.flags[i] & FLAG.offline) offline++;
	}
	const by = rankBy === "ms" ? "ms" : "streams";
	return {
		summary: H.summary(ds, range),
		series: H.timeSeries(ds, range, bucket),
		bucket,
		heat: H.heatmapDetail(ds, range),
		calendar: H.calendarDays(ds, range),
		artists: sortEntities(entityRows(ds, "artist", range), by).slice(0, 10),
		tracks: sortEntities(entityRows(ds, "track", range), by).slice(0, 10),
		albums: sortEntities(entityRows(ds, "album", range), by).slice(0, 10),
		least: H.leastPlayed(ds, range, 12),
		oneHitArtists: H.oneHitArtistsCount(ds, range),
		forgotten: H.forgottenFavourites(ds, now, 120, 10),
		skips: H.mostSkipped(ds, range),
		platforms: H.platforms(ds, range),
		countries: H.countries(ds, range),
		discovery: H.discovery(ds, range).slice(-24),
		records: H.records(ds, range),
		years: H.years(ds),
		habits: { completed, skipped, shuffle, detailed, offline },
		weekdays: H.weekdays(ds, range),
		podcasts: H.podcastSummary(ds, range),
	};
}

export type HistoryInsightsData = ReturnType<typeof historyInsights>;
