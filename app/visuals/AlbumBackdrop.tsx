import { useEffect } from "react";
import { useMediaQuery } from "../lib/hooks";
import { resolveTheme } from "../settings/apply";
import { useSettings } from "../settings/store";
import { AlbumWaves } from "./AlbumWaves";
import { useFullscreen, useSeeThrough } from "./fullscreen";
import { useAlbumColors, useWaveMotion } from "./hooks";

/**
 * Album colours behind the whole app.
 * - Opaque: flowing waves in full screen (or always, if chosen), with panels slightly see-through.
 * - Transparent: the waves become the see-through background itself, at the chosen
 *   transparency, drifting slowly, so the apps behind the window stay visible.
 * Never in High contrast, and hidden while the immersive player (which has its own) is open.
 * A full-screen desktop window is never see-through (see useSeeThrough), so it gets the opaque look.
 */
export function AlbumBackdrop() {
	const s = useSettings();
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const windowFullscreen = useFullscreen((f) => f.windowFullscreen);
	const immersive = useFullscreen((f) => f.view !== null);
	const seeThrough = useSeeThrough(s.transparency);
	const contrast = resolveTheme(s.theme, prefersLight) === "contrast";
	const active = !contrast && !immersive && (s.transparency ? s.ambient : s.albumBackground === "always" || (s.albumBackground === "fullscreen" && windowFullscreen));
	const { colors, scheme } = useAlbumColors(active);
	const motion = useWaveMotion(seeThrough);

	useEffect(() => {
		document.documentElement.dataset.backdrop = active ? "album" : "plain";
		return () => {
			document.documentElement.dataset.backdrop = "plain";
		};
	}, [active]);

	if (!active) return null;
	return (
		<div aria-hidden data-testid="album-backdrop" className="pointer-events-none fixed inset-0 -z-10" style={{ opacity: seeThrough ? Math.max(0.1, 1 - s.transparencyLevel / 100) : 1 }}>
			<AlbumWaves colors={colors} motion={motion} gloss={scheme === "light" ? 0.1 : 0.16} />
		</div>
	);
}
