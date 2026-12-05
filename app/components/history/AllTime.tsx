import { CalendarClock, CalendarPlus, Disc3, Headphones, Mic2, Music2, Repeat, Sparkles, Tags, Upload } from "lucide-react";
import { useMemo } from "react";
import { entityRows, genreShares, sortEntities } from "../../analytics/entities";
import * as H from "../../analytics/history";
import type { Dataset } from "../../history/dataset";
import { useHistory } from "../../history/store";
import { formatAgo, formatCompact, formatDate, formatListening, formatNumber, formatPercent, pluralize } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { useArtistGenres } from "../../media/art";
import { useTopArtists } from "../../spotify/queries";
import { ChartFrame } from "../charts/ChartFrame";
import { BarList, ColumnChart, StatTile } from "../charts/Charts";
import { ButtonLink } from "../ui/Button";
import { EmptyState, ErrorState, SkeletonRows } from "../ui/Feedback";
import { Rankings } from "./Rankings";
import { HistorySkeleton } from "./HistorySkeleton";
import { HistoryUnavailable } from "./HistoryUnavailable";
import { useHistoryPhase } from "./useHistoryPhase";

type AllTimeKind = "tracks" | "artists" | "albums" | "genres";

/** How many of your most-played artists are looked up for genres. */
const GENRE_ARTISTS = 50;
/** No bounds: every play. A constant, so the rankings' memos keep their cache. */
const ALL_TIME: H.Range = {};

/** Genres across all your listening: your most-played artists' Spotify genres, by time. */
function useAllTimeGenres(ds: Dataset) {
	const artists = useMemo(() => sortEntities(entityRows(ds, "artist"), "ms").slice(0, GENRE_ARTISTS), [ds]);
	// Your top artists from Spotify already carry genres: no lookups needed for those.
	const top = useTopArtists("long_term");
	const seed = useMemo(() => new Map((top.data ?? []).map((a) => [a.name.trim().toLowerCase(), a.genres])), [top.data]);
	const lookups = useMemo(() => artists.map((a) => ({ name: a.name, uri: a.uri })), [artists]);
	const { known, pending } = useArtistGenres(lookups, seed);
	const shares = useMemo(() => genreShares(artists, known), [artists, known]);
	return { ...shares, pending, artists: artists.length };
}

function Summary({ ds, genres }: { ds: Dataset; genres: ReturnType<typeof useAllTimeGenres> }) {
	const now = useNow(60_000);
	const s = useMemo(() => H.summary(ds, {}, now), [ds, now]);
	if (!s.firstTs || !s.lastTs) return null;
	return (
		<section aria-label="All-time summary" className="mb-8">
			<p className="mb-4 text-sm text-muted">
				Everything from your first listen on <span className="font-semibold text-fg">{formatDate(s.firstTs, { day: "numeric", month: "long", year: "numeric" })}</span> ({formatAgo(s.firstTs, now)}) to your latest, {formatAgo(s.lastTs, now)}.
			</p>
			<div className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-4">
				<StatTile label="Streams" icon={<Repeat />} value={formatNumber(s.streams)} sub={`${formatNumber(s.plays)} plays in all`} />
				<StatTile label="Time listened" icon={<Headphones />} value={formatListening(s.totalMs)} sub={`${formatNumber(Math.round(s.totalMs / 60_000))} minutes`} />
				<StatTile label="Songs" icon={<Music2 />} value={formatCompact(s.uniqueTracks)} sub={`${formatCompact(s.uniqueArtists)} artists · ${formatCompact(s.uniqueAlbums)} albums`} />
				<StatTile label="Days listened" icon={<CalendarPlus />} value={formatNumber(s.activeDays)} sub={`${formatListening(s.avgMsPerActiveDay)} on an average day`} />
				<StatTile label="First listen" icon={<CalendarPlus />} value={formatDate(s.firstTs, { day: "numeric", month: "short", year: "numeric" })} sub={formatAgo(s.firstTs, now)} />
				<StatTile label="Latest listen" icon={<CalendarClock />} value={formatDate(s.lastTs, { day: "numeric", month: "short", year: "numeric" })} sub={formatAgo(s.lastTs, now)} />
				<StatTile label="Longest streak" icon={<Sparkles />} value={pluralize(s.longestStreak.days, "day")} sub={s.longestStreak.start ? `From ${formatDate(s.longestStreak.start)}` : undefined} />
				<StatTile
					label="Top genre"
					icon={<Tags />}
					value={genres.genres[0]?.name ?? (genres.pending ? "Looking…" : "–")}
					sub={genres.genres.length ? genres.genres.slice(1, 4).map((g) => g.name).join(" · ") || undefined : genres.pending ? `Checking ${pluralize(genres.pending, "artist")}` : "No genre data"}
				/>
			</div>
		</section>
	);
}

function Genres({ ds, genres }: { ds: Dataset; genres: ReturnType<typeof useAllTimeGenres> }) {
	const years = useMemo(() => H.years(ds), [ds]);
	const covered = genres.totalMs ? genres.coveredMs / genres.totalMs : 0;
	return (
		<div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
			<ChartFrame
				title="Genres, all time"
				description={`By listening time of your ${genres.artists} most-played artists. Spotify tags artists, not songs, and an artist can have several genres.`}
				table={genres.genres.length ? { columns: ["Genre", "Minutes", "Artists", "Share"], rows: genres.genres.map((g) => [g.name, Math.round(g.ms / 60_000), g.artists, formatPercent(g.share)]) } : undefined}
			>
				{genres.genres.length ? (
					<>
						<BarList
							label="Top genres all time"
							items={genres.genres.map((g) => ({
								key: g.name,
								label: g.name,
								sublabel: `${pluralize(g.artists, "artist")} · ${formatNumber(g.streams)} streams`,
								value: g.ms,
								display: formatListening(g.ms),
							}))}
						/>
						<p className="mt-3 text-xs text-subtle">
							{genres.pending ? `Still looking up ${pluralize(genres.pending, "artist")}… ` : ""}Covers {formatPercent(covered)} of the time you spent with these artists.
						</p>
					</>
				) : genres.pending ? (
					<SkeletonRows rows={6} />
				) : (
					<EmptyState icon={<Tags />} title="No genre data">
						Spotify didn't return genres for your most-played artists.
					</EmptyState>
				)}
			</ChartFrame>
			<ChartFrame title="Listening per year" description="Streams each year since your first listen" table={{ columns: ["Year", "Hours", "Plays"], rows: years.map((y) => [y.year, Math.round(y.ms / 3_600_000), y.plays]) }}>
				<ColumnChart
					label="Listening per year"
					formatValue={(v) => formatListening(v)}
					columns={years.map((y) => ({ key: String(y.year), label: String(y.year), value: y.ms, tooltip: `${y.year} · ${formatNumber(y.plays)} plays` }))}
				/>
			</ChartFrame>
		</div>
	);
}

/**
 * "All time" on Top charts. Spotify's own charts stop at a year, so this adds up your whole
 * listening history (imported export plus plays saved by the app).
 */
export function AllTime({ kind }: { kind: AllTimeKind }) {
	const dataset = useHistory((s) => s.dataset);
	const history = useHistoryPhase();
	if (history.phase === "error") return <ErrorState error={history.error} onRetry={history.retry} />;
	if (history.phase === "loading") return <HistorySkeleton />;
	if (history.phase === "unavailable") return <HistoryUnavailable />;
	if (!dataset?.ts.length) {
		return (
			<EmptyState
				icon={kind === "artists" ? <Mic2 /> : kind === "albums" ? <Disc3 /> : <Music2 />}
				title="All time comes from your listening history"
				className="card"
				action={
					<ButtonLink to="/import" icon={<Upload aria-hidden className="size-4" />}>
						Import your Spotify history
					</ButtonLink>
				}
			>
				Spotify's charts stop at a year. Import your Spotify data export to see every listen since your first, or let the app save new plays as you go.
			</EmptyState>
		);
	}
	return <AllTimeView ds={dataset} kind={kind} />;
}

function AllTimeView({ ds, kind }: { ds: Dataset; kind: AllTimeKind }) {
	const now = useNow(60_000);
	const genres = useAllTimeGenres(ds);
	return (
		<>
			<Summary ds={ds} genres={genres} />
			{kind === "genres" ? (
				<Genres ds={ds} genres={genres} />
			) : (
				<Rankings ds={ds} range={ALL_TIME} rangeLabel="All time" now={now} fixedKind={kind === "tracks" ? "track" : kind === "artists" ? "artist" : "album"} className="mt-0" />
			)}
		</>
	);
}
