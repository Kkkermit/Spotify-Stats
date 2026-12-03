/**
 * Full screen: the window itself (F11 in the desktop app, ⌃⌘F on a Mac, the Fullscreen API in a
 * browser), and the immersive player views (album cover, lyrics, or both side by side) that cover
 * the whole app.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { IS_DESKTOP, IS_MAC } from "../lib/env";
import { pageSeeThrough } from "./windowMaterial";

/**
 * The desktop app's key for a full-screen window, as `aria-keyshortcuts` writes it. On a Mac, F11
 * shows the desktop, and ⌃⌘F is the system's own: the app menu's Toggle Full Screen answers it
 * (the page lets it through) and the window ends up just as it does from F11 here, through the
 * resize that useWindowFullscreenSync follows.
 */
export const WINDOW_FULLSCREEN_KEYS = IS_MAC ? "Control+Meta+F" : "F11";

export type ImmersiveView = "cover" | "lyrics" | "both";

const IMMERSIVE_VIEWS: readonly string[] = ["cover", "lyrics", "both"] satisfies ImmersiveView[];
const VIEW_KEY = "ss.fullscreenView";

const isImmersiveView = (v: string | null): v is ImmersiveView => v !== null && IMMERSIVE_VIEWS.includes(v);

/** The view chosen last time, so F opens the one you like. */
function rememberedView(): ImmersiveView {
	try {
		const v = localStorage.getItem(VIEW_KEY);
		return isImmersiveView(v) ? v : "cover";
	} catch {
		return "cover";
	}
}

function rememberView(view: ImmersiveView): void {
	try {
		localStorage.setItem(VIEW_KEY, view);
	} catch {
		/* private mode: it just isn't remembered */
	}
}

interface FullscreenState {
	/** The window (or browser page) fills the screen. */
	windowFullscreen: boolean;
	/** The immersive player is open, showing this view. */
	view: ImmersiveView | null;
	/** Opening the immersive view made the window full screen, so closing it should undo that. */
	enteredForView: boolean;
	/** Desktop: the window was asked to go full screen and isn't yet; the page is solid already. */
	enteringFullscreen: boolean;
}

export const useFullscreen = create<FullscreenState>(() => ({ windowFullscreen: false, view: null, enteredForView: false, enteringFullscreen: false }));

async function desktopWindow() {
	const { getCurrentWindow } = await import("@tauri-apps/api/window");
	return getCurrentWindow();
}

async function readWindowFullscreen(): Promise<boolean> {
	if (IS_DESKTOP) {
		try {
			return await (await desktopWindow()).isFullscreen();
		} catch {
			return false;
		}
	}
	return Boolean(document.fullscreenElement);
}

/**
 * Changes to the window's full screen, one at a time, and where the latest one asked to take it.
 * Going full screen takes a moment, and someone pressing F quickly asks again before it's done:
 * deciding from the state the window was in would leave the player open in a normal window, or
 * the window full screen with the player closed.
 */
let transitions: Promise<unknown> = Promise.resolve();
let queued = 0;
let heading = false;

/** Whether the window is, or is about to be, full screen. */
function fullscreenSoon(): boolean {
	return queued > 0 ? heading : useFullscreen.getState().windowFullscreen;
}

/**
 * Resolves once the page has painted what was just rendered: after the next two animation frames,
 * or 100 ms if frames don't come (a hidden window).
 */
function painted(): Promise<void> {
	return new Promise((resolve) => {
		const fallback = window.setTimeout(resolve, 100);
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				window.clearTimeout(fallback);
				resolve();
			}),
		);
	});
}

async function applyWindowFullscreen(on: boolean): Promise<boolean> {
	// Asked again since (pressed twice quickly, say): only the latest request is carried out.
	if (on === heading) {
		try {
			if (IS_DESKTOP) {
				// The page turns solid before the window grows rather than after it, so a see-through
				// window never covers the screen, not even for a few frames (see useSeeThrough).
				if (on && document.documentElement.dataset.transparent === "true") {
					useFullscreen.setState({ enteringFullscreen: true });
					await painted();
				}
				await (await desktopWindow()).setFullscreen(on);
			} else if (on && !document.fullscreenElement) {
				await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
			} else if (!on && document.fullscreenElement) {
				await document.exitFullscreen?.();
			}
		} catch {
			// Refused (no user gesture, or not supported): the views still work inside the window.
		}
	}
	const now = await readWindowFullscreen();
	useFullscreen.setState({ windowFullscreen: now, enteringFullscreen: false });
	return now;
}

/** Make the window full screen (or not). Resolves to whether it now is. */
export function setWindowFullscreen(on: boolean): Promise<boolean> {
	heading = on;
	queued++;
	const run = transitions.then(() => applyWindowFullscreen(on)).finally(() => queued--);
	transitions = run.catch(() => undefined);
	return run;
}

export function toggleWindowFullscreen(): Promise<boolean> {
	return setWindowFullscreen(!fullscreenSoon());
}

/**
 * Desktop: take the window out of full screen and resolve once it is out for real, so that it can
 * be hidden. macOS reports a window out of full screen the moment it's asked (tao), while it is
 * still animating back to its place, and a window hidden before that leaves its full-screen Space
 * behind, empty. The way out ends with a resize that finds the window no longer full screen: done
 * once `quietMs` pass without another, or after `timeoutMs` whatever happened. Resolves at once if
 * the window isn't full screen.
 */
export async function leaveWindowFullscreen({ quietMs = 400, timeoutMs = 1500 } = {}): Promise<void> {
	if (!IS_DESKTOP || !(await readWindowFullscreen())) return;
	const win = await desktopWindow();
	await new Promise<void>((resolve) => {
		let over = false;
		let quiet = 0;
		let stop: (() => void) | undefined;
		const end = () => {
			over = true;
			window.clearTimeout(deadline);
			window.clearTimeout(quiet);
			stop?.();
			resolve();
		};
		const deadline = window.setTimeout(end, timeoutMs);
		// Listening before asking, so the resize that ends it can't be missed.
		void win
			.onResized(() => {
				window.clearTimeout(quiet);
				void win.isFullscreen().then(
					(on) => {
						if (on || over) return;
						window.clearTimeout(quiet);
						quiet = window.setTimeout(end, quietMs);
					},
					() => undefined,
				);
			})
			.then(
				(fn) => {
					if (over) fn();
					else stop = fn;
				},
				() => undefined,
			)
			.then(() => setWindowFullscreen(false));
	});
}

let returnFocus: HTMLElement | null = null;

/**
 * Open the immersive player, taking the window full screen for it. With no view, it opens the
 * one used last. Asking for the cover or the lyrics while "both" is the favourite opens both,
 * since that shows them anyway.
 */
export async function openImmersive(view?: ImmersiveView): Promise<void> {
	// Where focus goes back to on close. Taken now: once the player is open the app behind it is
	// inert, and the browser moves focus off anything inert.
	if (!useFullscreen.getState().view && document.activeElement instanceof HTMLElement) returnFocus = document.activeElement;
	const last = rememberedView();
	const chosen = !view ? last : last === "both" ? "both" : view;
	const { view: current, enteredForView } = useFullscreen.getState();
	const wasFullscreen = fullscreenSoon();
	useFullscreen.setState({ view: chosen, enteredForView: current ? enteredForView : !wasFullscreen });
	if (!wasFullscreen) await setWindowFullscreen(true);
}

/** The element that had focus before the player opened (once; it's forgotten after). */
export function takeReturnFocus(): HTMLElement | null {
	const el = returnFocus;
	returnFocus = null;
	return el;
}

export function switchImmersive(view: ImmersiveView): void {
	if (!useFullscreen.getState().view) return;
	useFullscreen.setState({ view });
	rememberView(view);
}

/** Close the immersive player, leaving full screen if it was entered for it. */
export async function closeImmersive(): Promise<void> {
	const { view, enteredForView } = useFullscreen.getState();
	if (!view) return;
	useFullscreen.setState({ view: null, enteredForView: false });
	if (enteredForView) await setWindowFullscreen(false);
}

/**
 * Keep `windowFullscreen` true to the window: F11, Esc in a browser, OS gestures. A resize sends
 * a burst of events (several per frame while dragging an edge), so the window is asked once the
 * burst settles rather than once per event.
 */
export function useWindowFullscreenSync(): void {
	useEffect(() => {
		let disposed = false;
		let unlisten: (() => void) | undefined;
		let timer = 0;
		const check = () => {
			void readWindowFullscreen().then((on) => {
				if (!disposed && on !== useFullscreen.getState().windowFullscreen) useFullscreen.setState({ windowFullscreen: on });
			});
		};
		const update = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(check, 120);
		};
		check();
		if (IS_DESKTOP) {
			void desktopWindow()
				.then((win) => win.onResized(update))
				.then((fn) => {
					if (disposed) fn();
					else unlisten = fn;
				})
				.catch(() => undefined);
		} else {
			document.addEventListener("fullscreenchange", update);
		}
		return () => {
			disposed = true;
			window.clearTimeout(timer);
			unlisten?.();
			document.removeEventListener("fullscreenchange", update);
		};
	}, []);
}

/**
 * Whether the desktop window is see-through right now. Never while it's full screen, or about to
 * be: Windows can't keep a see-through window that covers the whole screen steady (it flickers
 * between see-through and solid), it has no frame to draw Mica or Acrylic in, and there's nothing
 * behind it worth seeing. The material stays set behind the solid page (see windowMaterial.ts). The
 * browser version is unaffected.
 */
export function useSeeThrough(transparency: boolean): boolean {
	const fullscreen = useFullscreen((f) => f.windowFullscreen || f.enteringFullscreen);
	return pageSeeThrough(transparency, IS_DESKTOP && fullscreen);
}
