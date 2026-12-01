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

/** The share of the see-through background the album colours take when they tint it. */
export const SEE_THROUGH_TINT = 0.4;

export interface BackdropLayers {
	/** Opacity of the whole backdrop: in see-through mode, how much of what's behind is covered. */
	opacity: number;
	/** Whether the theme's neutral canvas sits under the waves. */
	neutral: boolean;
	/** Opacity of the album-colour waves within the backdrop (0: neutral glass). */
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
	if (!seeThrough) return { opacity: 1, neutral: false, waves: 1 };
	// The same coverage the canvas has without album colours, so turning them on never makes the
	// window more or less see-through.
	return { opacity: transparencyVars(true, level).bg, neutral: true, waves: tinted ? SEE_THROUGH_TINT : 0 };
}
