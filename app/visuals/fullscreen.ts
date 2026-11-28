/**
 * Full screen: the window itself (F11 in the desktop app, the Fullscreen API in a browser), and
 * the immersive player views (album cover, or lyrics) that cover the whole app.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { IS_DESKTOP } from "../lib/env";

export type ImmersiveView = "cover" | "lyrics";

interface FullscreenState {
	/** The window (or browser page) fills the screen. */
	windowFullscreen: boolean;
	/** The immersive player is open, showing this view. */
	view: ImmersiveView | null;
	/** Opening the immersive view made the window full screen, so closing it should undo that. */
	enteredForView: boolean;
}

export const useFullscreen = create<FullscreenState>(() => ({ windowFullscreen: false, view: null, enteredForView: false }));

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

/** Make the window full screen (or not). Resolves to whether it now is. */
export async function setWindowFullscreen(on: boolean): Promise<boolean> {
	try {
		if (IS_DESKTOP) {
			await (await desktopWindow()).setFullscreen(on);
		} else if (on && !document.fullscreenElement) {
			await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
		} else if (!on && document.fullscreenElement) {
			await document.exitFullscreen?.();
		}
	} catch {
		// Refused (no user gesture, or not supported): the views still work inside the window.
	}
	const now = await readWindowFullscreen();
	useFullscreen.setState({ windowFullscreen: now });
	return now;
}

export function toggleWindowFullscreen(): Promise<boolean> {
	return setWindowFullscreen(!useFullscreen.getState().windowFullscreen);
}

/** Open the immersive player, taking the window full screen for it. */
export async function openImmersive(view: ImmersiveView): Promise<void> {
	const wasFullscreen = useFullscreen.getState().windowFullscreen;
	useFullscreen.setState({ view, enteredForView: useFullscreen.getState().view ? useFullscreen.getState().enteredForView : !wasFullscreen });
	if (!wasFullscreen) await setWindowFullscreen(true);
}

export function switchImmersive(view: ImmersiveView): void {
	if (useFullscreen.getState().view) useFullscreen.setState({ view });
}

/** Close the immersive player, leaving full screen if it was entered for it. */
export async function closeImmersive(): Promise<void> {
	const { view, enteredForView } = useFullscreen.getState();
	if (!view) return;
	useFullscreen.setState({ view: null, enteredForView: false });
	if (enteredForView) await setWindowFullscreen(false);
}

/** Keep `windowFullscreen` true to the window: F11, Esc in a browser, OS gestures. */
export function useWindowFullscreenSync(): void {
	useEffect(() => {
		let disposed = false;
		let unlisten: (() => void) | undefined;
		const update = () => {
			void readWindowFullscreen().then((on) => {
				if (!disposed && on !== useFullscreen.getState().windowFullscreen) useFullscreen.setState({ windowFullscreen: on });
			});
		};
		update();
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
			unlisten?.();
			document.removeEventListener("fullscreenchange", update);
		};
	}, []);
}
