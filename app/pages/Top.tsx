import { Disc3, Mic2, Music2, Play, Shuffle, Tags } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { NavLink, Navigate, useParams } from "react-router";
import { decades, genreBreakdown, rankMovement, topAlbumsFromTracks, trackStats } from "../analytics/topLists";
import { ChartFrame, ChartFrameSkeleton } from "../components/charts/ChartFrame";
import { BarList, ColumnChart, Meter, StatTile } from "../components/charts/Charts";
import { CardGrid, CardGridSkeleton, MediaCard } from "../components/media/Cards";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { Button } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { EmptyState, ErrorState, Notice, Skeleton } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import { cn } from "../lib/cn";
import { formatDuration, formatNumber, formatPercent } from "../lib/format";
import { useScrollMore } from "../lib/hooks";
import { usePlayer } from "../player/store";
import { AllTime } from "../components/history/AllTime";
import { useSettings, type DefaultRange } from "../settings/store";
import { useTopArtists, useTopTracks } from "../spotify/queries";
import { TIME_RANGES, type TimeRange } from "../spotify/types";

const KINDS = [
	{ id: "tracks", label: "Tracks", icon: Music2 },
	{ id: "artists", label: "Artists", icon: Mic2 },
	{ id: "albums", label: "Albums", icon: Disc3 },
	{ id: "genres", label: "Genres & eras", icon: Tags },
] as const;

const LONGER: Record<TimeRange, TimeRange | null> = { short_term: "medium_term", medium_term: "long_term", long_term: null };

const RANGE_OPTIONS: { value: DefaultRange; label: string; ariaLabel: string }[] = [
	...TIME_RANGES.map((r) => ({ value: r.value, label: r.short, ariaLabel: r.label })),
	{ value: "all_time", label: "All time", ariaLabel: "All time, from your listening history" },
];

export default function Top() {
	const { kind } = useParams();
	const defaultRange = useSettings((s) => s.defaultRange);
	const [range, setRange] = useState<DefaultRange>(defaultRange);
	const kindsRef = useRef<HTMLElement>(null);
	useScrollMore(kindsRef, kind);
	const current = KINDS.find((k) => k.id === kind);
	if (!current) return <Navigate to="/top/tracks" replace />;
	const allTime = range === "all_time";
	const rangeLabel = allTime ? "All time" : (TIME_RANGES.find((r) => r.value === range) ?? TIME_RANGES[0]).label;

	return (
		<Page title={`Top ${current.label.toLowerCase()}`}>
			<PageHeader
				eyebrow="Top charts"
				title={`Your top ${current.label.toLowerCase()}`}
				description={allTime ? "Every listen since your first, from your listening history" : `Ranked by Spotify from your listening · ${rangeLabel.toLowerCase()}`}
				actions={<Segmented label="Time range" value={range} onChange={setRange} options={RANGE_OPTIONS} />}
			>
				<nav ref={kindsRef} aria-label="Chart type" className="-mx-1 flex gap-1 overflow-x-auto px-1 [scrollbar-width:none]">
					{KINDS.map(({ id, label, icon: Icon }) => (
						<NavLink
							key={id}
							to={`/top/${id}`}
							className={({ isActive }) =>
								cn(
									"inline-flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
									isActive ? "border-transparent bg-fg text-canvas" : "border-line-strong text-muted hover:border-fg hover:text-fg",
								)
							}
						>
							<Icon aria-hidden className="size-4" />
							{label}
						</NavLink>
					))}
				</nav>
			</PageHeader>
			{range === "all_time" ? (
				<AllTime kind={current.id} />
			) : kind === "tracks" ? (
				<TopTracks range={range} />
			) : kind === "artists" ? (
				<TopArtists range={range} />
			) : kind === "albums" ? (
				<TopAlbums range={range} />
			) : (
				<TopGenres range={range} />
			)}
		</Page>
	);
}

function TopTracks({ range }: { range: TimeRange }) {
	const tracks = useTopTracks(range);
	const longer = LONGER[range];
	const previous = useTopTracks(longer ?? "long_term");
	const playTracks = usePlayer((s) => s.playTracks);
	const movement = useMemo(() => (longer && tracks.data && previous.isSuccess ? rankMovement(tracks.data, previous.data) : null), [tracks.data, previous.data, previous.isSuccess, longer]);
	const stats = useMemo(() => (tracks.data ? trackStats(tracks.data) : null), [tracks.data]);

	if (tracks.isPending) {
		return (
			<>
				{/* Where Play all and Shuffle will be, so the list doesn't drop when they appear. */}
				<div aria-hidden className="mb-6 flex flex-wrap items-center gap-3">
					<Skeleton className="h-11 w-28 rounded-full" />
					<Skeleton className="h-11 w-28 rounded-full" />
				</div>
				<TrackListSkeleton rows={10} />
			</>
		);
	}
	if (tracks.isError) return <ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />;
	const list = tracks.data ?? [];
	if (!list.length) return <EmptyState icon={<Music2 />} title="Not enough listening yet">Spotify needs a little more listening history in this time range. Try a longer range.</EmptyState>;

	return (
		<>
			<div className="mb-6 flex flex-wrap items-center gap-3">
				<Button icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => void playTracks(list)}>
					Play all
				</Button>
				<Button variant="outline" icon={<Shuffle aria-hidden className="size-4" />} onClick={() => void playTracks([...list].sort(() => Math.random() - 0.5))}>
					Shuffle
				</Button>
				{stats ? (
					<p className="text-sm text-muted">
						{list.length} tracks · {formatNumber(stats.uniqueArtists)} artists · {formatDuration(stats.totalDurationMs)} total
					</p>
				) : null}
			</div>
			<TrackList
				label="Top tracks"
				tracks={list}
				onPlay={(t) => void playTracks(list, t)}
				movement={movement ? (t) => movement.get(t.id) : undefined}
				popularity
			/>
			{longer ? <p className="mt-4 text-xs text-subtle">Arrows compare each track's rank with the {(TIME_RANGES.find((r) => r.value === longer) ?? TIME_RANGES[2]).label.toLowerCase()}.</p> : null}
		</>
	);
}

function TopArtists({ range }: { range: TimeRange }) {
	const artists = useTopArtists(range);
	const playContext = usePlayer((s) => s.playContext);
	if (artists.isPending) return <CardGridSkeleton count={12} round />;
	if (artists.isError) return <ErrorState error={artists.error} onRetry={() => void artists.refetch()} />;
	const list = artists.data ?? [];
	if (!list.length) return <EmptyState icon={<Mic2 />} title="No top artists yet">Listen a bit more and check back, or pick a longer time range.</EmptyState>;
	return (
		<CardGrid>
			{list.map((a, i) => (
				<MediaCard
					key={a.id}
					to={`/artist/${a.id}`}
					images={a.images}
					title={a.name}
					subtitle={a.genres.slice(0, 2).join(", ") || "Artist"}
					round
					rank={i + 1}
					priority={i < 6}
					onPlay={() => void playContext(a.uri)}
				/>
			))}
		</CardGrid>
	);
}

function TopAlbums({ range }: { range: TimeRange }) {
	const tracks = useTopTracks(range);
	const playContext = usePlayer((s) => s.playContext);
	const albums = useMemo(() => (tracks.data ? topAlbumsFromTracks(tracks.data) : []), [tracks.data]);
	if (tracks.isPending) return <CardGridSkeleton count={12} />;
	if (tracks.isError) return <ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />;
	if (!albums.length) return <EmptyState icon={<Disc3 />} title="No top albums yet">Albums are ranked from your top tracks. Listen a bit more, or pick a longer time range.</EmptyState>;
	return (
		<>
			<Notice className="mb-6">Spotify has no “top albums” list, so these are ranked from your top 50 tracks: albums with more, higher-ranked tracks come first.</Notice>
			<CardGrid>
				{albums.map((a, i) => (
					<MediaCard
						key={a.id || a.name}
						to={`/album/${a.id}`}
						images={a.images}
						title={a.name}
						subtitle={`${a.artist}${a.releaseYear ? ` · ${a.releaseYear}` : ""}`}
						rank={i + 1}
						priority={i < 6}
						badge={<span className="text-xs text-subtle">{a.tracks === 1 ? "1 top track" : `${a.tracks} top tracks`}</span>}
						onPlay={a.uri ? () => void playContext(a.uri) : undefined}
					/>
				))}
			</CardGrid>
		</>
	);
}

function TopGenres({ range }: { range: TimeRange }) {
	const artists = useTopArtists(range);
	const tracks = useTopTracks(range);
	const genres = useMemo(() => (artists.data ? genreBreakdown(artists.data, 15) : []), [artists.data]);
	const eras = useMemo(() => (tracks.data ? decades(tracks.data) : []), [tracks.data]);
	const stats = useMemo(() => (tracks.data ? trackStats(tracks.data) : null), [tracks.data]);

	if (artists.isPending || tracks.isPending) {
		return (
			<div role="status" aria-label="Loading" className="grid grid-cols-1 gap-6 xl:grid-cols-2">
				<ChartFrameSkeleton />
				<ChartFrameSkeleton />
			</div>
		);
	}
	if (artists.isError) return <ErrorState error={artists.error} onRetry={() => void artists.refetch()} />;
	if (tracks.isError) return <ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />;
	// Nothing in either list: one explanation, not a page of zeros ("0 artists in 0 tracks").
	if (!artists.data?.length && !tracks.data?.length) {
		return (
			<EmptyState icon={<Tags />} title="Not enough listening yet">
				Genres and eras come from your top artists and tracks, which Spotify builds from a few days of listening. Try a
				longer range.
			</EmptyState>
		);
	}

	return (
		<div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
			<ChartFrame
				title="Genres"
				description="Weighted by how high each artist ranks"
				table={genres.length ? { columns: ["Genre", "Share"], rows: genres.map((g) => [g.name, formatPercent(g.weight)]) } : undefined}
			>
				{genres.length ? (
					<BarList label="Top genres" items={genres.map((g) => ({ key: g.name, label: g.name, value: g.weight, display: formatPercent(g.weight), sublabel: `${g.count} of your top artists` }))} />
				) : (
					<EmptyState icon={<Tags />} title="No genre data">
						Spotify didn't return genres for your top artists. This happens for some apps since Spotify's 2026 API changes.
					</EmptyState>
				)}
			</ChartFrame>
			<div className="grid grid-cols-1 content-start gap-6">
				<ChartFrame title="Release decades" description="When your top tracks were released" table={eras.length ? { columns: ["Decade", "Tracks"], rows: eras.map((d) => [d.label, d.count]) } : undefined}>
					{eras.length ? (
						<ColumnChart label="Top tracks by release decade" formatValue={(v) => `${v} tracks`} columns={eras.map((d) => ({ key: d.label, label: d.label, value: d.count, tooltip: d.label }))} />
					) : (
						<p className="text-sm text-muted">No release dates available.</p>
					)}
				</ChartFrame>
				{stats?.count ? (
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
						<StatTile label="Average release year" value={stats.avgReleaseYear ?? "–"} />
						<StatTile label="Average track length" value={formatDuration(stats.avgDurationMs)} />
						<div className="card p-5 sm:col-span-2">
							<div className="space-y-5">
								<Meter label="Explicit tracks" value={stats.explicitShare} valueText={formatPercent(stats.explicitShare)} />
								<Meter label="Artist variety" value={stats.diversity} valueText={`${stats.uniqueArtists} artists in ${stats.count} tracks`} />
								{stats.avgPopularity != null ? (
									<Meter label="Mainstream score" value={stats.avgPopularity / 100} valueText={`${Math.round(stats.avgPopularity)} / 100`} />
								) : (
									<p className="text-sm text-subtle">Mainstream score unavailable: Spotify stopped sharing popularity with development apps in 2026.</p>
								)}
							</div>
						</div>
					</div>
				) : null}
			</div>
		</div>
	);
}

