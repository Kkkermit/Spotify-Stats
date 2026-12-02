import { useLayoutEffect, useState } from "react";
import { useMediaQuery } from "../lib/hooks";
import { resolveTheme } from "../settings/apply";
import { useSettings } from "../settings/store";
import { AlbumWaves } from "./AlbumWaves";
import { backdropLayers, backdropShown } from "./backdrop";
import { useFullscreen, useSeeThrough } from "./fullscreen";
import { useAlbumColors, useWaveMotion } from "./hooks";
import type { RGB } from "./palette";

/**
 * Album colours behind the whole app.
 * - Opaque: flowing waves in full screen (or always, if chosen), with panels slightly see-through.
 * - Transparent: the see-through background itself, at the chosen transparency: neutral glass
 *   (the theme's canvas) with the playing song's colours drifting in as a soft tint (see
 *   backdrop.ts). Without colours from the artwork, it stays neutral: never the stand-in greens,
 *   and no flash of them while a new cover is read.
 * Whether it shows at all is decided by backdropShown (backdrop.ts): whenever the window isn't
 * see-through (a full-screen desktop window never is, see useSeeThrough), the opaque choice applies,
 * whatever the transparency setting, and it stays under the full-screen player (still, when the
 * player's own waves cover it).
 */
export function AlbumBackdrop() {
	const s = useSettings();
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	// About to be full screen counts: the page turns solid just before the window grows (see
	// useSeeThrough), and "In full screen" has to be there in that frame, not a bare canvas.
	const windowFullscreen = useFullscreen((f) => f.windowFullscreen || f.enteringFullscreen);
	const immersive = useFullscreen((f) => f.view !== null);
	const seeThrough = useSeeThrough(s.transparency);
	const contrast = resolveTheme(s.theme, prefersLight) === "contrast";
	const active = backdropShown({ contrast, seeThrough, ambient: s.ambient, albumBackground: s.albumBackground, windowFullscreen });
	const { colors, real, waiting, scheme } = useAlbumColors(active);
	const waveMotion = useWaveMotion(seeThrough);
	// Opaque, the full-screen player's own waves cover it: one still frame, nothing to keep drawing.
	const motion = immersive && !seeThrough ? "still" : waveMotion;
	// The last colours read from artwork, so the tint can fade out in them when they go away.
	const [kept, setKept] = useState<RGB[] | null>(null);
	if (real && kept !== colors) setKept(colors);
	const layers = backdropLayers({ seeThrough, level: s.transparencyLevel, tinted: real });
	// Opaque, no waves while the cover's colours are still being read (the canvas shows meanwhile):
	// the stand-in greens would come first and then glide into the cover's colours.
	const waveColors = seeThrough ? kept : waiting ? null : colors;

	// Before the paint, with the render that adds or removes the backdrop: a frame of the backdrop
	// without the attribute would show the app's own canvas over it as well (glass on glass).
	useLayoutEffect(() => {
		document.documentElement.dataset.backdrop = active ? "album" : "plain";
		return () => {
			document.documentElement.dataset.backdrop = "plain";
		};
	}, [active]);

	if (!active) return null;
	return (
		<div aria-hidden data-testid="album-backdrop" data-tint={layers.waves > 0 ? "album" : "none"} className="pointer-events-none fixed inset-0 -z-10" style={{ opacity: layers.opacity }}>
			{/* The theme's canvas: the see-through glass itself, and, opaque, what shows until the waves fade in. */}
			<div className="absolute inset-0 bg-canvas" />
			{waveColors ? (
				<div className="absolute inset-0 animate-fade-in transition-opacity duration-700" style={{ opacity: layers.waves }}>
					{/* Still while faded out: an invisible layer shouldn't keep drawing. */}
					<AlbumWaves colors={waveColors} motion={layers.waves > 0 ? motion : "still"} gloss={seeThrough ? 0.08 : scheme === "light" ? 0.1 : 0.16} />
				</div>
			) : null}
		</div>
	);
}
