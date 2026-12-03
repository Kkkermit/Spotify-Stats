import { useEffect, useRef } from "react";
import { useNavigate, type NavigateFunction } from "react-router";
import { isTypingTarget } from "../../lib/hooks";
import { IS_DESKTOP, IS_MAC } from "../../lib/platform";
import { usePlayer } from "../../player/store";
import { useSettings } from "../../settings/store";
import { closeImmersive, openImmersive, setWindowFullscreen, toggleWindowFullscreen, useFullscreen } from "../../visuals/fullscreen";
import { toggleLyrics } from "../lyrics/useLyricsToggle";

/** "g" then one of these keys goes to that page. */
const GO_TO: Record<string, string> = { o: "/", t: "/top", r: "/recent", i: "/insights", l: "/library", s: "/settings" };
const GO_WINDOW_MS = 1200;
/** Controls that Space presses or toggles: on these it works the control, not play/pause. */
const SPACE_ACTIVATES = 'button, summary, [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="tab"], [role="option"]';

/** Whether Space is play/pause here, rather than working the control in focus. */
const spacePlays = (e: KeyboardEvent) => e.key === " " && !(e.target instanceof Element && e.target.closest(SPACE_ACTIVATES));

function focusSearch(navigate: NavigateFunction): void {
	const input = document.getElementById("global-search") ?? document.getElementById("search-page-input");
	if (input) input.focus();
	else navigate("/search");
}

/** App-wide keyboard shortcuts (listed in the shortcuts dialog). None fire while typing or in a dialog. */
export function useShortcuts(openShortcuts: () => void): void {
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
			// A held key repeats many times a second: act on the first press only, or holding Space,
			// S or F would flip playback, shuffle or full screen back and forth (and flood Spotify with
			// requests). A held Space still mustn't scroll the page.
			if (e.repeat) {
				if (spacePlays(e) && useSettings.getState().singleKeyShortcuts) e.preventDefault();
				return;
			}
			if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === "k") {
				e.preventDefault();
				focusSearch(navigate);
				return;
			}
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			if (key === "ArrowRight" && e.shiftKey) {
				e.preventDefault();
				void p.next();
				return;
			}
			if (key === "ArrowLeft" && e.shiftKey) {
				e.preventDefault();
				void p.previous();
				return;
			}
			if (key === "F11" && IS_DESKTOP) {
				// Browsers handle F11 themselves; the desktop app does it here.
				e.preventDefault();
				void toggleWindowFullscreen();
				return;
			}
			if (key === "Escape" && IS_DESKTOP && !IS_MAC && useFullscreen.getState().windowFullscreen && !useFullscreen.getState().view) {
				// Like a browser: Esc leaves full screen (the title bar is hidden until then). Not on a
				// Mac, where full screen is the system's and apps leave Esc to what's on screen.
				void setWindowFullscreen(false);
				return;
			}
			// Everything below is a single character key (WCAG 2.1.4): off when the user says so.
			if (!useSettings.getState().singleKeyShortcuts) return;
			if (Date.now() - pendingGRef.current < GO_WINDOW_MS) {
				const to = GO_TO[key.toLowerCase()];
				pendingGRef.current = 0;
				if (to) {
					e.preventDefault();
					navigate(to);
					return;
				}
			}
			if (spacePlays(e)) {
				e.preventDefault();
				void p.togglePlay();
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
