import { AnimatePresence, m } from "framer-motion";
import { ExternalLink, Headphones, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useNow } from "../../lib/hooks";
import { openExternal } from "../../lib/platform";
import { embedUrl, usePreview } from "../../player/preview";
import { useAuth } from "../../spotify/auth";
import { useSettings } from "../../settings/store";
import { Artwork, Equalizer } from "../media/Artwork";
import { IconButton } from "../ui/Button";

/**
 * Floating 30-second preview. Uses the preview MP3 when available, otherwise Spotify's
 * official embed player. Demo mode simulates a preview without audio.
 */
export function PreviewDock() {
	const track = usePreview((s) => s.track);
	const close = usePreview((s) => s.close);
	const demo = useAuth((s) => s.status === "demo");
	const volume = useSettings((s) => s.previewVolume);
	const startedAt = usePreview((s) => s.startedAt);
	const audioRef = useRef<HTMLAudioElement>(null);
	const now = useNow(500, Boolean(track && demo));
	const remaining = Math.max(0, Math.min(30, 30 - Math.floor((now - startedAt) / 1000)));

	useEffect(() => {
		if (audioRef.current) audioRef.current.volume = volume;
	}, [volume, track]);

	useEffect(() => {
		if (!track) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") close();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [track, close]);

	return (
		<AnimatePresence>
			{track ? (
				<m.aside
					key={track.id}
					aria-label={`Preview: ${track.name}`}
					initial={{ opacity: 0, y: 24, scale: 0.97 }}
					animate={{ opacity: 1, y: 0, scale: 1 }}
					exit={{ opacity: 0, y: 16, scale: 0.97 }}
					transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
					className="fixed right-3 bottom-[calc(var(--player-h)+0.75rem)] z-50 w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-line-strong bg-surface-2 shadow-pop sm:right-5"
				>
					<div className="flex items-center gap-3 p-3">
						<Artwork images={track.album.images} size={48} className="size-12" />
						<div className="min-w-0 flex-1">
							<p className="flex items-center gap-1.5 text-xs font-semibold text-accent-text">
								<Headphones aria-hidden className="size-3.5" /> Preview
							</p>
							<p className="truncate text-sm font-semibold">{track.name}</p>
							<p className="truncate text-xs text-muted">{track.artists.map((a) => a.name).join(", ")}</p>
						</div>
						<IconButton label="Open in Spotify" size="sm" onClick={() => void openExternal(track.uri || track.url)}>
							<ExternalLink aria-hidden className="size-4" />
						</IconButton>
						<IconButton label="Close preview" size="sm" onClick={close}>
							<X aria-hidden className="size-4" />
						</IconButton>
					</div>
					{demo ? (
						<div className="flex items-center gap-3 border-t border-line px-4 py-3 text-sm text-muted">
							<Equalizer playing={remaining > 0} />
							<span className="flex-1">Demo preview (no audio)</span>
							<span className="tabular-nums" aria-live="off">
								0:{String(remaining).padStart(2, "0")}
							</span>
						</div>
					) : track.previewUrl ? (
						<div className="border-t border-line px-3 py-2">
							<audio ref={audioRef} src={track.previewUrl} autoPlay controls className="h-10 w-full" onEnded={close} />
						</div>
					) : (
						<iframe
							aria-label={`Spotify preview of ${track.name}`}
							data-tip={`Spotify preview of ${track.name}`}
							src={embedUrl(track)}
							className="block h-20 w-full border-0"
							allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
							loading="lazy"
						/>
					)}
				</m.aside>
			) : null}
		</AnimatePresence>
	);
}
