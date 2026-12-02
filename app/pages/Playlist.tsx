import { ArrowDownUp, ChartColumn, ExternalLink, FolderPlus, ListMusic, Pin, PinOff, Play, Shuffle, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useParams } from "react-router";
import { decades, trackStats } from "../analytics/topLists";
import { ChartFrame } from "../components/charts/ChartFrame";
import { AreaChart, BarList, ColumnChart, Meter, StatTile } from "../components/charts/Charts";
import { Artwork } from "../components/media/Artwork";
import { TiltCover } from "../components/media/TiltCover";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { Button } from "../components/ui/Button";
import { Badge, Select } from "../components/ui/Controls";
import { EmptyState, ErrorState, Skeleton, SkeletonRows } from "../components/ui/Feedback";
import { Page } from "../components/ui/Layout";
import { cn } from "../lib/cn";
import { formatDate, formatDuration, formatListening, formatNumber, formatPercent } from "../lib/format";
import { useDebounced } from "../lib/hooks";
import { openExternal } from "../lib/platform";
import { usePlayer } from "../player/store";
import { usePlaylistSort, type PlaylistSort } from "../settings/playlistPrefs";
import { usePlaylist, usePlaylistItems } from "../spotify/queries";
import type { PlaylistItem } from "../spotify/types";
import { FilterInput } from "../components/ui/FilterInput";
import { AddToFolderDialog } from "../components/library/PlaylistFolders";
import { useShelf } from "../library/shelf";
import { usePinToggle } from "../library/usePinToggle";
import { matchesTrack } from "../lib/search";

const SORTS: { value: PlaylistSort; label: string }[] = [
	{ value: "position", label: "Playlist order" },
	{ value: "title", label: "Title" },
	{ value: "artist", label: "Artist" },
	{ value: "album", label: "Album" },
	{ value: "added", label: "Date added" },
	{ value: "duration", label: "Duration" },
];

function sortItems(items: PlaylistItem[], key: PlaylistSort, desc: boolean): PlaylistItem[] {
	if (key === "position") return desc ? [...items].reverse() : items;
	const val = (i: PlaylistItem): string | number => {
		switch (key) {
			case "title":
				return i.track.name.toLowerCase();
			case "artist":
				return (i.track.artists[0]?.name ?? "").toLowerCase();
			case "album":
				return i.track.album.name.toLowerCase();
			case "added":
				return i.addedAt ? Date.parse(i.addedAt) : 0;
			default:
				return i.track.durationMs;
		}
	};
	const sorted = [...items].sort((a, b) => {
		const x = val(a);
		const y = val(b);
		return x < y ? -1 : x > y ? 1 : 0;
	});
	return desc ? sorted.reverse() : sorted;
}

/** "Add to folder", "In Chill", or "In Chill +2". */
function folderLabel(names: string[]): string {
	if (!names.length) return "Add to folder";
	return `In ${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ""}`;
}

export default function Playlist() {
	const { id } = useParams();
	// A fresh view per playlist: a search or open panel must not carry over to the next one.
	return <PlaylistView key={id} id={id} />;
}

function PlaylistView({ id }: { id: string | undefined }) {
	const playlist = usePlaylist(id);
	const items = usePlaylistItems(id);
	const playContext = usePlayer((s) => s.playContext);
	const playTracks = usePlayer((s) => s.playTracks);
	const [q, setQ] = useState("");
	// Remembered per playlist, so coming back shows it the way it was left.
	const { sort, desc, setSort, setDesc } = usePlaylistSort(id);
	const [showStats, setShowStats] = useState(false);
	const [foldering, setFoldering] = useState(false);
	const shelf = useShelf();
	const togglePin = usePinToggle();
	const query = useDebounced(q, 120).trim();

	const all = useMemo(() => items.data ?? [], [items.data]);
	const view = useMemo(() => sortItems(all.filter((i) => matchesTrack(i.track, query)), sort, desc), [all, query, sort, desc]);
	const tracks = useMemo(() => view.map((i) => i.track), [view]);
	const totalMs = useMemo(() => all.reduce((n, i) => n + i.track.durationMs, 0), [all]);
	const p = playlist.data;
	const pinned = p ? shelf.isPinned({ kind: "playlist", id: p.id }) : false;

	if (playlist.isError) return <Page title="Playlist"><ErrorState pageHeading error={playlist.error} onRetry={() => void playlist.refetch()} /></Page>;

	const playFrom = (startUri?: string) => {
		if (p && sort === "position" && !desc && !query) void playContext(p.uri, { offsetUri: startUri });
		else void playTracks(tracks, startUri ? tracks.find((t) => t.uri === startUri) : undefined);
	};

	return (
		<Page title={p?.name ?? "Playlist"}>
			<header className="mb-8 flex flex-col gap-6 sm:flex-row sm:items-end">
				{p ? (
					<TiltCover className="w-fit shrink-0 rounded-xl">
						<Artwork images={p.images} size={224} priority className="size-44 shadow-pop sm:size-56" alt={`Cover of ${p.name}`} />
					</TiltCover>
				) : (
					<Skeleton className="size-44 rounded-xl sm:size-56" />
				)}
				<div className="min-w-0 flex-1">
					<p className="eyebrow">{p?.collaborative ? "Collaborative playlist" : p?.public === false ? "Private playlist" : "Playlist"}</p>
					<h1 tabIndex={-1} data-page-heading className="mt-2 text-3xl font-extrabold tracking-tight text-balance outline-none sm:text-5xl">
						{/* Focus lands here on navigation: until the name arrives, it says what's coming. */}
						{p?.name ?? (
							<>
								<span className="sr-only">Loading playlist</span>
								<Skeleton className="h-10 w-2/3" />
							</>
						)}
					</h1>
					{p?.description ? <p className="mt-3 line-clamp-2 max-w-3xl text-muted [overflow-wrap:anywhere]">{p.description}</p> : null}
					<p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted [overflow-wrap:anywhere]">
						{p ? (
							<>
								<span className="font-semibold text-fg">{p.owner.name}</span>
								<span aria-hidden>·</span>
								<span>{formatNumber(p.trackCount ?? all.length)} tracks</span>
							</>
						) : (
							// Not "0 tracks" while the playlist is still on its way.
							<Skeleton className="h-4 w-40" />
						)}
						{all.length ? (
							<>
								<span aria-hidden>·</span>
								<span>{formatListening(totalMs)}</span>
							</>
						) : null}
					</p>
				</div>
			</header>

			<div className="mb-6 flex flex-wrap items-center gap-3">
				<Button size="lg" icon={<Play aria-hidden className="size-5 fill-current" />} onClick={() => playFrom()} disabled={!p}>
					Play
				</Button>
				<Button size="lg" variant="outline" icon={<Shuffle aria-hidden className="size-5" />} disabled={!p} onClick={() => p && void playContext(p.uri, { shuffle: true })}>
					Shuffle
				</Button>
				<Button variant="ghost" icon={<ChartColumn aria-hidden className="size-4" />} aria-expanded={showStats} aria-controls="playlist-stats" onClick={() => setShowStats((s) => !s)}>
					{showStats ? "Hide stats" : "Playlist stats"}
				</Button>
				{p && shelf.account ? (
					<>
						<Button
							variant="ghost"
							icon={pinned ? <PinOff aria-hidden className="size-4" /> : <Pin aria-hidden className="size-4" />}
							onClick={() => togglePin({ kind: "playlist", playlist: p })}
						>
							{pinned ? "Unpin" : "Pin"}
						</Button>
						<Button variant="ghost" icon={<FolderPlus aria-hidden className="size-4" />} onClick={() => setFoldering(true)}>
							{folderLabel(shelf.foldersWith(p.id).map((f) => f.name))}
						</Button>
					</>
				) : null}
				{p ? (
					<Button variant="ghost" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(p.uri)}>
						Open in Spotify
					</Button>
				) : null}
			</div>
			<AddToFolderDialog playlist={p ?? null} open={foldering} onClose={() => setFoldering(false)} />

			{showStats ? (
				<div id="playlist-stats" className="mb-8 animate-rise">
					{all.length ? <PlaylistStats items={all} /> : <SkeletonRows rows={3} />}
				</div>
			) : null}

			<div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
				<FilterInput value={q} onChange={setQ} label="Search this playlist" placeholder="Search in playlist" />
				<div className="flex items-center gap-2">
					<Select label="Sort by" value={sort} onChange={setSort} options={SORTS} className="w-44" />
					<button
						type="button"
						onClick={() => setDesc(!desc)}
						aria-label="Sort descending"
						aria-pressed={desc}
						// The tip names the toggle, as its accessible name does, and adds whether it's on.
						data-tip="Sort descending"
						data-tip-state={desc ? "on" : "off"}
						className={cn("grid size-10 place-items-center rounded-full border border-line-strong text-muted transition-colors hover:text-fg", desc && "text-fg")}
					>
						<ArrowDownUp aria-hidden className={cn("size-4 transition-transform", desc && "rotate-180")} />
					</button>
				</div>
			</div>

			{items.isPending ? (
				<div>
					<p role="status" className="mb-2 px-2 text-sm text-muted">
						Loading tracks{items.progress.total ? ` · ${formatNumber(items.progress.loaded)} of ${formatNumber(items.progress.total)}` : "…"}
					</p>
					<TrackListSkeleton rows={8} />
				</div>
			) : items.isError ? (
				<ErrorState error={items.error} onRetry={() => void items.refetch()} />
			) : !all.length ? (
				<EmptyState icon={<ListMusic />} title="This playlist is empty" />
			) : (
				<>
					<p role="status" className="mb-2 px-2 text-sm text-muted">
						{query ? `${formatNumber(view.length)} of ${formatNumber(all.length)} tracks match “${query}”` : `${formatNumber(all.length)} tracks`}
					</p>
					{view.length ? (
						<TrackList
							label={`Tracks in ${p?.name ?? "playlist"}`}
							tracks={tracks}
							onPlay={(t) => playFrom(t.uri)}
							extra={(_, i) => {
								const addedAt = view[i]?.addedAt;
								return addedAt ? formatDate(Date.parse(addedAt)) : "";
							}}
							numbering={(i) => (sort === "position" && !desc ? all.indexOf(view[i]) + 1 : i + 1)}
						/>
					) : (
						<EmptyState title="No matches">Nothing in this playlist matches “{query}”.</EmptyState>
					)}
				</>
			)}
		</Page>
	);
}

function PlaylistStats({ items }: { items: PlaylistItem[] }) {
	const tracks = useMemo(() => items.map((i) => i.track), [items]);
	const stats = useMemo(() => trackStats(tracks), [tracks]);
	const eras = useMemo(() => decades(tracks), [tracks]);
	const artists = useMemo(() => {
		const map = new Map<string, { name: string; id: string; count: number }>();
		for (const t of tracks) {
			const a = t.artists[0];
			if (!a) continue;
			const row = map.get(a.name) ?? { name: a.name, id: a.id, count: 0 };
			row.count++;
			map.set(a.name, row);
		}
		return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 8);
	}, [tracks]);
	const added = useMemo(() => {
		const months = new Map<number, number>();
		for (const i of items) {
			if (!i.addedAt) continue;
			const d = new Date(i.addedAt);
			const key = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
			months.set(key, (months.get(key) ?? 0) + 1);
		}
		const keys = [...months.keys()].sort((a, b) => a - b);
		if (keys.length < 2) return [];
		const out: { t: number; v: number }[] = [];
		const end = new Date(keys[keys.length - 1]);
		for (let d = new Date(keys[0]); d <= end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) out.push({ t: d.getTime(), v: months.get(d.getTime()) ?? 0 });
		return out;
	}, [items]);

	return (
		<div className="grid grid-cols-1 gap-6">
			<div className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-4">
				<StatTile label="Total length" value={formatListening(stats.totalDurationMs)} />
				<StatTile label="Average track" value={formatDuration(stats.avgDurationMs)} />
				<StatTile label="Artists" icon={<Users />} value={formatNumber(stats.uniqueArtists)} sub={`${formatPercent(stats.diversity)} variety`} />
				<StatTile label="Average release year" value={stats.avgReleaseYear ?? "–"} />
			</div>
			<div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
				<ChartFrame title="Most featured artists" table={{ columns: ["Artist", "Tracks"], rows: artists.map((a) => [a.name, a.count]) }}>
					<BarList label="Most featured artists" items={artists.map((a) => ({ key: a.name, label: a.name, value: a.count, display: `${a.count} tracks`, href: a.id ? `/artist/${a.id}` : undefined }))} />
				</ChartFrame>
				<ChartFrame title="Release decades" table={{ columns: ["Decade", "Tracks"], rows: eras.map((d) => [d.label, d.count]) }}>
					{eras.length ? <ColumnChart label="Tracks by release decade" formatValue={(v) => `${v} tracks`} columns={eras.map((d) => ({ key: d.label, label: d.label, value: d.count, tooltip: d.label }))} /> : <p className="text-sm text-muted">No release dates.</p>}
					<div className="mt-6 space-y-4">
						<Meter label="Explicit" value={stats.explicitShare} valueText={formatPercent(stats.explicitShare)} />
						{stats.avgPopularity != null ? <Meter label="Mainstream score" value={stats.avgPopularity / 100} valueText={`${Math.round(stats.avgPopularity)} / 100`} /> : null}
					</div>
				</ChartFrame>
				{added.length ? (
					<ChartFrame className="lg:col-span-2" title="Tracks added over time" table={{ columns: ["Month", "Tracks added"], rows: added.map((a) => [formatDate(a.t, { month: "short", year: "numeric" }), a.v]) }}>
						<AreaChart label="Tracks added per month" points={added} formatX={(t) => formatDate(t, { month: "long", year: "numeric" })} formatTick={(t) => formatDate(t, { month: "short", year: "2-digit" })} formatValue={(v) => String(Math.round(v))} height={200} />
					</ChartFrame>
				) : null}
			</div>
			<Badge className="justify-self-start">Stats cover all {formatNumber(items.length)} tracks</Badge>
		</div>
	);
}
