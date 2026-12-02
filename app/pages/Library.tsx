import { ChevronLeft, Disc3, Folder as FolderIcon, FolderPlus, Heart, ListMusic, Mic2, Pencil, Pin, PinOff, Play, Search, Shuffle, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { AddToFolderDialog, FolderNameDialog, PlaylistCardMenu } from "../components/library/PlaylistFolders";
import { CardGrid, CardGridSkeleton, MediaCard } from "../components/media/Cards";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { Button } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { Dialog, DialogActions } from "../components/ui/Dialog";
import { EmptyState, ErrorState } from "../components/ui/Feedback";
import { FilterInput } from "../components/ui/FilterInput";
import { Page, PageHeader } from "../components/ui/Layout";
import { formatDate, formatNumber } from "../lib/format";
import { useDebounced } from "../lib/hooks";
import { toast } from "../lib/notify";
import { matchesTrack } from "../lib/search";
import { useShelf, type Folder } from "../library/shelf";
import { usePinToggle } from "../library/usePinToggle";
import { usePlayer } from "../player/store";
import { useFollowedArtists, useMe, useMyPlaylists, useSavedAlbums, useSavedTracks } from "../spotify/queries";
import type { Playlist } from "../spotify/types";

type Tab = "playlists" | "liked" | "albums" | "artists";
type Sort = "recent" | "name" | "size";

const TABS: { value: Tab; label: string }[] = [
	{ value: "playlists", label: "Playlists" },
	{ value: "liked", label: "Liked songs" },
	{ value: "albums", label: "Albums" },
	{ value: "artists", label: "Artists" },
];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.value === v);

export default function Library() {
	const [params, setParams] = useSearchParams();
	// An unknown ?tab= (an old or hand-typed link) falls back to playlists, so one tab is always selected.
	const requested = params.get("tab");
	const tab: Tab = isTab(requested) ? requested : "playlists";
	const setTab = (t: Tab) => setParams(t === "playlists" ? {} : { tab: t }, { replace: true });
	return (
		<Page title="Library">
			<PageHeader
				eyebrow="Your music"
				title="Library"
				actions={
					<Segmented label="Library section" value={tab} onChange={setTab} options={TABS} />
				}
			/>
			{tab === "playlists" ? <Playlists /> : tab === "liked" ? <Liked /> : tab === "albums" ? <Albums /> : <Artists />}
		</Page>
	);
}

/**
 * Your folders, as a row of tiles above the playlists. Each counts its playlists still in your
 * library (as the folder itself shows), not ones since deleted or unfollowed in Spotify.
 */
function FolderTiles({ folders, library, onNew }: { folders: Folder[]; library: Playlist[]; onNew: () => void }) {
	const shelf = useShelf();
	const ids = useMemo(() => new Set(library.map((p) => p.id)), [library]);
	return (
		<section aria-label="Folders" className="mb-6">
			<ul className="flex flex-wrap gap-2">
				{folders.map((f) => (
					<li key={f.id}>
						<Link
							to={`/library?folder=${encodeURIComponent(f.id)}`}
							className="flex h-11 items-center gap-2.5 rounded-xl border border-line bg-[var(--card)] px-3.5 text-sm font-semibold transition-colors hover:border-line-strong hover:bg-surface-2"
						>
							<FolderIcon aria-hidden className="size-4 text-accent-text" />
							<span className="max-w-48 truncate">{f.name}</span>
							<span className="text-xs font-medium text-subtle tabular-nums">{f.playlists.filter((id) => ids.has(id)).length}</span>
							{shelf.isPinned({ kind: "folder", id: f.id }) ? <Pin aria-label="Pinned" className="size-3.5 text-muted" /> : null}
						</Link>
					</li>
				))}
				<li>
					<button
						type="button"
						onClick={onNew}
						className="flex h-11 items-center gap-2 rounded-xl border border-dashed border-line-strong px-3.5 text-sm font-semibold text-muted transition-colors hover:border-fg hover:text-fg"
					>
						<FolderPlus aria-hidden className="size-4" /> New folder
					</button>
				</li>
			</ul>
		</section>
	);
}

/** Inside a folder: its name, and pin, rename and delete. */
function FolderHeader({ folder, count, onRename, onDelete }: { folder: Folder; count: number; onRename: () => void; onDelete: () => void }) {
	const shelf = useShelf();
	const togglePin = usePinToggle();
	const pinned = shelf.isPinned({ kind: "folder", id: folder.id });
	return (
		<div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
			<div className="min-w-0">
				<Link to="/library" className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-fg">
					<ChevronLeft aria-hidden className="size-4" /> All playlists
				</Link>
				<h2 className="mt-1 flex items-center gap-2 text-2xl font-extrabold tracking-tight">
					<FolderIcon aria-hidden className="size-6 shrink-0 text-accent-text" />
					<span className="truncate">{folder.name}</span>
				</h2>
				<p className="mt-0.5 text-sm text-muted">
					{count} {count === 1 ? "playlist" : "playlists"}
				</p>
			</div>
			<div className="flex flex-wrap gap-2">
				<Button variant="outline" size="sm" icon={pinned ? <PinOff aria-hidden className="size-4" /> : <Pin aria-hidden className="size-4" />} onClick={() => togglePin({ kind: "folder", folder })}>
					{pinned ? "Unpin" : "Pin to sidebar"}
				</Button>
				<Button variant="ghost" size="sm" icon={<Pencil aria-hidden className="size-4" />} onClick={onRename}>
					Rename
				</Button>
				<Button variant="ghost" size="sm" icon={<Trash2 aria-hidden className="size-4" />} onClick={onDelete}>
					Delete
				</Button>
			</div>
		</div>
	);
}

function Playlists() {
	const { data, isPending, isError, error, refetch } = useMyPlaylists();
	const { data: me } = useMe();
	const playContext = usePlayer((s) => s.playContext);
	const [params] = useSearchParams();
	const shelf = useShelf();
	const folder = shelf.folders.find((f) => f.id === params.get("folder"));
	const [q, setQ] = useState("");
	const [sort, setSort] = useState<Sort>("recent");
	const [owner, setOwner] = useState<"all" | "mine" | "others">("all");
	const [addTo, setAddTo] = useState<Playlist | null>(null);
	const [naming, setNaming] = useState<"new" | "rename" | null>(null);
	const [deleting, setDeleting] = useState(false);
	const query = useDebounced(q, 150).trim().toLowerCase();
	const { rememberLabels } = shelf;

	// Keep pinned and foldered playlists' names and pictures fresh for the sidebar.
	useEffect(() => {
		if (data) rememberLabels(data);
		// eslint-disable-next-line react-hooks/exhaustive-deps -- rememberLabels is rebuilt each render; the account is what matters
	}, [data, shelf.account]);

	const list = useMemo(() => {
		let items = (data ?? []).map((p, i) => ({ p, i }));
		if (folder) {
			const order = new Map(folder.playlists.map((id, i) => [id, i]));
			items = items.filter(({ p }) => order.has(p.id)).sort((a, b) => (order.get(a.p.id) ?? 0) - (order.get(b.p.id) ?? 0));
		}
		if (owner !== "all" && me) items = items.filter(({ p }) => (owner === "mine" ? p.owner.id === me.id : p.owner.id !== me.id));
		if (query) items = items.filter(({ p }) => p.name.toLowerCase().includes(query) || p.description.toLowerCase().includes(query) || p.owner.name.toLowerCase().includes(query));
		if (sort === "name") items.sort((a, b) => a.p.name.localeCompare(b.p.name));
		else if (sort === "size") items.sort((a, b) => (b.p.trackCount ?? 0) - (a.p.trackCount ?? 0));
		return items.map(({ p }) => p);
	}, [data, query, sort, owner, me, folder]);

	if (isPending) return <CardGridSkeleton count={12} />;
	if (isError) return <ErrorState error={error} onRetry={() => void refetch()} />;
	if (!data?.length) return <EmptyState icon={<ListMusic />} title="No playlists yet">Create or follow playlists in Spotify and they'll show up here.</EmptyState>;
	const inFolder = folder ? data.filter((p) => folder.playlists.includes(p.id)).length : 0;

	return (
		<>
			{folder ? (
				<FolderHeader folder={folder} count={inFolder} onRename={() => setNaming("rename")} onDelete={() => setDeleting(true)} />
			) : (
				<FolderTiles folders={shelf.folders} library={data} onNew={() => setNaming("new")} />
			)}
			<div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
				<FilterInput value={q} onChange={setQ} label="Filter playlists" placeholder={folder ? `Search ${inFolder} playlists in ${folder.name}` : `Search ${data.length} playlists`} />
				<div className="flex flex-wrap gap-2">
					<Segmented size="sm" label="Owner" value={owner} onChange={setOwner} options={[{ value: "all", label: "All" }, { value: "mine", label: "By you" }, { value: "others", label: "Followed" }]} />
					<Segmented size="sm" label="Sort playlists" value={sort} onChange={setSort} options={[{ value: "recent", label: folder ? "Added" : "Recent" }, { value: "name", label: "A–Z" }, { value: "size", label: "Size" }]} />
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
							menu={<PlaylistCardMenu playlist={p} folder={folder} onAddToFolder={() => setAddTo(p)} />}
						/>
					))}
				</CardGrid>
			) : folder && !inFolder ? (
				<EmptyState icon={<FolderIcon />} title="This folder is empty">
					Open a playlist's ⋯ menu and choose Add to folder.
				</EmptyState>
			) : (
				<EmptyState icon={<Search />} title="No matching playlists">Try a different search or filter.</EmptyState>
			)}
			<AddToFolderDialog playlist={addTo} open={addTo !== null} onClose={() => setAddTo(null)} />
			<FolderNameDialog open={naming !== null} folder={naming === "rename" ? folder : undefined} onClose={() => setNaming(null)} />
			{folder ? (
				<Dialog open={deleting} onClose={() => setDeleting(false)} title={`Delete ${folder.name}?`} description="The folder goes; its playlists stay in your library and in Spotify.">
					<DialogActions>
						<Button variant="ghost" onClick={() => setDeleting(false)}>
							Cancel
						</Button>
						<DeleteFolderButton folder={folder} onDone={() => setDeleting(false)} />
					</DialogActions>
				</Dialog>
			) : null}
		</>
	);
}

function DeleteFolderButton({ folder, onDone }: { folder: Folder; onDone: () => void }) {
	const shelf = useShelf();
	const [, setParams] = useSearchParams();
	return (
		<Button
			icon={<Trash2 aria-hidden className="size-4" />}
			onClick={() => {
				shelf.deleteFolder(folder.id);
				onDone();
				setParams({}, { replace: true });
				toast(`Deleted ${folder.name}`, { tone: "success" });
			}}
		>
			Delete folder
		</Button>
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
				<p role="status" className="mb-2 px-2 text-sm text-muted">
					Loading liked songs{progress.total ? ` · ${formatNumber(progress.loaded)} of ${formatNumber(progress.total)}` : "…"}
				</p>
				<TrackListSkeleton rows={8} />
			</div>
		);
	if (isError) return <ErrorState error={error} onRetry={() => void refetch()} />;
	if (!tracks.length) return <EmptyState icon={<Heart />} title="No liked songs">Tap the heart on a song, here or in Spotify, to save it.</EmptyState>;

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
			<p role="status" className="mb-2 px-2 text-sm text-muted">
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
	if (isPending) return <CardGridSkeleton count={12} />;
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
	if (isPending) return <CardGridSkeleton count={12} round />;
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
