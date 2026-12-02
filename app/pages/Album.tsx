import { Disc3, ExternalLink, Play } from "lucide-react";
import { Link, useParams } from "react-router";
import { Artwork } from "../components/media/Artwork";
import { TiltCover } from "../components/media/TiltCover";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { Button } from "../components/ui/Button";
import { EmptyState, ErrorState, Skeleton } from "../components/ui/Feedback";
import { Page } from "../components/ui/Layout";
import { formatListening, formatReleaseDate } from "../lib/format";
import { openExternal } from "../lib/platform";
import { usePlayer } from "../player/store";
import { useAlbum } from "../spotify/queries";

export default function Album() {
	const { id } = useParams();
	const album = useAlbum(id);
	const playContext = usePlayer((s) => s.playContext);
	const al = album.data;
	if (album.isError) return <Page title="Album"><ErrorState pageHeading error={album.error} onRetry={() => void album.refetch()} /></Page>;
	const total = al?.tracks.reduce((n, t) => n + t.durationMs, 0) ?? 0;

	return (
		<Page title={al?.name ?? "Album"}>
			<header className="mb-8 flex flex-col gap-6 sm:flex-row sm:items-end">
				{al ? (
					<TiltCover className="w-fit shrink-0 rounded-xl">
						<Artwork images={al.images} size={224} priority className="size-44 shadow-pop sm:size-56" alt={`Cover of ${al.name}`} />
					</TiltCover>
				) : (
					<Skeleton className="size-44 rounded-xl sm:size-56" />
				)}
				<div className="min-w-0">
					<p className="eyebrow">{al?.albumType === "single" ? "Single" : al?.albumType === "compilation" ? "Compilation" : "Album"}</p>
					<h1 tabIndex={-1} data-page-heading className="mt-2 text-3xl font-extrabold tracking-tight text-balance outline-none sm:text-5xl">
						{al?.name ?? <Skeleton className="h-10 w-2/3" />}
					</h1>
					{al ? (
						<p className="mt-3 flex flex-wrap items-center gap-x-2 text-sm text-muted [overflow-wrap:anywhere]">
							{al.artists.map((a, i) => (
								<span key={a.id}>
									{i > 0 ? ", " : null}
									<Link to={`/artist/${a.id}`} className="font-semibold text-fg hover:underline">
										{a.name}
									</Link>
								</span>
							))}
							{al.releaseDate ? <span>· {formatReleaseDate(al.releaseDate)}</span> : null}
							<span>· {al.tracks.length} tracks, {formatListening(total)}</span>
							{al.label ? <span>· {al.label}</span> : null}
						</p>
					) : null}
				</div>
			</header>
			<div className="mb-6 flex flex-wrap gap-3">
				<Button size="lg" icon={<Play aria-hidden className="size-5 fill-current" />} disabled={!al} onClick={() => al && void playContext(al.uri)}>
					Play
				</Button>
				{al ? (
					<Button size="lg" variant="ghost" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(al.uri)}>
						Open in Spotify
					</Button>
				) : null}
			</div>
			{album.isPending ? (
				<TrackListSkeleton rows={8} showAlbum={false} />
			) : !al?.tracks.length ? (
				<EmptyState icon={<Disc3 />} title="No tracks available">
					Spotify didn't return any tracks for this release. It may not be available in your region.
				</EmptyState>
			) : (
				<TrackList
					label={`Tracks on ${al?.name}`}
					tracks={al?.tracks ?? []}
					showAlbum={false}
					numbering={(i) => al?.tracks[i]?.trackNumber ?? i + 1}
					onPlay={(t) => al && void playContext(al.uri, { offsetUri: t.uri })}
				/>
			)}
		</Page>
	);
}
