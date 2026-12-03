import { Disc3, Maximize2, Minimize2, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { useLyrics, useShowWords } from "../../lyrics/useLyrics";
import { usePollingBoost } from "../../player/polling";
import { usePlayer } from "../../player/store";
import { useSettings } from "../../settings/store";
import type { Track } from "../../spotify/types";
import { AlbumWaves } from "../../visuals/AlbumWaves";
import { useAlbumColors, useWaveMotion } from "../../visuals/hooks";
import { IS_DESKTOP, IS_MAC } from "../../lib/platform";
import { closeImmersive, switchImmersive, takeReturnFocus, toggleWindowFullscreen, useFullscreen, useSeeThrough, WINDOW_FULLSCREEN_KEYS, type ImmersiveView } from "../../visuals/fullscreen";
import { LyricsBadge, LyricsNotice, LyricsPanel, LyricsTiming } from "../lyrics/LyricsPanel";
import { MAC_TITLE_BAR_HEIGHT } from "../layout/macTitleBar";
import { Artwork } from "../media/Artwork";
import { TiltCover } from "../media/TiltCover";
import { ProgressBar, TransportControls, VolumeControl } from "../player/PlayerControls";
import { IconButton } from "../ui/Button";
import { Spinner } from "../ui/Feedback";
import { Segmented } from "../ui/Controls";
import { useKeyShortcuts } from "../ui/tips";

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

const VIEW_KEYS: Record<string, ImmersiveView> = { c: "cover", l: "lyrics", b: "both" };
const LABELS: Record<ImmersiveView, string> = { cover: "Full-screen player", lyrics: "Full-screen lyrics", both: "Full-screen player and lyrics" };

/**
 * Song title, artists and album, sized for across the room. Under the cover (phones, and the Both
 * view) it sits in the cover's shadow, which is lighter on a light scheme so the status line keeps
 * 4.5:1 there.
 */
function TrackTitle({ track, playing, compact }: { track: Track; playing: boolean; compact?: boolean }) {
	const artists = track.artists.map((a) => a.name).join(", ");
	return (
		<div className="min-w-0">
			<p className="eyebrow">{playing ? "Now playing" : "Paused"}</p>
			<h2 className={cn("font-extrabold tracking-tight text-balance [overflow-wrap:anywhere]", compact ? "mt-2 text-[clamp(1.5rem,2.6vw,2.9rem)] leading-[1.08]" : "mt-3 text-[clamp(2rem,4.6vw,4.75rem)] leading-[1.04]")}>{track.name}</h2>
			<p className={cn("font-semibold text-muted [overflow-wrap:anywhere]", compact ? "mt-2 text-[clamp(1rem,1.4vw,1.35rem)]" : "mt-3 text-[clamp(1.1rem,1.9vw,1.75rem)]")}>{artists}</p>
			<p className="mt-1 text-subtle [overflow-wrap:anywhere]">
				{track.album.name}
				{track.album.releaseYear ? ` · ${track.album.releaseYear}` : ""}
			</p>
		</div>
	);
}

/** Full-screen player: the album cover, the lyrics, or both side by side, over flowing album colours. */
export default function Immersive() {
	// Only mounted while a view is open; the fallback covers the render in which it closes.
	const view = useFullscreen((s) => s.view) ?? "cover";
	const windowFullscreen = useFullscreen((s) => s.windowFullscreen);
	const state = usePlayer((s) => s.state);
	const loaded = usePlayer((s) => s.loaded);
	const track = state?.item ?? null;
	const transparency = useSettings((s) => s.transparency);
	// See-through, the player has no background of its own: it sits on the window's glass like the
	// app (tinted by AlbumBackdrop with real artwork colours only), never on the stand-in greens.
	const seeThrough = useSeeThrough(transparency);
	const keys = useKeyShortcuts();
	// While the cover's colours are first being read there are no waves (the app's canvas shows),
	// rather than the stand-in greens gliding into them; they fade in once known.
	const { colors, waiting, scheme } = useAlbumColors(!seeThrough);
	const motion = useWaveMotion(seeThrough);
	const lyrics = useLyrics(track);
	// Lyrics and Both show the cover instead while the song has no words to show, with a note
	// saying why. The chosen view stays, so the next song with lyrics shows them again.
	const showWords = useShowWords(lyrics);
	const layout: ImmersiveView = view === "cover" || !showWords ? "cover" : view;
	usePollingBoost(layout !== "cover");
	// The desktop title bar stays usable above the player while the window has its frame.
	const belowTitleBar = IS_DESKTOP && !windowFullscreen;
	const rootRef = useRef<HTMLDivElement>(null);
	const idle = useIdle();

	// Focus moves in on open and back where it was on close; Tab stays inside.
	useEffect(() => {
		rootRef.current?.focus({ preventScroll: true });
		return () => {
			const previous = takeReturnFocus();
			// After this frame, when the app behind is no longer inert and can take focus again.
			requestAnimationFrame(() => {
				if (previous?.isConnected && !document.querySelector('[role="dialog"].immersive')) previous.focus({ preventScroll: true });
			});
		};
	}, []);

	// Keys handled here first, so app-wide shortcuts don't navigate behind the overlay.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const key = e.key.toLowerCase();
			const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
			// F, C, L and B are single-key shortcuts: off with the app's others (WCAG 2.1.4).
			const letters = !typing && useSettings.getState().singleKeyShortcuts;
			if (e.key === "Escape" || (key === "f" && letters && !e.ctrlKey && !e.metaKey)) {
				e.preventDefault();
				e.stopImmediatePropagation();
				// Only the first press of a held key: its repeats would close, reopen and close again.
				if (!e.repeat) void closeImmersive();
			} else if (VIEW_KEYS[key] && letters && !e.ctrlKey && !e.metaKey && !e.altKey) {
				e.preventDefault();
				e.stopImmediatePropagation();
				switchImmersive(VIEW_KEYS[key]);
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

	const playing = Boolean(state?.isPlaying);
	const lyricsTools = (
		<Controls idle={idle} className="flex flex-wrap items-center gap-2">
			<LyricsBadge state={lyrics} />
			{lyrics.lyrics?.kind === "synced" ? <LyricsTiming /> : null}
		</Controls>
	);

	return (
		<div
			ref={rootRef}
			role="dialog"
			aria-modal="true"
			aria-label={LABELS[view]}
			tabIndex={-1}
			data-idle={idle}
			data-view={view}
			style={{ top: belowTitleBar ? (IS_MAC ? MAC_TITLE_BAR_HEIGHT : "2.25rem") : 0 }}
			className={cn("immersive fixed inset-x-0 bottom-0 z-[75] flex animate-fade-in flex-col overflow-hidden text-fg outline-none", idle && "cursor-none")}
		>
			{seeThrough || waiting ? null : (
				<div aria-hidden className="absolute inset-0 -z-10 animate-fade-in">
					<AlbumWaves colors={colors} motion={motion} gloss={scheme === "light" ? 0.12 : 0.26} />
					{/* A veil keeps text readable over the brightest crests of the waves (see .immersive-veil). */}
					<div className="immersive-veil absolute inset-0" />
				</div>
			)}

			<Controls idle={idle} className="flex items-center gap-3 px-4 pt-4 sm:px-8 sm:pt-6">
				<Segmented
					size="sm"
					label="Full-screen view"
					value={view}
					onChange={(v) => switchImmersive(v)}
					options={[
						{ value: "cover", label: "Cover", shortcut: keys("C") },
						{ value: "lyrics", label: "Lyrics", shortcut: keys("L") },
						{ value: "both", label: "Both", shortcut: keys("B") },
					]}
				/>
				<div className="flex-1" />
				<IconButton label={windowFullscreen ? "Show the window frame" : "Fill the screen"} onClick={() => void toggleWindowFullscreen()} aria-keyshortcuts={IS_DESKTOP ? WINDOW_FULLSCREEN_KEYS : undefined}>
					{windowFullscreen ? <Minimize2 aria-hidden className="size-5" /> : <Maximize2 aria-hidden className="size-5" />}
				</IconButton>
				<IconButton label="Close full screen" onClick={() => void closeImmersive()} aria-keyshortcuts="Escape">
					<X aria-hidden className="size-5" />
				</IconButton>
			</Controls>

			{!track ? (
				<div className="grid flex-1 place-items-center px-6 text-center">
					{/* Before the player's first answer, "nothing is playing" would be a guess. */}
					{loaded ? (
						<div>
							<Disc3 aria-hidden className="mx-auto size-12 text-accent-text" />
							<h2 className="mt-4 text-2xl font-bold">Nothing is playing</h2>
							<p className="mt-2 text-muted">Start a song and it shows up here.</p>
						</div>
					) : (
						<Spinner label="Checking your player" />
					)}
				</div>
			) : layout === "cover" ? (
				<div className="mx-auto grid min-h-0 w-full max-w-7xl flex-1 content-center-safe items-center gap-8 overflow-y-auto px-6 pt-4 pb-10 md:grid-cols-[auto_minmax(0,1fr)] md:gap-14 lg:px-12">
					<TiltCover className="mx-auto rounded-2xl">
						<Artwork
							key={track.id}
							images={track.album.images}
							size={640}
							priority
							alt={`${track.album.name} cover`}
							className="aspect-square w-[min(72vw,44vh)] animate-pop rounded-2xl shadow-[0_32px_90px_-24px_rgb(0_0_0/0.7)] md:w-[min(40vw,64vh)] [[data-scheme=light]_&]:shadow-[0_32px_90px_-24px_rgb(0_0_0/0.35)]"
						/>
					</TiltCover>
					<div className="min-w-0 text-center md:text-left">
						<TrackTitle track={track} playing={playing} />
						{view !== "cover" ? <LyricsNotice state={lyrics} className="mt-6" /> : null}
						<Controls idle={idle} className="mt-10 max-w-xl space-y-5 max-md:mx-auto">
							<ProgressBar />
							<TransportControls size="lg" />
							<div className="flex justify-center md:justify-start">
								<VolumeControl />
							</div>
						</Controls>
					</div>
				</div>
			) : layout === "both" ? (
				<div className="mx-auto grid min-h-0 w-full max-w-[120rem] flex-1 grid-rows-[auto_minmax(0,1fr)] gap-x-12 gap-y-3 px-4 pt-3 pb-6 sm:px-8 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:grid-rows-1 md:pt-0 lg:px-12">
					<section aria-label="Now playing" className="flex min-w-0 items-center gap-4 md:flex-col md:justify-center-safe md:gap-0 md:overflow-y-auto md:py-4">
						<TiltCover className="shrink-0 rounded-xl md:rounded-2xl">
							<Artwork
								key={track.id}
								images={track.album.images}
								size={640}
								priority
								alt={`${track.album.name} cover`}
								className="aspect-square w-16 shrink-0 animate-pop rounded-xl shadow-card md:w-[min(30vw,44vh)] md:rounded-2xl md:shadow-[0_32px_90px_-24px_rgb(0_0_0/0.7)] md:[[data-scheme=light]_&]:shadow-[0_32px_90px_-24px_rgb(0_0_0/0.35)]"
							/>
						</TiltCover>
						<div className="min-w-0 md:mt-8 md:w-[min(30vw,44vh)] md:min-w-72">
							<TrackTitle track={track} playing={playing} compact />
							<Controls idle={idle} className="mt-8 space-y-4 max-md:hidden">
								<ProgressBar />
								<TransportControls />
								<VolumeControl />
							</Controls>
						</div>
					</section>
					<section aria-label="Lyrics" className="flex min-h-0 min-w-0 flex-col [container-type:inline-size]">
						<div className="flex justify-end md:pt-2">{lyricsTools}</div>
						<LyricsPanel key={track.id || track.uri} track={track} state={lyrics} variant="full" className="min-h-0 flex-1" />
						<Controls idle={idle} className="space-y-3 md:hidden">
							<ProgressBar />
							<TransportControls />
						</Controls>
					</section>
				</div>
			) : (
				<div className="flex min-h-0 flex-1 flex-col">
					<div className="mx-auto flex w-full max-w-[min(100%,calc(72rem+5rem))] flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3 sm:px-6 lg:px-10">
						<Artwork images={track.album.images} size={64} className="size-12 shrink-0 rounded-lg shadow-card sm:size-14" />
						<div className="min-w-0 flex-[1_1_14rem]">
							<h2 className="truncate text-lg font-extrabold">{track.name}</h2>
							<p className="truncate text-sm text-muted">{track.artists.map((a) => a.name).join(", ")}</p>
						</div>
						{lyricsTools}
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
