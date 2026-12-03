import { ArrowRight, Disc3, ExternalLink, Headphones, ListMusic, Maximize2, MicVocal, MonitorSpeaker, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { AddToPlaylistButton, LikeButton } from "../components/library/LibraryActions";
import { LyricsBadge, LyricsPanel } from "../components/lyrics/LyricsPanel";
import { Artwork, Equalizer } from "../components/media/Artwork";
import { TiltCover } from "../components/media/TiltCover";
import { ArtistLinks } from "../components/media/TrackRow";
import { DevicesDialog } from "../components/player/DevicesDialog";
import { DeviceIcon, ProgressBar, TransportControls, VolumeControl } from "../components/player/PlayerControls";
import { Button, IconButton } from "../components/ui/Button";
import { EmptyState, Skeleton, Spinner } from "../components/ui/Feedback";
import { Page } from "../components/ui/Layout";
import { useKeyShortcuts } from "../components/ui/tips";
import { formatDuration } from "../lib/format";
import { useLyrics } from "../lyrics/useLyrics";
import { openExternal } from "../lib/platform";
import { usePreview } from "../player/preview";
import { usePlayer } from "../player/store";
import { useQueue, useTopTracks } from "../spotify/queries";
import type { Track } from "../spotify/types";
import { openImmersive } from "../visuals/fullscreen";

/** A few lines of lyrics, in time with the song, with a way into the full view. */
function LyricsCard({ track }: { track: Track }) {
	const lyrics = useLyrics(track);
	if (lyrics.status === "unsupported") return null;
	return (
		<section aria-labelledby="lyrics-heading" className="card overflow-hidden p-5 sm:p-6">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<h2 id="lyrics-heading" className="flex items-center gap-2 text-xl font-bold">
					<MicVocal aria-hidden className="size-5 text-accent-text" /> Lyrics
				</h2>
				<div className="flex items-center gap-3">
					<LyricsBadge state={lyrics} />
					<Link to="/lyrics" className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-fg hover:underline">
						Full lyrics <ArrowRight aria-hidden className="size-4" />
					</Link>
					<IconButton label="Full-screen lyrics" size="sm" onClick={() => void openImmersive("lyrics")}>
						<Maximize2 aria-hidden className="size-4" />
					</IconButton>
				</div>
			</div>
			<LyricsPanel track={track} state={lyrics} variant="card" className="mt-3" />
		</section>
	);
}

export default function NowPlaying() {
	const state = usePlayer((s) => s.state);
	const loaded = usePlayer((s) => s.loaded);
	const playTracks = usePlayer((s) => s.playTracks);
	const track = state?.item;
	const queue = useQueue(Boolean(track));
	const top = useTopTracks("short_term");
	const preview = usePreview((s) => s.open);
	const [devicesOpen, setDevicesOpen] = useState(false);
	const navigate = useNavigate();
	const keys = useKeyShortcuts();
	const topTracks = top.data;
	const upcoming = queue.data?.upcoming ?? [];

	const refetchQueue = queue.refetch;
	useEffect(() => {
		if (track?.uri) void refetchQueue();
	}, [track?.uri, refetchQueue]);

	if (!track && !loaded) {
		// The first poll hasn't answered yet: "Nothing is playing" would be a guess.
		return (
			<Page title="Now playing">
				<div className="grid h-60 place-items-center">
					<Spinner label="Checking your player" />
				</div>
			</Page>
		);
	}

	if (!track) {
		return (
			<Page title="Now playing">
				<EmptyState
					icon={<Disc3 />}
					title="Nothing is playing"
					action={
						<div className="flex flex-wrap justify-center gap-3">
							{topTracks?.length ? (
								<Button icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => void playTracks(topTracks)}>
									Play your top tracks
								</Button>
							) : null}
							<Button variant="outline" icon={<MonitorSpeaker aria-hidden className="size-4" />} onClick={() => setDevicesOpen(true)}>
								Choose a device
							</Button>
						</div>
					}
				>
					Start music here or on any device signed in to your Spotify account.
				</EmptyState>
				<DevicesDialog open={devicesOpen} onClose={() => setDevicesOpen(false)} />
			</Page>
		);
	}

	return (
		<Page title={`${track.name} · Now playing`}>
			<div className="grid grid-cols-1 gap-10 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
				<section aria-label="Now playing" className="flex flex-col items-center text-center">
					{/* As big as the window's height allows the song's name and heart to show under it
					    without scrolling (at full size, a 768 px laptop screen hides the name under the
					    player bar). */}
					<div className="relative w-full max-w-[min(28rem,max(14rem,calc(100dvh-26rem)))]">
						<div aria-hidden className="absolute -inset-x-4 -inset-y-10 -z-10 opacity-70 sm:-inset-10" style={{ background: "radial-gradient(closest-side, var(--accent-glow), transparent)" }} />
						<TiltCover className="rounded-2xl">
							<Artwork key={track.id} images={track.album.images} size={448} priority alt={`${track.album.name} cover`} className="aspect-square w-full animate-pop rounded-2xl shadow-pop" />
						</TiltCover>
					</div>
					{/* Muted, not the eyebrow's subtle grey: the cover's shadow reaches this line, and on
					    Light that takes subtle text under 4.5:1. */}
					<p className="eyebrow mt-8 flex items-center gap-2 text-muted">
						{state?.isPlaying ? <Equalizer /> : null}
						{state?.isPlaying ? "Playing" : "Paused"}
						{state?.context ? <span className="font-medium tracking-normal normal-case">· from {state.context.type}</span> : null}
					</p>
					<h1 tabIndex={-1} data-page-heading className="mt-3 max-w-xl text-3xl font-extrabold tracking-tight text-balance outline-none sm:text-4xl">
						{track.name}
					</h1>
					{/* Wraps (ArtistLinks keeps to one line elsewhere): every artist, however long the names. */}
					<p className="mt-2 max-w-xl text-lg text-muted [overflow-wrap:anywhere] [&>span]:whitespace-normal">
						<ArtistLinks track={track} />
					</p>
					{track.album.id ? (
						<Link to={`/album/${track.album.id}`} className="mt-1 max-w-xl text-sm text-subtle [overflow-wrap:anywhere] hover:text-fg hover:underline">
							{track.album.name}
							{track.album.releaseYear ? ` · ${track.album.releaseYear}` : ""}
						</Link>
					) : null}
					<div className="mt-4 flex flex-wrap items-center justify-center gap-2">
						<LikeButton track={track} size="md" />
						<AddToPlaylistButton track={track} />
					</div>

					<div className="mt-8 w-full max-w-xl space-y-4">
						<ProgressBar />
						<TransportControls size="lg" />
						<div className="flex flex-wrap items-center justify-center gap-2 pt-2">
							<VolumeControl />
							<Button variant="ghost" size="sm" icon={state?.device ? <DeviceIcon type={state.device.type} className="size-4" /> : <MonitorSpeaker aria-hidden className="size-4" />} onClick={() => setDevicesOpen(true)}>
								{state?.device?.name ?? "Choose device"}
							</Button>
							<Button variant="ghost" size="sm" icon={<Maximize2 aria-hidden className="size-4" />} onClick={() => void openImmersive()} aria-keyshortcuts={keys("F")}>
								Full-screen player
							</Button>
							<Button variant="ghost" size="sm" icon={<MicVocal aria-hidden className="size-4" />} onClick={() => navigate("/lyrics")}>
								Lyrics
							</Button>
							<Button variant="ghost" size="sm" icon={<Headphones aria-hidden className="size-4" />} onClick={() => preview(track)}>
								Preview
							</Button>
							<Button variant="ghost" size="sm" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(track.uri || track.url)}>
								Open in Spotify
							</Button>
						</div>
					</div>
				</section>

				<div className="grid grid-cols-1 content-start gap-6">
				<LyricsCard key={track.id || track.uri} track={track} />
				<section aria-labelledby="queue-heading" className="card p-5 sm:p-6">
					<h2 id="queue-heading" className="flex items-center gap-2 text-xl font-bold">
						<ListMusic aria-hidden className="size-5 text-accent-text" /> Up next
					</h2>
					{queue.isPending ? (
						// Rows the size of the songs to come, so the card doesn't change height when they do.
						<div role="status" aria-label="Loading the queue" className="mt-4 space-y-1">
							{Array.from({ length: 6 }, (_, i) => (
								<div key={i} className="flex items-center gap-3 p-2">
									<span className="w-5" />
									<Skeleton className="size-11 shrink-0 rounded-md" />
									<span className="min-w-0 flex-1 space-y-2">
										<Skeleton className="h-3.5 w-1/2" />
										<Skeleton className="h-3 w-1/3" />
									</span>
								</div>
							))}
						</div>
					) : queue.isError ? (
						<p role="alert" className="mt-4 text-sm text-muted">
							Couldn't load the queue right now.{" "}
							<button type="button" className="font-semibold text-fg underline underline-offset-2" onClick={() => void queue.refetch()}>
								Try again
							</button>
						</p>
					) : upcoming.length ? (
						<ol className="mt-4 space-y-1">
							{upcoming.slice(0, 20).map((t, i) => (
								<li key={`${t.id}-${i}`}>
									<button
										type="button"
										onClick={() => void playTracks(upcoming, t)}
										className="group flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-surface-2"
									>
										<span className="w-5 text-center text-sm text-subtle tabular-nums group-hover:hidden">{i + 1}</span>
										<Play aria-hidden className="hidden size-5 fill-current group-hover:block" />
										<Artwork images={t.album.images} size={44} className="size-11" />
										<span className="min-w-0 flex-1">
											<span className="block truncate font-semibold">{t.name}</span>
											<span className="block truncate text-sm text-muted">{t.artists.map((a) => a.name).join(", ")}</span>
										</span>
										<span className="text-sm text-muted tabular-nums">{formatDuration(t.durationMs)}</span>
									</button>
								</li>
							))}
						</ol>
					) : (
						<p className="mt-4 text-sm text-muted">Nothing queued. Add songs from any track's menu.</p>
					)}
				</section>
				</div>
			</div>
			<DevicesDialog open={devicesOpen} onClose={() => setDevicesOpen(false)} />
		</Page>
	);
}
