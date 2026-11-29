import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { useHistory } from "../../history/store";
import { syncRecentPlays } from "../../history/sync";
import { cn } from "../../lib/cn";
import { isTypingTarget, useInterval, usePageVisible } from "../../lib/hooks";
import { announce } from "../../lib/notify";
import { onTrayAction, setTrayTooltip } from "../../lib/platform";
import { usePollingBoosted } from "../../player/polling";
import { useSettings } from "../../settings/store";
import { usePlayer } from "../../player/store";
import { useAuth } from "../../spotify/auth";
import { useMe } from "../../spotify/queries";
import { toggleLyrics } from "../lyrics/useLyricsToggle";
import { ScrollContext } from "../media/scroll";
import { PlayerBar } from "../player/PlayerBar";
import { PreviewDock } from "../player/PreviewDock";
import { Spinner } from "../ui/Feedback";
import { MobileNav } from "./MobileNav";
import { LiveAnnouncer, ShortcutsDialog, Toasts } from "./Overlays";
import { EntitySheet } from "../history/EntitySheet";
import { useResumePlayback } from "../../player/resume";
import { useDevlogWatchers } from "../devlog/useDevlogWatchers";
import { AlbumBackdrop } from "../../visuals/AlbumBackdrop";
import { closeImmersive, openImmersive, setWindowFullscreen, toggleWindowFullscreen, useFullscreen, useWindowFullscreenSync } from "../../visuals/fullscreen";
import { IS_DESKTOP } from "../../lib/platform";

const Immersive = lazy(() => import("../immersive/Immersive"));
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";
import { TopBar } from "./TopBar";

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
/** After a song changes, the one before it shows up in recently played shortly after. */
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

function useShortcuts(openShortcuts: () => void) {
	const navigate = useNavigate();
	// Kept in a ref so re-renders (every playback poll) don't reset a pending "g" prefix.
	const pendingGRef = useRef(0);
	const openRef = useRef(openShortcuts);
	useEffect(() => {
		openRef.current = openShortcuts;
	});
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || isTypingTarget(e.target)) return;
			if (document.querySelector("dialog[open]")) return;
			const p = usePlayer.getState();
			const key = e.key;
			if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === "k") {
				e.preventDefault();
				focusSearch(navigate);
				return;
			}
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			if (Date.now() - pendingGRef.current < 1200) {
				const map: Record<string, string> = { o: "/", t: "/top", r: "/recent", i: "/insights", l: "/library", s: "/settings" };
				const to = map[key.toLowerCase()];
				pendingGRef.current = 0;
				if (to) {
					e.preventDefault();
					navigate(to);
					return;
				}
			}
			if (key === " " && !(e.target instanceof HTMLButtonElement)) {
				e.preventDefault();
				void p.togglePlay();
			} else if (key === "ArrowRight" && e.shiftKey) {
				e.preventDefault();
				void p.next();
			} else if (key === "ArrowLeft" && e.shiftKey) {
				e.preventDefault();
				void p.previous();
			} else if (key === "F11" && IS_DESKTOP) {
				// Browsers handle F11 themselves; the desktop app does it here.
				e.preventDefault();
				void toggleWindowFullscreen();
			} else if (key === "Escape" && IS_DESKTOP && useFullscreen.getState().windowFullscreen && !useFullscreen.getState().view) {
				// Like a browser: Esc leaves full screen (the title bar is hidden until then).
				void setWindowFullscreen(false);
			} else if (key.toLowerCase() === "f" && !e.shiftKey) {
				if (useFullscreen.getState().view) void closeImmersive();
				else void openImmersive();
			} else if (key.toLowerCase() === "l" && !e.shiftKey) toggleLyrics(navigate, window.location.pathname);
			else if (key === "[") {
				const s = useSettings.getState();
				s.set("sidebarCollapsed", !s.sidebarCollapsed);
			} else if (key.toLowerCase() === "s" && !e.shiftKey) void p.toggleShuffle();
			else if (key.toLowerCase() === "r" && !e.shiftKey) void p.cycleRepeat();
			else if (key === "/") {
				e.preventDefault();
				focusSearch(navigate);
			} else if (key === "?") openRef.current();
			else if (key.toLowerCase() === "g") pendingGRef.current = Date.now();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [navigate]);
}

function focusSearch(navigate: ReturnType<typeof useNavigate>) {
	const input = document.getElementById("global-search") ?? document.getElementById("search-page-input");
	if (input) (input as HTMLInputElement).focus();
	else navigate("/search");
}

/** On navigation: scroll to top, move focus to the page heading, announce the page. */
function useRouteFocus(scrollRef: React.RefObject<HTMLElement | null>) {
	const location = useLocation();
	const first = useRef(true);
	useEffect(() => {
		scrollRef.current?.scrollTo({ top: 0 });
		if (first.current) {
			first.current = false;
			return;
		}
		const id = window.setTimeout(() => {
			const heading = document.querySelector<HTMLElement>("[data-page-heading]");
			heading?.focus({ preventScroll: true });
			announce(document.title.replace(" · Statsify", ""));
		}, 120);
		return () => window.clearTimeout(id);
	}, [location.pathname, scrollRef]);
}

export function AppShell() {
	const scrollRef = useRef<HTMLElement>(null);
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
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
				<div aria-hidden className="pointer-events-none fixed inset-0 -z-[5]" style={{ background: "var(--canvas)" }} />
				<TitleBar />
				{/* The app itself. Hidden (and out of reach) under the full-screen player, so it
				    doesn't show through when the window is see-through. */}
				<div data-shell className={cn("contents", immersive && "invisible")} inert={immersive}>
					<div className="flex min-h-0 flex-1">
						<Sidebar />
						<div className="flex min-w-0 flex-1 flex-col">
							{/* Outside the scroller, so pages never slide under a see-through bar. */}
							<TopBar onShortcuts={() => setShortcutsOpen(true)} />
							<main ref={scrollRef} id="main" tabIndex={-1} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain focus:outline-none">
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
				{immersive ? (
					<Suspense fallback={null}>
						<Immersive />
					</Suspense>
				) : null}
			</div>
		</ScrollContext.Provider>
	);
}
