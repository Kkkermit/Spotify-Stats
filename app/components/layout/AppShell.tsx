import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Outlet } from "react-router";
import { useHistory } from "../../history/store";
import { syncRecentPlays } from "../../history/sync";
import { cn } from "../../lib/cn";
import { useInterval, usePageVisible } from "../../lib/hooks";
import { onTrayAction, setTrayTooltip } from "../../lib/platform";
import { usePollingBoosted } from "../../player/polling";
import { useResumePlayback } from "../../player/resume";
import { usePlayer } from "../../player/store";
import { once, preloadLikelyPages } from "../../routes";
import { useAuth } from "../../spotify/auth";
import { useMe } from "../../spotify/queries";
import { AlbumBackdrop } from "../../visuals/AlbumBackdrop";
import { useFullscreen, useWindowFullscreenSync } from "../../visuals/fullscreen";
import { ConsentDialog } from "../auth/ConsentDialog";
import { useDevlogWatchers } from "../devlog/useDevlogWatchers";
import { EntitySheet } from "../history/EntitySheet";
import { AddToPlaylistDialog } from "../library/AddToPlaylistDialog";
import { ScrollContext } from "../media/scroll";
import { PlayerBar } from "../player/PlayerBar";
import { PreviewDock } from "../player/PreviewDock";
import { Spinner } from "../ui/Feedback";
import { MobileNav } from "./MobileNav";
import { LiveAnnouncer, ShortcutsDialog, Toasts } from "./Overlays";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";
import { TopBar } from "./TopBar";
import { useRouteFocus } from "./useRouteFocus";
import { useShortcuts } from "./useShortcuts";

/** The full-screen player's code: one load, shared by the component and the preload. */
const loadImmersive = once(() => import("../immersive/Immersive"));
const Immersive = lazy(loadImmersive);

/**
 * The full-screen player opens from anywhere with one key, and its code is small: it's fetched as
 * soon as the window has loaded. Fetched on the first F instead, the window would turn solid for
 * full screen (and the app behind it invisible) before the player could draw: a bare canvas
 * meanwhile. Not left for the idle preload of likely pages, which can take several seconds.
 */
function usePreloadPlayer() {
	useEffect(() => {
		const load = () => void loadImmersive().catch(() => undefined);
		if (document.readyState === "complete") load();
		else window.addEventListener("load", load, { once: true });
		return () => window.removeEventListener("load", load);
	}, []);
}

/** Polls playback gently: 5 s while visible (3 s while lyrics are playing), 30 s in the background. */
function usePlaybackPolling() {
	const visible = usePageVisible();
	const boosted = usePollingBoosted();
	const refresh = usePlayer((s) => s.refresh);
	const state = usePlayer((s) => s.state);
	useEffect(() => {
		void refresh();
	}, [refresh, visible]);
	useInterval(() => void refresh(), !visible ? 30000 : boosted && state?.isPlaying ? 3000 : 5000);
	// Refresh right when the current track should end, so the next one shows promptly.
	useEffect(() => {
		if (!state?.isPlaying || !state.item) return;
		const remaining = state.item.durationMs - state.progressMs - (Date.now() - state.fetchedAt);
		if (remaining <= 0 || remaining > 60_000) return;
		const id = window.setTimeout(() => void refresh(), remaining + 600);
		return () => window.clearTimeout(id);
	}, [state, refresh]);
}

/** How often recently played is saved while the app runs, visible or in the tray. */
const SYNC_EVERY_MS = 10 * 60_000;
/** Wait after a song change: the song before it reaches recently played a little late. */
const SYNC_AFTER_SONG_MS = 45_000;

/** Loads this account's history and keeps "recently played" flowing into it. */
function useHistorySync() {
	const status = useAuth((s) => s.status);
	const { data: me } = useMe();
	const load = useHistory((s) => s.load);
	const visible = usePageVisible();
	const owner = status === "demo" ? "demo" : me?.id;
	const real = Boolean(owner && owner !== "demo");
	const songUri = usePlayer((s) => s.state?.item?.uri ?? null);
	const sync = useCallback(() => {
		if (owner && owner !== "demo") void syncRecentPlays(owner).catch(() => undefined);
	}, [owner]);
	useEffect(() => {
		if (owner) void load(owner);
	}, [owner, load]);
	// On start-up and whenever the window comes back into view.
	useEffect(() => {
		if (visible) sync();
	}, [sync, visible]);
	// Keeps running while hidden or in the tray: Spotify only remembers the last 50 plays.
	useInterval(sync, real ? SYNC_EVERY_MS : null);
	useEffect(() => {
		if (!real || !songUri) return;
		const id = window.setTimeout(sync, SYNC_AFTER_SONG_MS);
		return () => window.clearTimeout(id);
	}, [real, songUri, sync]);
}

function useDesktopIntegration() {
	// The player state is a new object on every poll; the tooltip text only changes with the song.
	const tooltip = usePlayer((s) => {
		const track = s.state?.item;
		return track ? `${track.name} · ${track.artists.map((a) => a.name).join(", ")}` : "Statsify";
	});
	useEffect(() => {
		void setTrayTooltip(tooltip);
	}, [tooltip]);
	useEffect(() => {
		let off: (() => void) | undefined;
		let disposed = false;
		void onTrayAction((action) => {
			const p = usePlayer.getState();
			if (action === "play-pause") void p.togglePlay();
			else if (action === "next") void p.next();
			else if (action === "previous") void p.previous();
		}).then((fn) => {
			// The effect may already be cleaned up (StrictMode, fast unmount): unlisten at once.
			if (disposed) fn();
			else off = fn;
		});
		return () => {
			disposed = true;
			off?.();
		};
	}, []);
}

export function AppShell() {
	const scrollRef = useRef<HTMLElement>(null);
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	// Once the page on screen is ready and the app is idle, fetch the code of the likely next ones.
	useEffect(() => preloadLikelyPages(window.location.pathname), []);
	usePreloadPlayer();
	usePlaybackPolling();
	useHistorySync();
	useDesktopIntegration();
	useShortcuts(() => setShortcutsOpen(true));
	useResumePlayback();
	useDevlogWatchers();
	useRouteFocus(scrollRef);
	useWindowFullscreenSync();
	const immersive = useFullscreen((s) => s.view !== null);

	return (
		<ScrollContext.Provider value={scrollRef}>
			<div className="relative isolate flex h-dvh flex-col overflow-hidden [--player-h:8.5rem] md:[--player-h:5.5rem]">
				<a href="#main" className="sr-only-focusable fixed top-2 left-2 z-[90] rounded-full bg-accent px-4 py-2 font-bold text-accent-ink">
					Skip to content
				</a>
				<AlbumBackdrop />
				<div aria-hidden data-testid="app-canvas" className="pointer-events-none fixed inset-0 -z-[5]" style={{ background: "var(--canvas)" }} />
				<TitleBar />
				{/* Hidden and inert under the full-screen player, so it can't show through a see-through window. */}
				<div data-shell className={cn("contents", immersive && "invisible")} inert={immersive}>
					<div className="flex min-h-0 flex-1">
						<Sidebar />
						<div className="flex min-w-0 flex-1 flex-col">
							{/* Outside the scroller, so pages never slide under a see-through bar. */}
							<TopBar onShortcuts={() => setShortcutsOpen(true)} />
							{/* A scrollbar's room kept always, as the top bar keeps it: pages line up with the bar, scrolling or not. */}
							<main ref={scrollRef} id="main" tabIndex={-1} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] focus:outline-none">
								<Suspense
									fallback={
										<div className="grid h-[60vh] place-items-center">
											<Spinner label="Loading page" />
										</div>
									}
								>
									<Outlet />
								</Suspense>
							</main>
						</div>
					</div>
					<PlayerBar />
					<MobileNav />
					<PreviewDock />
				</div>
				<Toasts />
				<LiveAnnouncer />
				<ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
				<EntitySheet />
				{/* In this order: a refused addition closes the playlist dialog before asking to sign in again. */}
				<AddToPlaylistDialog />
				<ConsentDialog />
				{immersive ? (
					<Suspense fallback={null}>
						<Immersive />
					</Suspense>
				) : null}
			</div>
		</ScrollContext.Provider>
	);
}
