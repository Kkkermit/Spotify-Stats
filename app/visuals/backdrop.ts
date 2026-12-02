/**
 * How the album-colour backdrop (AlbumBackdrop) is layered behind the app.
 *
 * Opaque, the waves fill the window. See-through, the window must show exactly as much of what's
 * behind it as the transparency level says, so the backdrop is the theme's own canvas at that
 * level, and the album colours are mixed into it as a tint rather than painted over it: toned
 * album colours are far lighter than the near-black canvas, so at full strength they read as a
 * coloured sheet, not glass. The tint is there only while the colours come from the playing song's
 * artwork; with nothing playing (or a cover that can't be read) the glass stays neutral.
 */
import { transparencyVars } from "../settings/apply";
import type { Settings } from "../settings/store";

/** The share of the see-through background the album colours take when they tint it. */
export const SEE_THROUGH_TINT = 0.4;

/**
 * Whether the backdrop is there at all. See-through, "Album colours when see-through" decides.
 * Otherwise "Album colour background" decides, whatever the transparency setting: a full-screen
 * desktop window is never see-through, and it should look as it does with transparency off, not
 * fall back to a bare theme canvas. Either way it stays under the full-screen player: see-through,
 * the window's glass is the player's background too; opaque, the player's own waves cover it, but
 * without it the player would fade in (and, the first time, load) over a bare canvas, the app
 * behind it being hidden at once. Never in High contrast.
 */
export function backdropShown({
	contrast,
	seeThrough,
	ambient,
	albumBackground,
	windowFullscreen,
}: {
	contrast: boolean;
	seeThrough: boolean;
	ambient: boolean;
	albumBackground: Settings["albumBackground"];
	windowFullscreen: boolean;
}): boolean {
	if (contrast) return false;
	if (seeThrough) return ambient;
	return albumBackground === "always" || (albumBackground === "fullscreen" && windowFullscreen);
}

export interface BackdropLayers {
	/** Opacity of the whole backdrop: in see-through mode, how much of what's behind is covered. */
	opacity: number;
	/** Opacity of the album-colour waves over the theme's neutral canvas (0: neutral glass). */
	waves: number;
}

export function backdropLayers({
	seeThrough,
	level,
	tinted,
}: {
	seeThrough: boolean;
	level: number;
	tinted: boolean;
}): BackdropLayers {
	if (!seeThrough) return { opacity: 1, waves: 1 };
	// The same coverage the canvas has without album colours, so turning them on never makes the
	// window more or less see-through.
	return { opacity: transparencyVars(true, level).bg, waves: tinted ? SEE_THROUGH_TINT : 0 };
}
