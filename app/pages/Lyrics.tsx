import { Maximize2, MicVocal, Play } from "lucide-react";
import { LyricsBadge, LyricsPanel, LyricsSkeleton, LyricsTiming } from "../components/lyrics/LyricsPanel";
import { Artwork } from "../components/media/Artwork";
import { ArtistLinks } from "../components/media/TrackRow";
import { Button } from "../components/ui/Button";
import { EmptyState } from "../components/ui/Feedback";
import { useDocumentTitle } from "../lib/hooks";
import { pickImage } from "../lib/images";
import { useLyrics } from "../lyrics/useLyrics";
import { usePollingBoost } from "../player/polling";
import { usePlayer } from "../player/store";
import { useSettings } from "../settings/store";
import { useTopTracks } from "../spotify/queries";
import { openImmersive, useSeeThrough } from "../visuals/fullscreen";

function NothingPlaying() {
	const top = useTopTracks("short_term");
	const playTracks = usePlayer((s) => s.playTracks);
	const tracks = top.data;
	return (
		<EmptyState
			icon={<MicVocal />}
			title="Nothing is playing"
			className="h-full"
			action={
				tracks?.length ? (
					<Button icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => void playTracks(tracks)}>
						Play your top tracks
					</Button>
				) : null
			}
		>
			Play a song and its lyrics show up here, in time with the music.
		</EmptyState>
	);
}

export default function Lyrics() {
	const track = usePlayer((s) => s.state?.item ?? null);
	const loaded = usePlayer((s) => s.loaded);
	const perf = useSettings((s) => s.performance);
	// See-through, the page is the window's glass like every other page (tinted by the song when
	// album colours are on): its own artwork and shade would make it a solid slab in a clear window.
	const seeThrough = useSeeThrough(useSettings((s) => s.transparency));
	const lyrics = useLyrics(track);
	usePollingBoost(true);
	useDocumentTitle(track ? `Lyrics · ${track.name}` : "Lyrics");
	const art = pickImage(track?.album.images, 300);
	const synced = lyrics.status === "ready" && lyrics.lyrics?.kind === "synced";

	return (
		// Fills the whole scrolling area (the top bar sits above it, the player bar below), so the
		// artwork background reaches the player; the lyrics scroll inside it, under a fixed header.
		// In a short window, with the header slimmed to one row, it fits the space it's given rather
		// than making the main area scroll too.
		<div className="relative isolate flex h-full min-h-[24rem] flex-col overflow-hidden short:min-h-0">
			{art && !perf && !seeThrough ? (
				<img src={art} alt="" aria-hidden data-testid="lyrics-backdrop" className="pointer-events-none absolute inset-0 -z-10 size-full scale-125 object-cover opacity-45 blur-[90px] saturate-150" />
			) : null}
			{seeThrough ? null : (
				<div aria-hidden data-testid="lyrics-shade" className="pointer-events-none absolute inset-0 -z-10" style={{ background: "linear-gradient(to bottom, rgb(var(--scrim) / 0.3), rgb(var(--scrim) / 0.7))" }} />
			)}

			{/* One slim row in a short window (a phone on its side, 200 % zoom), where two or three rows
			    of header would leave the lyrics a line or two. */}
			<header className="mx-auto flex w-full max-w-[min(100%,calc(72rem+5rem))] flex-wrap items-center gap-x-4 gap-y-3 px-4 pt-5 pb-3 sm:px-6 lg:px-10 short:flex-nowrap short:pt-2 short:pb-2">
				{track ? <Artwork images={track.album.images} size={64} className="size-12 shrink-0 rounded-lg shadow-card sm:size-14 short:!size-10" /> : null}
				<div className="min-w-0 flex-[1_1_14rem]">
					{/* Over the song's name; with nothing playing the heading itself says "Lyrics". */}
					{/* Muted, not the eyebrow's subtle grey: it sits on the blurred cover, which a bright
					    one lightens until subtle text falls under 4.5:1. */}
					{track ? <p className="eyebrow text-muted short:hidden">Lyrics</p> : null}
					<h1 tabIndex={-1} data-page-heading className="truncate text-lg font-extrabold tracking-tight outline-none sm:text-xl">
						{track?.name ?? "Lyrics"}
					</h1>
					{track ? (
						<p className="truncate text-sm text-muted">
							<ArtistLinks track={track} />
						</p>
					) : null}
				</div>
				<div className="flex flex-wrap items-center gap-2 short:flex-nowrap">
					{/* What kind of lyrics these are can go when a short window is narrow too. */}
					<LyricsBadge state={lyrics} className="max-md:short:hidden" />
					{synced ? <LyricsTiming /> : null}
					{track ? (
						<Button variant="outline" size="sm" icon={<Maximize2 aria-hidden className="size-4" />} onClick={() => void openImmersive("lyrics")}>
							Full-screen lyrics
						</Button>
					) : null}
				</div>
			</header>

			{/* Lyrics scroll inside themselves; a message taller than a short phone's space (lyrics
			    turned off, with its note and button) scrolls here instead of being cut off. */}
			<div className="relative min-h-0 flex-1 overflow-y-auto">
				{!loaded ? (
					<LyricsSkeleton variant="full" />
				) : !track ? (
					<NothingPlaying />
				) : (
					<LyricsPanel key={track.id || track.uri} track={track} state={lyrics} variant="full" className="h-full" />
				)}
			</div>
		</div>
	);
}
