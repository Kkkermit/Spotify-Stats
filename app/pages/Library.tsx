import { Disc3, Heart, ListMusic, Mic2, Search, Shuffle, Play } from "lucide-react";
import { FilterInput } from "../components/ui/FilterInput";
import { matchesTrack } from "../lib/search";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { CardGrid, MediaCard } from "../components/media/Cards";
import { TrackList } from "../components/media/TrackList";
import { Button } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { EmptyState, ErrorState, SkeletonGrid, SkeletonRows } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import { formatDate, formatNumber } from "../lib/format";
import { useDebounced } from "../lib/hooks";
import { usePlayer } from "../player/store";
import { useFollowedArtists, useMe, useMyPlaylists, useSavedAlbums, useSavedTracks } from "../spotify/queries";

type Tab = "playlists" | "liked" | "albums" | "artists";
type Sort = "recent" | "name" | "size";

export default function Library() {
	const [params, setParams] = useSearchParams();
	const tab = (params.get("tab") as Tab) || "playlists";
	const setTab = (t: Tab) => setParams(t === "playlists" ? {} : { tab: t }, { replace: true });
	return (
		<Page title="Library">
			<PageHeader
				eyebrow="Your music"
				title="Library"
				actions={
					<Segmented
						label="Library section"
						value={tab}
						onChange={setTab}
						options={[
							{ value: "playlists", label: "Playlists" },
							{ value: "liked", label: "Liked songs" },
							{ value: "albums", label: "Albums" },
							{ value: "artists", label: "Artists" },
						]}
					/>
				}
			/>
			{tab === "playlists" ? <Playlists /> : tab === "liked" ? <Liked /> : tab === "albums" ? <Albums /> : <Artists />}
		</Page>
	);
}

function Playlists() {
	const { data, isPending, isError, error, refetch } = useMyPlaylists();
	const { data: me } = useMe();
	const playContext = usePlayer((s) => s.playContext);
	const [q, setQ] = useState("");
	const [sort, setSort] = useState<Sort>("recent");
	const [owner, setOwner] = useState<"all" | "mine" | "others">("all");
	const query = useDebounced(q, 150).trim().toLowerCase();

	const list = useMemo(() => {
		let items = (data ?? []).map((p, i) => ({ p, i }));
		if (owner !== "all" && me) items = items.filter(({ p }) => (owner === "mine" ? p.owner.id === me.id : p.owner.id !== me.id));
		if (query) items = items.filter(({ p }) => p.name.toLowerCase().includes(query) || p.description.toLowerCase().includes(query) || p.owner.name.toLowerCase().includes(query));
		if (sort === "name") items.sort((a, b) => a.p.name.localeCompare(b.p.name));
		else if (sort === "size") items.sort((a, b) => (b.p.trackCount ?? 0) - (a.p.trackCount ?? 0));
		return items.map(({ p }) => p);
	}, [data, query, sort, owner, me]);

	if (isPending) return <SkeletonGrid count={12} />;
	if (isError) return <ErrorState error={error} onRetry={() => void refetch()} />;
	if (!data?.length) return <EmptyState icon={<ListMusic />} title="No playlists yet">Create or follow playlists in Spotify and they'll show up here.</EmptyState>;

	return (
		<>
			<div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
				<FilterInput value={q} onChange={setQ} label="Filter playlists" placeholder={`Search ${data.length} playlists`} />
				<div className="flex flex-wrap gap-2">
					<Segmented size="sm" label="Owner" value={owner} onChange={setOwner} options={[{ value: "all", label: "All" }, { value: "mine", label: "By you" }, { value: "others", label: "Followed" }]} />
					<Segmented size="sm" label="Sort playlists" value={sort} onChange={setSort} options={[{ value: "recent", label: "Recent" }, { value: "name", label: "A–Z" }, { value: "size", label: "Size" }]} />
				</div>
			</div>
			<p className="sr-only" role="status">
				{list.length} playlists shown
			</p>
			{list.length ? (
				<CardGrid>
					{list.map((p, i) => (
						<MediaCard
							key={p.id}
							to={`/playlist/${p.id}`}
							images={p.images}
							title={p.name}
							priority={i < 8}
							subtitle={`${p.trackCount != null ? `${formatNumber(p.trackCount)} tracks · ` : ""}${p.owner.name}`}
							onPlay={() => void playContext(p.uri)}
						/>
					))}
				</CardGrid>
			) : (
				<EmptyState icon={<Search />} title="No matching playlists">Try a different search or filter.</EmptyState>
			)}
		</>
	);
}

function Liked() {
	const { data, isPending, isError, error, refetch, progress } = useSavedTracks();
	const playTracks = usePlayer((s) => s.playTracks);
	const [q, setQ] = useState("");
	const query = useDebounced(q, 150).trim();
	const tracks = useMemo(() => (data?.items ?? []).map((s) => s.track), [data]);
	const filtered = useMemo(() => tracks.filter((t) => matchesTrack(t, query)), [tracks, query]);
	const addedAt = useMemo(() => new Map((data?.items ?? []).map((s) => [s.track.id, s.addedAt])), [data]);

	if (isPending)
		return (
			<div>
				<p role="status" className="mb-4 text-sm text-muted">
					Loading liked songs{progress.total ? ` · ${formatNumber(progress.loaded)} of ${formatNumber(progress.total)}` : "…"}
				</p>
				<SkeletonRows rows={8} />
			</div>
		);
	if (isError) return <ErrorState error={error} onRetry={() => void refetch()} />;
	if (!tracks.length) return <EmptyState icon={<Heart />} title="No liked songs">Tap the heart on songs in Spotify to save them.</EmptyState>;

	return (
		<>
			<div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<FilterInput value={q} onChange={setQ} label="Filter liked songs" placeholder={`Search ${formatNumber(tracks.length)} liked songs`} />
				<div className="flex gap-2">
					<Button icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => void playTracks(filtered)}>
						Play
					</Button>
					<Button variant="outline" icon={<Shuffle aria-hidden className="size-4" />} onClick={() => void playTracks([...filtered].sort(() => Math.random() - 0.5))}>
						Shuffle
					</Button>
				</div>
			</div>
			<p role="status" className="mb-2 text-sm text-muted">
				{query ? `${formatNumber(filtered.length)} of ${formatNumber(tracks.length)} songs` : `${formatNumber(tracks.length)} songs`}
			</p>
			<TrackList
				label="Liked songs"
				tracks={filtered}
				onPlay={(t) => void playTracks(filtered, t)}
				extra={(t) => {
					const at = addedAt.get(t.id);
					return at ? formatDate(Date.parse(at)) : "";
				}}
			/>
		</>
	);
}

function Albums() {
	const { data, isPending, isError, error, refetch } = useSavedAlbums();
	const playContext = usePlayer((s) => s.playContext);
	if (isPending) return <SkeletonGrid count={12} />;
	if (isError) return <ErrorState error={error} onRetry={() => void refetch()} />;
	if (!data?.length) return <EmptyState icon={<Disc3 />} title="No saved albums">Albums you save in Spotify will appear here.</EmptyState>;
	return (
		<CardGrid>
			{data.map(({ album }, i) => (
				<MediaCard key={album.id} to={`/album/${album.id}`} images={album.images} title={album.name} priority={i < 8} subtitle={`${album.artists.map((a) => a.name).join(", ")}${album.releaseYear ? ` · ${album.releaseYear}` : ""}`} onPlay={() => void playContext(album.uri)} />
			))}
		</CardGrid>
	);
}

function Artists() {
	const { data, isPending, isError, error, refetch } = useFollowedArtists();
	const playContext = usePlayer((s) => s.playContext);
	if (isPending) return <SkeletonGrid count={12} round />;
	if (isError) return <ErrorState error={error} onRetry={() => void refetch()} />;
	if (!data?.length) return <EmptyState icon={<Mic2 />} title="Not following any artists">Follow artists in Spotify to see them here.</EmptyState>;
	return (
		<CardGrid>
			{data.map((a, i) => (
				<MediaCard key={a.id} to={`/artist/${a.id}`} images={a.images} title={a.name} round priority={i < 8} subtitle={a.genres[0] ?? "Artist"} onPlay={() => void playContext(a.uri)} />
			))}
		</CardGrid>
	);
}
