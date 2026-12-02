import { Heart, Library, ListMusic, Search as SearchIcon, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Artwork } from "../components/media/Artwork";
import { CardGrid, MediaCard } from "../components/media/Cards";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { Button } from "../components/ui/Button";
import { EmptyState, ErrorState, Spinner } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { formatNumber } from "../lib/format";
import { useDebounced } from "../lib/hooks";
import { matchesTrack } from "../lib/search";
import { usePlayer } from "../player/store";
import { useMyPlaylists, useRecentlyPlayed, useSavedTracks, useSearch, useTopTracks } from "../spotify/queries";
import type { Playlist, Track } from "../spotify/types";

export default function Search() {
	const [params, setParams] = useSearchParams();
	const [q, setQ] = useState(params.get("q") ?? "");
	const [includeLiked, setIncludeLiked] = useState(false);
	const term = useDebounced(q, 300).trim();
	const inputRef = useRef<HTMLInputElement>(null);
	const playTracks = usePlayer((s) => s.playTracks);
	const playContext = usePlayer((s) => s.playContext);

	useEffect(() => {
		inputRef.current?.focus();
	}, []);
	useEffect(() => {
		setParams(term ? { q: term } : {}, { replace: true });
	}, [term, setParams]);

	const remote = useSearch(term);
	const playlists = useMyPlaylists();
	const s1 = useTopTracks("short_term");
	const s2 = useTopTracks("medium_term");
	const s3 = useTopTracks("long_term");
	const recent = useRecentlyPlayed();
	const liked = useSavedTracks(includeLiked);

	const local = useMemo(() => {
		if (term.length < 2) return { tracks: [] as Track[], playlists: [] as Playlist[] };
		const seen = new Set<string>();
		const pool: Track[] = [];
		for (const t of [...(s1.data ?? []), ...(s2.data ?? []), ...(s3.data ?? []), ...(recent.data ?? []).map((r) => r.track), ...(liked.data?.items ?? []).map((s) => s.track)]) {
			if (!seen.has(t.id)) {
				seen.add(t.id);
				pool.push(t);
			}
		}
		const needle = term.toLowerCase();
		return {
			tracks: pool.filter((t) => matchesTrack(t, term)).slice(0, 30),
			playlists: (playlists.data ?? []).filter((p) => p.name.toLowerCase().includes(needle) || p.description.toLowerCase().includes(needle)),
		};
	}, [term, s1.data, s2.data, s3.data, recent.data, liked.data, playlists.data]);

	const r = remote.data;
	return (
		<Page title={term ? `Search: ${term}` : "Search"}>
			<PageHeader eyebrow="Find anything" title="Search" description="Your library, playlists and the whole Spotify catalogue." />
			<form role="search" onSubmit={(e) => e.preventDefault()} className="mb-8">
				<label className="flex h-14 items-center gap-3 rounded-full border border-line-strong bg-surface-2 px-5 transition-colors focus-within:border-fg">
					<SearchIcon aria-hidden className="size-5 text-muted" />
					<span className="sr-only">Search</span>
					<input
						ref={inputRef}
						id="search-page-input"
						type="search"
						value={q}
						onChange={(e) => setQ(e.target.value)}
						placeholder="What do you want to find?"
						className="min-w-0 flex-1 bg-transparent text-lg placeholder:text-subtle focus:outline-none [&::-webkit-search-cancel-button]:hidden"
					/>
					{remote.isFetching ? <Spinner label="Searching" /> : null}
					{q ? (
						<button type="button" aria-label="Clear search" data-tip="Clear search" onClick={() => setQ("")} className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-fg">
							<X aria-hidden className="size-5" />
						</button>
					) : null}
				</label>
			</form>

			{term.length < 2 ? (
				<EmptyState icon={<SearchIcon />} title="Start typing to search">
					Search songs, artists, albums and playlists. Results from your own library show first.
				</EmptyState>
			) : (
				<>
					<Section
						id="library-results"
						title="In your library"
						description="Top tracks, recent plays, playlists and liked songs"
						action={
							!includeLiked ? (
								<Button size="sm" variant="outline" icon={<Heart aria-hidden className="size-4" />} onClick={() => setIncludeLiked(true)}>
									Include liked songs
								</Button>
							) : liked.isFetching ? (
								<span role="status" className="text-sm text-muted">
									Loading liked songs {liked.progress.total ? `${formatNumber(liked.progress.loaded)}/${formatNumber(liked.progress.total)}` : ""}
								</span>
							) : null
						}
					>
						{local.playlists.length ? (
							<ul className="mb-6 flex flex-wrap gap-2">
								{local.playlists.slice(0, 12).map((p) => (
									// A name too long for the row (one long word, even) is cut with an ellipsis
									// rather than pushing the page sideways.
									<li key={p.id} className="max-w-full min-w-0">
										<Link to={`/playlist/${p.id}`} className="flex max-w-full items-center gap-2 rounded-full border border-line-strong py-1 pr-4 pl-1 text-sm font-semibold transition-colors hover:border-fg hover:bg-surface-2">
											<Artwork images={p.images} size={28} className="size-7 rounded-full" />
											<span className="truncate">{p.name}</span>
										</Link>
									</li>
								))}
							</ul>
						) : null}
						{local.tracks.length ? (
							<TrackList label="Matching tracks in your library" tracks={local.tracks} onPlay={(t) => void playTracks(local.tracks, t)} />
						) : [s1, s2, s3, recent, playlists].some((query) => query.isPending) ? (
							// Not "nothing matches" before your library has even arrived.
							<TrackListSkeleton rows={3} />
						) : (
							<EmptyState icon={<Library />} title="Nothing in your library matches" className="py-8" />
						)}
					</Section>

					<Section id="spotify-results" title="On Spotify">
						{remote.isPending ? (
							<TrackListSkeleton rows={5} />
						) : remote.isError ? (
							<ErrorState error={remote.error} onRetry={() => void remote.refetch()} />
						) : r && (r.tracks.length || r.artists.length || r.albums.length || r.playlists.length) ? (
							<div className="space-y-10">
								{r.tracks.length ? <TrackList label="Songs on Spotify" tracks={r.tracks} onPlay={(t) => void playTracks(r.tracks, t)} /> : null}
								{r.artists.length ? (
									<div>
										<h3 className="mb-3 text-lg font-bold">Artists</h3>
										<CardGrid dense>
											{r.artists.map((a) => (
												<MediaCard key={a.id} to={`/artist/${a.id}`} images={a.images} title={a.name} subtitle="Artist" round onPlay={() => void playContext(a.uri)} />
											))}
										</CardGrid>
									</div>
								) : null}
								{r.albums.length ? (
									<div>
										<h3 className="mb-3 text-lg font-bold">Albums</h3>
										<CardGrid dense>
											{r.albums.map((a) => (
												<MediaCard key={a.id} to={`/album/${a.id}`} images={a.images} title={a.name} subtitle={a.artists.map((x) => x.name).join(", ")} onPlay={() => void playContext(a.uri)} />
											))}
										</CardGrid>
									</div>
								) : null}
								{r.playlists.length ? (
									<div>
										<h3 className="mb-3 text-lg font-bold">Playlists</h3>
										<CardGrid dense>
											{r.playlists.map((p) => (
												<MediaCard key={p.id} to={`/playlist/${p.id}`} images={p.images} title={p.name} subtitle={p.owner.name} onPlay={() => void playContext(p.uri)} />
											))}
										</CardGrid>
									</div>
								) : null}
							</div>
						) : (
							<EmptyState icon={<ListMusic />} title={`No results for “${term}”`}>
								Check the spelling or try fewer words.
							</EmptyState>
						)}
					</Section>
				</>
			)}
		</Page>
	);
}
