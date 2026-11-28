import { useEffect } from "react";
import { useMediaQuery } from "../lib/hooks";
import { IS_DESKTOP, setWindowEffect } from "../lib/platform";
import { useSettings, type ThemeId } from "./store";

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
	const s = useSettings();
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
	const theme = resolveTheme(s.theme, prefersLight);

	useEffect(() => {
		const root = document.documentElement;
		root.dataset.theme = theme;
		root.dataset.scheme = theme === "light" ? "light" : "dark";
		root.dataset.accent = s.accent;
		root.dataset.transparent = String(s.transparency);
		root.dataset.perf = String(s.performance);
		const reduced = s.motion === "reduced" || (s.motion === "system" && prefersReducedMotion);
		root.dataset.motion = reduced ? "reduced" : "full";
		const { bg, surface } = transparencyVars(s.transparency, s.transparencyLevel);
		root.style.setProperty("--bg-alpha", String(bg));
		root.style.setProperty("--surface-alpha", String(surface));
		root.style.setProperty("--glass-blur", s.transparency && s.blur && !s.performance ? "22px" : "0px");
		const meta = document.querySelector('meta[name="theme-color"]');
		meta?.setAttribute("content", theme === "light" ? "#f3f5f1" : "#070707");
	}, [theme, s.accent, s.transparency, s.transparencyLevel, s.blur, s.performance, s.motion, prefersReducedMotion]);

	// Desktop: Windows 11 Mica/Acrylic behind the window only while transparency is on.
	useEffect(() => {
		if (!IS_DESKTOP) return;
		void setWindowEffect(s.transparency && !s.performance ? s.desktopEffect : "none");
	}, [s.transparency, s.desktopEffect, s.performance]);
}

export function useReducedMotion(): boolean {
	const motion = useSettings((s) => s.motion);
	const prefersReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
	return motion === "reduced" || (motion === "system" && prefersReduced);
}
