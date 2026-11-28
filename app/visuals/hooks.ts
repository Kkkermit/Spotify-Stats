import { useMemo } from "react";
import { useMediaQuery } from "../lib/hooks";
import { pickImage } from "../lib/images";
import { usePlayer } from "../player/store";
import { resolveTheme, useReducedMotion } from "../settings/apply";
import { useSettings } from "../settings/store";
import type { WaveMotion } from "./AlbumWaves";
import { toneForBackground, usePalette, type RGB } from "./palette";

/** The playing song's colours, toned for the current theme (pale for Light, deep otherwise). */
export function useAlbumColors(enabled = true): { colors: RGB[]; scheme: "dark" | "light" } {
	const theme = useSettings((s) => s.theme);
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const scheme = resolveTheme(theme, prefersLight) === "light" ? "light" : "dark";
	const art = usePlayer((s) => pickImage(s.state?.item?.album.images, 64));
	const { colors } = usePalette(enabled ? art : null);
	return { colors: useMemo(() => toneForBackground(colors, scheme), [colors, scheme]), scheme };
}

/** How the waves move: still for reduced motion and performance mode, slow when see-through. */
export function useWaveMotion(transparent: boolean): WaveMotion {
	const reduced = useReducedMotion();
	const perf = useSettings((s) => s.performance);
	return reduced || perf ? "still" : transparent ? "drift" : "flow";
}
