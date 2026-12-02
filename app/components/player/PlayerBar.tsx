import { Crown, ListMusic, LoaderCircle, Maximize2, MicVocal, MonitorSpeaker, WifiOff, X } from "lucide-react";
import { SPOTIFY_DOWNLOAD_URL } from "../../lib/env";
import { openExternal } from "../../lib/platform";
import { useState } from "react";
import { Link } from "react-router";
import { liveProgress, usePlayer } from "../../player/store";
import { useNow } from "../../lib/hooks";
import { Artwork, Equalizer } from "../media/Artwork";
import { ArtistLinks } from "../media/TrackRow";
import { LikeButton } from "../library/LibraryActions";
import { useLyricsToggle } from "../lyrics/useLyricsToggle";
import { openImmersive } from "../../visuals/fullscreen";
import { IconButton } from "../ui/Button";
import { useKeyShortcuts } from "../ui/tips";
import { DevicesDialog } from "./DevicesDialog";
import { DeviceIcon, PlayPauseButton, ProgressBar, TransportControls, VolumeControl } from "./PlayerControls";

function IssueBanner({ onDevices }: { onDevices: () => void }) {
	const issue = usePlayer((s) => s.issue);
	const launching = usePlayer((s) => s.launching);
	const clear = usePlayer((s) => s.clearIssue);
	const openApp = usePlayer((s) => s.openSpotifyApp);
	if (launching) {
		return (
			<div role="status" className="flex items-center gap-2 border-b border-line px-4 py-2 text-sm text-muted">
				<LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin text-accent-text" />
				<span>Starting Spotify in the background… It stays hidden in the tray.</span>
			</div>
		);
	}
	if (!issue) return null;
	const link = "font-semibold text-fg underline underline-offset-2";
	const content =
		issue === "premium" ? (
			<>
				<Crown aria-hidden className="size-4 shrink-0 text-warning" />
				<span>Playback control needs Spotify Premium. You can still preview tracks and open them in Spotify.</span>
			</>
		) : issue === "offline" ? (
			<>
				<WifiOff aria-hidden className="size-4 shrink-0 text-warning" />
				<span>Can't reach Spotify. Check your connection.</span>
			</>
		) : issue === "no_spotify" ? (
			<>
				<MonitorSpeaker aria-hidden className="size-4 shrink-0 text-warning" />
				<span>Spotify isn't installed on this PC, so there's nothing to play on.</span>
				<button type="button" className={link} onClick={() => void openExternal(SPOTIFY_DOWNLOAD_URL)}>
					Get Spotify
				</button>
				<span aria-hidden>·</span>
				<button type="button" className={link} onClick={onDevices}>
					Choose another device
				</button>
			</>
		) : issue === "spotify_offline" ? (
			<>
				<MonitorSpeaker aria-hidden className="size-4 shrink-0 text-warning" />
				<span>Spotify started but hasn't come online. If it's asking you to sign in, open it once.</span>
				<button type="button" className={link} onClick={() => void openApp()}>
					Open Spotify
				</button>
				<span aria-hidden>·</span>
				<button type="button" className={link} onClick={onDevices}>
					Choose a device
				</button>
			</>
		) : issue === "no_device" ? (
			<>
				<MonitorSpeaker aria-hidden className="size-4 shrink-0 text-accent-text" />
				<span>No active Spotify device.</span>
				<button type="button" className={link} onClick={() => void openApp()}>
					Open Spotify
				</button>
				<span aria-hidden>·</span>
				<button type="button" className={link} onClick={onDevices}>
					Choose a device
				</button>
			</>
		) : null;
	if (!content) return null;
	return (
		<div role="alert" className="flex items-center gap-2 border-b border-line px-4 py-2 text-sm text-muted">
			<div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">{content}</div>
			<IconButton label="Dismiss" size="sm" onClick={clear}>
				<X aria-hidden className="size-4" />
			</IconButton>
		</div>
	);
}

/** Persistent player at the bottom of the window (compact "mini player" on phones). */
export function PlayerBar() {
	const state = usePlayer((s) => s.state);
	const [devicesOpen, setDevicesOpen] = useState(false);
	const lyrics = useLyricsToggle();
	const keys = useKeyShortcuts();
	const track = state?.item ?? null;
	const now = useNow(1000, Boolean(state?.isPlaying));
	const pct = track ? (liveProgress(state, now) / Math.max(1, track.durationMs)) * 100 : 0;

	return (
		<section aria-label="Player" className="chrome relative z-30 border-t border-line">
			<IssueBanner onDevices={() => setDevicesOpen(true)} />
			<div className="flex items-center gap-3 px-3 py-2 md:hidden">
				<Link to="/now-playing" className="flex min-w-0 flex-1 items-center gap-3">
					<Artwork images={track?.album.images} size={44} className="size-11" />
					<div className="min-w-0">
						<p className="truncate text-sm font-semibold">{track?.name ?? "Nothing playing"}</p>
						<p className="truncate text-xs text-muted">{track ? track.artists.map((a) => a.name).join(", ") : "Pick something to play"}</p>
						<span className="sr-only">, open player</span>
					</div>
				</Link>
				<IconButton label="Lyrics" size="sm" aria-pressed={lyrics.on} active={lyrics.on} onClick={lyrics.toggle} data-tip-state={lyrics.on ? "on" : "off"} aria-keyshortcuts={keys("L")}>
					<MicVocal aria-hidden className="size-4" />
				</IconButton>
				<IconButton label="Devices" size="sm" onClick={() => setDevicesOpen(true)}>
					<MonitorSpeaker aria-hidden className="size-4" />
				</IconButton>
				<PlayPauseButton />
				<div aria-hidden className="absolute right-0 bottom-0 left-0 h-0.5 bg-surface-3">
					<div className="h-0.5 bg-fg" style={{ width: `${pct}%` }} />
				</div>
			</div>

			<div className="hidden h-[5.5rem] grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)] items-center gap-4 px-4 md:grid lg:px-5">
				<div className="flex min-w-0 items-center gap-3">
					{track ? (
						<>
							<Link to="/now-playing" aria-label="Open now playing" className="shrink-0 transition-transform hover:scale-105">
								<Artwork images={track.album.images} size={56} className="size-14 shadow-card" />
							</Link>
							<div className="min-w-0">
								<p className="flex items-center gap-2 truncate text-sm font-semibold">
									{state?.isPlaying ? <Equalizer className="shrink-0" /> : null}
									{/* 24 px tall (2 px above and below the text): a target that size needs no spacing
									    from the artist links under it (WCAG 2.5.8). */}
									<Link to={track.album.id ? `/album/${track.album.id}` : "/now-playing"} className="truncate py-0.5 hover:underline">
										{track.name}
									</Link>
								</p>
								{/* The gap gives the title and the artist links the 24 px target spacing of WCAG 2.5.8. */}
								<p className="mt-2 truncate text-xs text-muted">
									<ArtistLinks track={track} />
								</p>
							</div>
							<LikeButton track={track} />
						</>
					) : (
						<p className="text-sm text-muted">Nothing playing. Pick a track, playlist or album.</p>
					)}
				</div>

				<div className="flex min-w-0 flex-col items-center gap-1.5">
					<TransportControls />
					<ProgressBar className="max-w-xl" />
				</div>

				<div className="flex items-center justify-end gap-1">
					<IconButton label="Lyrics" size="sm" aria-pressed={lyrics.on} active={lyrics.on} onClick={lyrics.toggle} data-tip-state={lyrics.on ? "on" : "off"} aria-keyshortcuts={keys("L")}>
						<MicVocal aria-hidden className="size-4" />
					</IconButton>
					<Link
						to="/now-playing"
						aria-label="Queue"
						data-tip="Queue"
						className="hidden size-8 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg lg:grid"
					>
						<ListMusic aria-hidden className="size-4" />
					</Link>
					<IconButton
						label={state?.device ? `Playing on ${state.device.name}. Change device` : "Connect to a device"}
						size="sm"
						active={Boolean(state?.device)}
						onClick={() => setDevicesOpen(true)}
					>
						{state?.device ? <DeviceIcon type={state.device.type} className="size-4" /> : <MonitorSpeaker aria-hidden className="size-4" />}
					</IconButton>
					<VolumeControl className="hidden lg:flex" />
					<IconButton label="Full-screen player" size="sm" onClick={() => void openImmersive()} aria-keyshortcuts={keys("F")}>
						<Maximize2 aria-hidden className="size-4" />
					</IconButton>
				</div>
			</div>
			<DevicesDialog open={devicesOpen} onClose={() => setDevicesOpen(false)} />
		</section>
	);
}
