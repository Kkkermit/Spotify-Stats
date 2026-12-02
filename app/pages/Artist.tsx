import { Disc3, ExternalLink, Play } from "lucide-react";
import { useMemo } from "react";
import { useParams } from "react-router";
import { findEntity } from "../analytics/entities";
import { artistHistory } from "../analytics/history";
import { openEntity } from "../components/history/sheetStore";
import { ChartFrame } from "../components/charts/ChartFrame";
import { AreaChart, BarList, StatTile } from "../components/charts/Charts";
import { Artwork } from "../components/media/Artwork";
import { TiltCover } from "../components/media/TiltCover";
import { CardGrid, CardGridSkeleton, MediaCard } from "../components/media/Cards";
import { TrackList } from "../components/media/TrackList";
import { Button, ButtonLink } from "../components/ui/Button";
import { Badge } from "../components/ui/Controls";
import { EmptyState, ErrorState, Skeleton } from "../components/ui/Feedback";
import { Page, Section } from "../components/ui/Layout";
import { useHistory } from "../history/store";
import { formatCompact, formatDate, formatListening, formatNumber, pluralize } from "../lib/format";
import { openExternal } from "../lib/platform";
import { usePlayer } from "../player/store";
import { useArtist, useArtistAlbums, useTopTracks } from "../spotify/queries";
import { TIME_RANGES, type Track } from "../spotify/types";

export default function Artist() {
	const { id } = useParams();
	const artist = useArtist(id);
	const albums = useArtistAlbums(id);
	const short = useTopTracks("short_term");
	const medium = useTopTracks("medium_term");
	const long = useTopTracks("long_term");
	const dataset = useHistory((s) => s.dataset);
	const playContext = usePlayer((s) => s.playContext);
	const playTracks = usePlayer((s) => s.playTracks);
	const a = artist.data;

	const inTop = useMemo(() => {
		const seen = new Set<string>();
		const out: Track[] = [];
		for (const list of [short.data, medium.data, long.data]) {
			for (const t of list ?? []) {
				if (t.artists.some((x) => x.id === id) && !seen.has(t.id)) {
					seen.add(t.id);
					out.push(t);
				}
			}
		}
		return out;
	}, [short.data, medium.data, long.data, id]);

	const ranks = TIME_RANGES.map((r) => {
		const query = r.value === "short_term" ? short : r.value === "medium_term" ? medium : long;
		const idx = query.data?.findIndex((t) => t.artists.some((x) => x.id === id)) ?? -1;
		// Until the list arrives (or if it fails) there's no rank to tell, not "Not ranked".
		const unknown = query.isPending ? "Loading…" : query.isError ? "Couldn't load right now" : null;
		return { label: r.label, rank: idx >= 0 ? idx + 1 : null, unknown };
	});

	const history = useMemo(() => (dataset && a ? artistHistory(dataset, a.name) : null), [dataset, a]);

	if (artist.isError) return <Page title="Artist"><ErrorState pageHeading error={artist.error} onRetry={() => void artist.refetch()} /></Page>;

	return (
		<Page title={a?.name ?? "Artist"}>
			<header className="relative mb-10 flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:text-left">
				{a ? (
					<TiltCover className="w-fit shrink-0 rounded-full">
						<Artwork images={a.images} size={224} round priority alt={a.name} className="size-44 shadow-pop sm:size-56" />
					</TiltCover>
				) : (
					<Skeleton className="size-44 rounded-full sm:size-56" />
				)}
				<div className="min-w-0 flex-1">
					<p className="eyebrow">Artist</p>
					<h1 tabIndex={-1} data-page-heading className="mt-2 text-4xl font-extrabold tracking-tight text-balance outline-none sm:text-6xl">
						{/* Focus lands here on navigation: until the name arrives, it says what's coming. */}
						{a?.name ?? (
							<>
								<span className="sr-only">Loading artist</span>
								{/* A set width on phones: centred, the heading is only as wide as what's in it. */}
								<Skeleton className="mx-auto h-12 w-56 max-w-full sm:mx-0 sm:w-1/2" />
							</>
						)}
					</h1>
					<div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
						{a?.genres.slice(0, 4).map((g) => <Badge key={g}>{g}</Badge>)}
						{a?.followers != null ? <Badge tone="accent">{formatCompact(a.followers)} followers</Badge> : null}
					</div>
				</div>
			</header>

			<div className="mb-8 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
				<Button size="lg" icon={<Play aria-hidden className="size-5 fill-current" />} disabled={!a} onClick={() => a && void playContext(a.uri)}>
					Play
				</Button>
				{a ? (
					<Button size="lg" variant="ghost" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(a.uri)}>
						Open in Spotify
					</Button>
				) : null}
			</div>

			<section aria-label="Your ranking" className="grid grid-cols-1 gap-4 xs:grid-cols-3">
				{ranks.map((r) => (
					<StatTile
						key={r.label}
						label={`Top tracks rank · ${r.label.toLowerCase()}`}
						value={r.unknown ? "–" : r.rank ? `#${r.rank}` : "Not ranked"}
						sub={r.unknown ?? undefined}
					/>
				))}
			</section>

			{history ? (
				<Section
					id="history"
					title={`You and ${a?.name}`}
					description="From your listening history"
					action={
						<Button
							variant="outline"
							size="sm"
							onClick={() => {
								const ref = dataset && a ? findEntity(dataset, "artist", a.name) : null;
								if (ref) openEntity({ ref });
							}}
						>
							All your stats
						</Button>
					}
				>
					<div className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-4">
						<StatTile label="Listening time" value={formatListening(history.ms)} />
						<StatTile label="Plays" value={formatNumber(history.plays)} />
						<StatTile label="All-time rank" value={history.rank ? `#${history.rank}` : "–"} sub="Among all your artists" />
						<StatTile label="First listen" value={history.firstTs ? formatDate(history.firstTs) : "–"} sub={history.lastTs ? `Last: ${formatDate(history.lastTs)}` : undefined} />
					</div>
					<div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
						{history.series.length > 1 ? (
							<ChartFrame title="Listening over time" table={{ columns: ["Month", "Minutes"], rows: history.series.map((p) => [formatDate(p.t, { month: "short", year: "numeric" }), Math.round(p.ms / 60000)]) }}>
								<AreaChart label={`Monthly listening to ${a?.name}`} points={history.series.map((p) => ({ t: p.t, v: p.ms / 60000 }))} formatX={(t) => formatDate(t, { month: "long", year: "numeric" })} formatTick={(t) => formatDate(t, { month: "short", year: "2-digit" })} formatValue={(v) => `${Math.round(v)} min`} height={200} />
							</ChartFrame>
						) : null}
						<ChartFrame title="Your most played">
							<BarList label="Most played tracks" items={history.tracks.map((t) => ({ key: t.name, label: t.name, value: t.ms, display: pluralize(t.plays, "play") }))} />
						</ChartFrame>
					</div>
				</Section>
			) : dataset === null ? (
				<div className="card mt-8 flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center">
					<p className="flex-1 text-sm text-muted">Import your listening history to see how many hours you've spent with this artist, when you first heard them and more.</p>
					<ButtonLink to="/import" size="sm" variant="outline">
						Import history
					</ButtonLink>
				</div>
			) : null}

			{inTop.length ? (
				<Section id="in-top" title="In your top tracks">
					<TrackList label={`Your top tracks by ${a?.name ?? "this artist"}`} tracks={inTop} onPlay={(t) => void playTracks(inTop, t)} />
				</Section>
			) : null}

			<Section id="albums" title="Albums and singles">
				{albums.isPending ? (
					<CardGridSkeleton count={6} />
				) : albums.isError ? (
					<ErrorState error={albums.error} onRetry={() => void albums.refetch()} />
				) : !albums.data?.length ? (
					<EmptyState icon={<Disc3 />} title="No albums found" className="py-8">
						Spotify didn't return any albums or singles for this artist.
					</EmptyState>
				) : (
					<CardGrid>
						{albums.data.map((al) => (
							<MediaCard
								key={al.id}
								to={`/album/${al.id}`}
								images={al.images}
								title={al.name}
								subtitle={[al.releaseYear, al.albumType === "single" ? "Single" : al.albumType === "compilation" ? "Compilation" : "Album"].filter(Boolean).join(" · ")}
								onPlay={() => void playContext(al.uri)}
							/>
						))}
					</CardGrid>
				)}
			</Section>
		</Page>
	);
}
