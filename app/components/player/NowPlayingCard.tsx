import { Disc3, Play } from "lucide-react";
import { Link } from "react-router";
import { usePlayer } from "../../player/store";
import type { Track } from "../../spotify/types";
import { Artwork, Equalizer } from "../media/Artwork";
import { TiltCover } from "../media/TiltCover";
import { ArtistLinks } from "../media/TrackRow";
import { LikeButton } from "../library/LibraryActions";
import { Button } from "../ui/Button";
import { ProgressBar, TransportControls } from "./PlayerControls";

/** Hero card on the Overview: what's playing right now, with full controls. */
export function NowPlayingCard({ fallbackTracks }: { fallbackTracks?: Track[] }) {
	const state = usePlayer((s) => s.state);
	const loaded = usePlayer((s) => s.loaded);
	const playTracks = usePlayer((s) => s.playTracks);
	const track = state?.item;

	if (!track) {
		return (
			<div className="card relative flex flex-col items-start gap-4 overflow-hidden p-6 sm:flex-row sm:items-center">
				<div aria-hidden className="grid size-16 shrink-0 place-items-center rounded-2xl bg-surface-2 text-accent-text">
					<Disc3 className="size-8" />
				</div>
				<div className="min-w-0 flex-1">
					<p className="eyebrow">Now playing</p>
					<p className="mt-1 text-lg font-bold">{loaded ? "Nothing playing right now" : "Checking your player…"}</p>
					<p className="text-sm text-muted">Start something here, or play on any device and it shows up instantly.</p>
				</div>
				{fallbackTracks?.length ? (
					<Button icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => void playTracks(fallbackTracks)}>
						Play your top tracks
					</Button>
				) : null}
			</div>
		);
	}

	return (
		<div className="card relative overflow-hidden p-5 sm:p-6">
			<div aria-hidden className="pointer-events-none absolute -top-24 -right-24 size-72 opacity-50" style={{ background: "radial-gradient(closest-side, var(--accent-glow), transparent)" }} />
			<div className="relative flex flex-col gap-5 sm:flex-row sm:items-center">
				<Link to="/now-playing" aria-label="Open now playing" className="shrink-0 self-center transition-transform duration-300 hover:scale-[1.03] sm:self-auto">
					<TiltCover className="rounded-xl">
						<Artwork images={track.album.images} size={144} priority className="size-36 shadow-pop" />
					</TiltCover>
				</Link>
				{/* Centred under the centred cover on a phone, like the Now Playing page; beside it, from the left. */}
				<div className="min-w-0 flex-1 text-center sm:text-left">
					<p className="eyebrow flex items-center justify-center gap-2 sm:justify-start">
						{state?.isPlaying ? <Equalizer /> : null}
						{state?.isPlaying ? "Now playing" : "Paused"}
						{state?.device ? <span className="font-medium tracking-normal normal-case">· on {state.device.name}</span> : null}
					</p>
					<div className="mt-2 flex min-w-0 items-center justify-center gap-2 sm:justify-start">
						<h2 className="min-w-0 truncate text-2xl font-extrabold tracking-tight sm:text-3xl">{track.name}</h2>
						<LikeButton track={track} size="md" />
					</div>
					<p className="mt-1 truncate text-muted">
						<ArtistLinks track={track} /> · <span>{track.album.name}</span>
					</p>
					{/* Beside the cover the controls start where the text does; under it (a phone) they're centred with it. */}
					<div className="mt-4 flex flex-col gap-2 sm:items-start lg:flex-row lg:items-center lg:gap-6">
						<TransportControls />
						<ProgressBar className="lg:max-w-md" />
					</div>
				</div>
			</div>
		</div>
	);
}
