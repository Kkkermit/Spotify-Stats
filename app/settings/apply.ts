import { useEffect, useLayoutEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { useMediaQuery } from "../lib/hooks";
import { announce } from "../lib/notify";
import { IS_DESKTOP, setWebviewZoom, setWindowTheme } from "../lib/platform";
import { useSeeThrough } from "../visuals/fullscreen";
import { useWindowMaterial } from "../visuals/windowMaterial";
import { accentColor, accentTokens } from "./accent";
import { clampScale, UI_SCALE, useSettings, type ThemeId } from "./store";

/** The accent tokens of the last session, which index.html applies before the first paint. */
const ACCENT_CACHE_KEY = "ss.accentVars";

export function resolveTheme(theme: ThemeId, prefersLight: boolean): Exclude<ThemeId, "system"> {
	if (theme !== "system") return theme;
	return prefersLight ? "light" : "midnight";
}

/** Surface opacities derived from the transparency slider (0-90 % see-through). */
export function transparencyVars(enabled: boolean, level: number): { bg: number; surface: number } {
	if (!enabled) return { bg: 1, surface: 1 };
	const t = Math.min(90, Math.max(0, level)) / 100;
	// Cards stay noticeably more opaque than the canvas so text keeps its contrast.
	return { bg: Number((1 - t).toFixed(3)), surface: Number((1 - t * 0.55).toFixed(3)) };
}

/** Writes the user's appearance settings onto <html> as data attributes and CSS variables. */
export function useApplySettings(): void {
	// Only what is applied here: this runs in the app root, which re-renders when it changes.
	const s = useSettings(
		useShallow(({ theme, accent, accentColor, transparency, transparencyLevel, blur, performance, motion, uiScale, desktopEffect }) => ({
			theme,
			accent,
			accentColor,
			transparency,
			transparencyLevel,
			blur,
			performance,
			motion,
			uiScale,
			desktopEffect,
		})),
	);
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
	const theme = resolveTheme(s.theme, prefersLight);
	const seeThrough = useSeeThrough(s.transparency);

	// Before the paint, in the same commit as the views that read the same state (the album
	// backdrop, the full-screen player): written after it, a frame would show them disagreeing.
	useLayoutEffect(() => {
		const root = document.documentElement;
		root.dataset.theme = theme;
		root.dataset.scheme = theme === "light" ? "light" : "dark";
		root.dataset.accent = s.accent;
		root.dataset.transparent = String(seeThrough);
		root.dataset.perf = String(s.performance);
		const reduced = s.motion === "reduced" || (s.motion === "system" && prefersReducedMotion);
		root.dataset.motion = reduced ? "reduced" : "full";
		const { bg, surface } = transparencyVars(seeThrough, s.transparencyLevel);
		root.style.setProperty("--bg-alpha", String(bg));
		root.style.setProperty("--surface-alpha", String(surface));
		const glass = seeThrough && s.blur && !s.performance;
		root.dataset.glass = String(glass);
		root.style.setProperty("--glass-blur", glass ? "22px" : "0px");
		// Very see-through: text that sits straight on the background gets a soft shadow, so it
		// stays readable over whatever is behind the window.
		root.dataset.legibility = seeThrough && s.transparencyLevel >= 50 ? "boost" : "normal";
		const meta = document.querySelector('meta[name="theme-color"]');
		meta?.setAttribute("content", theme === "light" ? "#f3f5f1" : "#070707");
	}, [theme, s.accent, seeThrough, s.transparencyLevel, s.blur, s.performance, s.motion, prefersReducedMotion]);

	// Accent: any colour, turned into readable tokens for this theme (see accent.ts).
	useLayoutEffect(() => {
		const vars = accentTokens(accentColor(s.accent, s.accentColor), theme);
		for (const [name, value] of Object.entries(vars)) document.documentElement.style.setProperty(name, value);
		try {
			localStorage.setItem(ACCENT_CACHE_KEY, JSON.stringify({ theme, vars }));
		} catch {
			/* storage full or blocked: the first paint just starts green */
		}
	}, [theme, s.accent, s.accentColor]);

	// Interface size. The desktop app zooms the webview itself; the web version scales the
	// root font size, which everything sized in rem (nearly all of the UI) follows.
	useEffect(() => {
		const root = document.documentElement;
		let cancelled = false;
		void setWebviewZoom(s.uiScale).then((zoomed) => {
			if (cancelled) return;
			root.style.fontSize = zoomed || s.uiScale === 1 ? "" : `${s.uiScale * 100}%`;
			// The webview's zoom scales the page but not the window's own controls (a Mac's traffic
			// lights): what has to line up with them divides by it, staying the same size on screen.
			root.style.setProperty("--ui-zoom", zoomed ? String(s.uiScale) : "1");
		});
		return () => {
			cancelled = true;
		};
	}, [s.uiScale]);

	// Desktop (Windows): Mica or Acrylic behind the see-through window, the same whether it has
	// focus or not, and steady through moves, maximising and full screen (see windowMaterial.ts).
	useWindowMaterial({ material: s.desktopEffect, transparency: s.transparency, performance: s.performance });

	// Windows: the material's light or dark tint follows the app's theme, so dark themes get dark
	// glass (and light text keeps its contrast) on light Windows too. macOS: the window's frame
	// follows it. System follows the system.
	const windowTheme = s.theme === "system" ? null : theme === "light" ? "light" : "dark";
	useEffect(() => {
		void setWindowTheme(windowTheme);
	}, [windowTheme]);
}

/** Ctrl/Cmd with = or +, - and 0: bigger, smaller, reset. Browsers zoom themselves on the web. */
export function useZoomShortcuts(): void {
	useEffect(() => {
		if (!IS_DESKTOP) return;
		const onKey = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
			const { uiScale, set } = useSettings.getState();
			let next: number | null = null;
			if (e.key === "=" || e.key === "+") next = clampScale(uiScale + UI_SCALE.step);
			else if (e.key === "-" || e.key === "_") next = clampScale(uiScale - UI_SCALE.step);
			else if (e.key === "0") next = 1;
			if (next === null) return;
			e.preventDefault();
			if (next !== uiScale) set("uiScale", next);
			announce(`Interface size ${Math.round(next * 100)}%`);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
}

export function useReducedMotion(): boolean {
	const motion = useSettings((s) => s.motion);
	const prefersReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
	return motion === "reduced" || (motion === "system" && prefersReduced);
}
