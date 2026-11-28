import { Disc3, Maximize2, Minimize2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { useLyrics } from "../../lyrics/useLyrics";
import { usePollingBoost } from "../../player/polling";
import { usePlayer } from "../../player/store";
import { useSettings } from "../../settings/store";
import { AlbumWaves } from "../../visuals/AlbumWaves";
import { useAlbumColors, useWaveMotion } from "../../visuals/hooks";
import { closeImmersive, switchImmersive, toggleWindowFullscreen, useFullscreen, type ImmersiveView } from "../../visuals/fullscreen";
import { LyricsBadge, LyricsPanel, LyricsTiming } from "../lyrics/LyricsPanel";
import { Artwork } from "../media/Artwork";
import { ProgressBar, TransportControls, VolumeControl } from "../player/PlayerControls";
import { IconButton } from "../ui/Button";
import { Segmented } from "../ui/Controls";

const IDLE_MS = 3_000;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Controls fade away after a few seconds without input, like a video player. */
function useIdle(): boolean {
	const [idle, setIdle] = useState(false);
	useEffect(() => {
		let timer = 0;
		const wake = () => {
			setIdle(false);
			window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				// Keep controls up while the keyboard is in them.
				const focused = document.activeElement;
				if (!(focused instanceof HTMLElement && focused.closest("[data-controls]") && focused.matches(":focus-visible"))) setIdle(true);
			}, IDLE_MS);
		};
		wake();
		// On the window, in the capture phase, so keys the overlay handles also count.
		const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
		events.forEach((e) => window.addEventListener(e, wake, { passive: true, capture: true }));
		return () => {
			window.clearTimeout(timer);
			events.forEach((e) => window.removeEventListener(e, wake, { capture: true }));
		};
	}, []);
	return idle;
}

function Controls({ idle, className, children }: { idle: boolean; className?: string; children: ReactNode }) {
	return (
		<div data-controls className={cn("transition-opacity duration-500", idle && "pointer-events-none opacity-0", className)}>
			{children}
		</div>
	);
}

/** Full-screen player: the album cover or the lyrics, over flowing album colours. */
export default function Immersive() {
	const view = useFullscreen((s) => s.view) as ImmersiveView;
	const windowFullscreen = useFullscreen((s) => s.windowFullscreen);
	const state = usePlayer((s) => s.state);
	const track = state?.item ?? null;
	const transparency = useSettings((s) => s.transparency);
	const level = useSettings((s) => s.transparencyLevel);
	const { colors, scheme } = useAlbumColors();
	const motion = useWaveMotion(transparency);
	const lyrics = useLyrics(track);
	usePollingBoost(view === "lyrics");
	const rootRef = useRef<HTMLDivElement>(null);
	const idle = useIdle();

	// Focus moves in on open and back where it was on close; Tab stays inside.
	useEffect(() => {
		const previous = document.activeElement as HTMLElement | null;
		rootRef.current?.focus({ preventScroll: true });
		return () => previous?.focus?.({ preventScroll: true });
	}, []);

	// Keys handled here first, so app-wide shortcuts don't navigate behind the overlay.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const key = e.key.toLowerCase();
			const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
			if (e.key === "Escape" || (key === "f" && !typing && !e.ctrlKey && !e.metaKey)) {
				e.preventDefault();
				e.stopImmediatePropagation();
				void closeImmersive();
			} else if ((key === "l" || key === "c") && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
				e.preventDefault();
				e.stopImmediatePropagation();
				switchImmersive(key === "l" ? "lyrics" : "cover");
			} else if (["/", "?", "g"].includes(key) || ((e.ctrlKey || e.metaKey) && key === "k")) {
				e.stopImmediatePropagation();
			} else if (e.key === "Tab" && rootRef.current) {
				const items = Array.from(rootRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
				if (!items.length) return;
				const first = items[0];
				const last = items[items.length - 1];
				if (e.shiftKey && (document.activeElement === first || document.activeElement === rootRef.current)) {
					e.preventDefault();
					last.focus();
				} else if (!e.shiftKey && document.activeElement === last) {
					e.preventDefault();
					first.focus();
				}
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);

	const artists = track?.artists.map((a) => a.name).join(", ") ?? "";

	return (
		<div
			ref={rootRef}
			role="dialog"
			aria-modal="true"
			aria-label={view === "lyrics" ? "Full-screen lyrics" : "Full-screen player"}
			tabIndex={-1}
			data-idle={idle}
			className={cn("immersive fixed inset-0 z-[75] flex animate-fade-in flex-col overflow-hidden text-fg outline-none", idle && "cursor-none")}
		>
			<div aria-hidden className="absolute inset-0 -z-10" style={{ opacity: transparency ? Math.max(0.12, 1 - level / 100) : 1 }}>
				<AlbumWaves colors={colors} motion={motion} gloss={scheme === "light" ? 0.12 : 0.26} />
				{/* A light veil keeps text readable over the brightest parts of the waves. */}
				<div className="absolute inset-0" style={{ background: "radial-gradient(120% 90% at 65% 50%, rgb(var(--scrim) / 0.32), rgb(var(--scrim) / 0.12))" }} />
			</div>

			<Controls idle={idle} className="flex items-center gap-3 px-4 pt-4 sm:px-8 sm:pt-6">
				<Segmented
					size="sm"
					label="Full-screen view"
					value={view}
					onChange={(v) => switchImmersive(v)}
					options={[
						{ value: "cover", label: "Cover" },
						{ value: "lyrics", label: "Lyrics" },
					]}
				/>
				<div className="flex-1" />
				<IconButton label={windowFullscreen ? "Show the window frame" : "Fill the screen"} onClick={() => void toggleWindowFullscreen()}>
					{windowFullscreen ? <Minimize2 aria-hidden className="size-5" /> : <Maximize2 aria-hidden className="size-5" />}
				</IconButton>
				<IconButton label="Close full screen" onClick={() => void closeImmersive()} aria-keyshortcuts="Escape">
					<X aria-hidden className="size-5" />
				</IconButton>
			</Controls>

			{!track ? (
				<div className="grid flex-1 place-items-center px-6 text-center">
					<div>
						<Disc3 aria-hidden className="mx-auto size-12 text-accent-text" />
						<h2 className="mt-4 text-2xl font-bold">Nothing is playing</h2>
						<p className="mt-2 text-muted">Start a song and it shows up here.</p>
					</div>
				</div>
			) : view === "cover" ? (
				<div className="mx-auto grid min-h-0 w-full max-w-7xl flex-1 content-center items-center gap-8 overflow-y-auto px-6 pt-4 pb-10 md:grid-cols-[auto_minmax(0,1fr)] md:gap-14 lg:px-12">
					<Artwork
						key={track.id}
						images={track.album.images}
						size={640}
						priority
						alt={`${track.album.name} cover`}
						className="mx-auto aspect-square w-[min(72vw,44vh)] animate-pop rounded-2xl shadow-[0_32px_90px_-24px_rgb(0_0_0/0.7)] md:w-[min(40vw,64vh)]"
					/>
					<div className="min-w-0 text-center md:text-left">
						<p className="eyebrow">{state?.isPlaying ? "Now playing" : "Paused"}</p>
						<h2 className="mt-3 text-[clamp(2rem,4.6vw,4.75rem)] leading-[1.04] font-extrabold tracking-tight text-balance">{track.name}</h2>
						<p className="mt-3 text-[clamp(1.1rem,1.9vw,1.75rem)] font-semibold text-muted">{artists}</p>
						<p className="mt-1 text-subtle">
							{track.album.name}
							{track.album.releaseYear ? ` · ${track.album.releaseYear}` : ""}
						</p>
						<Controls idle={idle} className="mt-10 max-w-xl space-y-5 max-md:mx-auto">
							<ProgressBar />
							<TransportControls size="lg" />
							<div className="flex justify-center md:justify-start">
								<VolumeControl />
							</div>
						</Controls>
					</div>
				</div>
			) : (
				<div className="flex min-h-0 flex-1 flex-col">
					<div className="mx-auto flex w-full max-w-[min(100%,calc(72rem+5rem))] flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3 sm:px-6 lg:px-10">
						<Artwork images={track.album.images} size={64} className="size-12 shrink-0 rounded-lg shadow-card sm:size-14" />
						<div className="min-w-0 flex-1">
							<h2 className="truncate text-lg font-extrabold">{track.name}</h2>
							<p className="truncate text-sm text-muted">{artists}</p>
						</div>
						<Controls idle={idle} className="flex flex-wrap items-center gap-2">
							<LyricsBadge state={lyrics} />
							{lyrics.lyrics?.kind === "synced" ? <LyricsTiming /> : null}
						</Controls>
					</div>
					<LyricsPanel key={track.id || track.uri} track={track} state={lyrics} variant="full" className="min-h-0 flex-1" />
					<Controls idle={idle} className="mx-auto w-full max-w-3xl space-y-3 px-6 pb-6">
						<ProgressBar />
						<TransportControls />
					</Controls>
				</div>
			)}
		</div>
	);
}
