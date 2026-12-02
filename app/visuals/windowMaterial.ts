/**
 * The material Windows draws behind the see-through desktop window (Settings → Window material:
 * Clear, Acrylic or Mica), and whether the page lets it show.
 *
 * Why it works this way (Windows 11, WebView2, Tauri 2 with window-vibrancy 0.8):
 * - Mica and Acrylic are DWM system backdrops. Windows draws them only while the window's frame
 *   is drawn active and a flat, dark colour otherwise. The desktop shell keeps the frame drawn
 *   active while a material is on (src-tauri/src/window_material.rs), so a material looks the same
 *   whether the window has focus or not, and nothing here switches material on focus.
 * - There is no "blur" stand-in for an inactive window. Plain blur-behind is an undocumented
 *   accent that lags and flickers between clear and frosted while windows move on Windows 11 22H2
 *   and later, and Tauri's `set_effects` doesn't remove one effect before applying another, so it
 *   ends up stacked under Acrylic: dark, flickering glass.
 * - Full screen (F11, the full-screen player) is solid: a see-through window that covers a whole
 *   monitor has no frame for DWM to draw a backdrop in, and isn't drawn steadily. The material
 *   stays set behind the solid page, so entering and leaving full screen changes nothing on the
 *   window itself; it is re-asserted once the window has settled back.
 * - Windows may redraw a window's frame or backdrop when it moves to another monitor, changes
 *   scale, leaves full screen or comes back from minimised. The controller never trusts its own
 *   record blindly: once such a burst settles, it asks the shell to make sure the material is
 *   still drawn (a no-op on screen when it is).
 */
import { useEffect, useRef } from "react";
import { IS_DESKTOP, desktopMaterialWindow, windowMaterialsAvailable, type DesktopEffect } from "../lib/platform";

export interface MaterialSettings {
	/** The chosen material (`desktopEffect` in settings). */
	material: DesktopEffect;
	/** The see-through setting. */
	transparency: boolean;
	/** Performance mode: no material. */
	performance: boolean;
}

export interface WindowState {
	/** F11 or the full-screen player. While minimised: what the window comes back as. */
	fullscreen: boolean;
	maximized: boolean;
	minimized: boolean;
	/** The active window (another app or another monitor has focus when false). */
	focused: boolean;
}

export interface MaterialDecision {
	/** What Windows draws behind the window. */
	effect: DesktopEffect;
	/** Whether the page is see-through, letting the material (or the desktop) show. */
	seeThrough: boolean;
}

/** The page is see-through when the setting is on, except while the desktop window is full screen. */
export function pageSeeThrough(transparency: boolean, fullscreen: boolean): boolean {
	return transparency && !fullscreen;
}

/**
 * The window's material and the page's see-through for the settings and the window's state.
 * Focus, maximising and minimising never change it: a material that changed with them is what
 * flickered. Full screen makes the page solid and keeps the material set behind it.
 */
export function decideMaterial(settings: MaterialSettings, state: WindowState): MaterialDecision {
	return {
		effect: settings.transparency && !settings.performance ? settings.material : "none",
		seeThrough: pageSeeThrough(settings.transparency, state.fullscreen),
	};
}

/** The parts of the desktop window the controller drives (a fake in tests). */
export interface MaterialWindow {
	/** Draw `effect` behind the window; with `reassert`, make sure the one set is still drawn. */
	setMaterial(effect: DesktopEffect, reassert: boolean): Promise<void>;
	readState(): Promise<Omit<WindowState, "focused">>;
	listen(handlers: MaterialWindowEvents): Promise<() => void>;
}

export interface MaterialWindowEvents {
	focus(focused: boolean): void;
	/** The window moved, was resized (maximise, full screen, minimise, restore) or changed scale. */
	changed(kind: "move" | "resize" | "scale"): void;
}

/** A move or resize sends events every frame: act once they have stopped for this long. */
export const SETTLE_MS = 250;
/** Focus can flip several times in a row (a click through another window): act once it rests. */
export const FOCUS_SETTLE_MS = 150;

export interface MaterialController {
	start(): void;
	update(settings: MaterialSettings): void;
	dispose(): void;
}

/**
 * Applies the material to the window, one request at a time:
 * - a change of material is sent at once, unless the window is moving or resizing, minimised, or
 *   another change follows in the same tick; then once that's over, only the last one;
 * - after a move, resize, scale change or regained focus has settled, the material is
 *   re-asserted once (the shell checks what Windows draws and fixes it only if it differs);
 * - nothing is sent while minimised; restoring settles like any resize and re-asserts.
 */
export function createMaterialController(win: MaterialWindow): MaterialController {
	let settings: MaterialSettings | null = null;
	let state: WindowState = { fullscreen: false, maximized: false, minimized: false, focused: true };
	/** What the last request set; null while unknown (nothing sent yet, or the last one failed). */
	let applied: DesktopEffect | null = null;
	let reassertDue = false;
	/** Waiting for the window to settle (or reading its state): hold changes until then. */
	let busy = false;
	/** Within that, the window is moving, resizing or changing scale. */
	let moving = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let flushQueued = false;
	let requests: Promise<void> = Promise.resolve();
	let disposed = false;
	let unlisten: (() => void) | undefined;

	const send = (effect: DesktopEffect, reassert: boolean) => {
		applied = effect;
		requests = requests
			.then(() => win.setMaterial(effect, reassert))
			.catch(() => {
				// Unknown again, so the next chance sends it afresh.
				if (applied === effect) applied = null;
			});
	};

	const flush = () => {
		if (disposed || !settings || busy || state.minimized) return;
		const { effect } = decideMaterial(settings, state);
		if (effect !== applied) {
			reassertDue = false;
			send(effect, false);
		} else if (reassertDue) {
			reassertDue = false;
			// Without a material there is nothing Windows could have dropped.
			if (effect !== "none") send(effect, true);
		}
	};

	const settle = async () => {
		timer = undefined;
		try {
			const read = await win.readState();
			state = { ...state, ...read };
		} catch {
			/* keep the last known state */
		}
		// More events came while reading: the burst goes on, and its own settle will flush.
		if (disposed || timer !== undefined) return;
		busy = false;
		moving = false;
		flush();
	};

	const wait = (ms: number) => {
		busy = true;
		if (timer !== undefined) clearTimeout(timer);
		timer = setTimeout(() => void settle(), ms);
	};

	const events: MaterialWindowEvents = {
		focus(focused) {
			state = { ...state, focused };
			if (!focused || disposed) return;
			reassertDue = true;
			// Within a move or resize, wait for it to end; otherwise only for focus to rest.
			wait(moving ? SETTLE_MS : FOCUS_SETTLE_MS);
		},
		changed() {
			if (disposed) return;
			reassertDue = true;
			moving = true;
			wait(SETTLE_MS);
		},
	};

	return {
		start() {
			void win
				.listen(events)
				.then((off) => {
					if (disposed) off();
					else unlisten = off;
				})
				.catch(() => undefined);
			// Read the state the window starts in (it can start maximised, or minimised) first.
			busy = true;
			void settle();
		},
		update(next) {
			settings = next;
			if (flushQueued) return;
			flushQueued = true;
			queueMicrotask(() => {
				flushQueued = false;
				flush();
			});
		},
		dispose() {
			disposed = true;
			if (timer !== undefined) clearTimeout(timer);
			timer = undefined;
			unlisten?.();
			unlisten = undefined;
		},
	};
}

/** Desktop (Windows): keep the window's material in step with the settings and the window. */
export function useWindowMaterial(settings: MaterialSettings): void {
	const controller = useRef<MaterialController | null>(null);

	useEffect(() => {
		if (!IS_DESKTOP || !windowMaterialsAvailable()) return;
		const c = createMaterialController(desktopMaterialWindow());
		controller.current = c;
		c.start();
		return () => {
			c.dispose();
			controller.current = null;
		};
	}, []);

	// Runs after the effect above whenever that one runs, so a new controller gets the settings.
	const { material, transparency, performance } = settings;
	useEffect(() => {
		controller.current?.update({ material, transparency, performance });
	}, [material, transparency, performance]);
}
