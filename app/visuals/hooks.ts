import { useMemo } from "react";
import { useMediaQuery } from "../lib/hooks";
import { pickImage } from "../lib/images";
import { usePlayer } from "../player/store";
import { resolveTheme, useReducedMotion } from "../settings/apply";
import { useSettings } from "../settings/store";
import type { WaveMotion } from "./AlbumWaves";
import { FALLBACK_PALETTE, toneForBackground, useArtworkPaletteState, type RGB } from "./palette";

type Scheme = "dark" | "light";

/**
 * The playing song's colours, toned for the current theme (pale for Light, deep otherwise).
 * `colors` is null while its artwork gives none: nothing playing, a first cover still being read
 * (`waiting`), or one that can't be read.
 */
export function useArtworkColors(enabled = true): { colors: RGB[] | null; waiting: boolean; scheme: Scheme } {
	const theme = useSettings((s) => s.theme);
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const scheme = resolveTheme(theme, prefersLight) === "light" ? "light" : "dark";
	const art = usePlayer((s) => pickImage(s.state?.item?.album.images, 64));
	// Until the player first answers, whether anything is playing isn't known yet: that's waiting
	// too, not "nothing playing".
	const loaded = usePlayer((s) => s.loaded);
	const { colors, waiting } = useArtworkPaletteState(enabled ? art : null);
	return { colors: useMemo(() => (colors ? toneForBackground(colors, scheme) : null), [colors, scheme]), waiting: waiting || (enabled && !loaded), scheme };
}

/**
 * The playing song's colours as useArtworkColors finds them, with the logo greens standing in when
 * there are none: for the full-screen player and the opaque waves, where colour is the point.
 * `real` is false while the stand-in shows. While a cover is still being read (`waiting`), callers
 * show no waves rather than the greens, which would then glide into the cover's colours.
 */
export function useAlbumColors(enabled = true): { colors: RGB[]; real: boolean; waiting: boolean; scheme: Scheme } {
	const { colors, waiting, scheme } = useArtworkColors(enabled);
	const fallback = useMemo(() => toneForBackground(FALLBACK_PALETTE, scheme), [scheme]);
	return { colors: colors ?? fallback, real: colors !== null, waiting, scheme };
}

/** How the waves move: still for reduced motion and performance mode, slow when see-through. */
export function useWaveMotion(transparent: boolean): WaveMotion {
	const reduced = useReducedMotion();
	const perf = useSettings((s) => s.performance);
	return reduced || perf ? "still" : transparent ? "drift" : "flow";
}
