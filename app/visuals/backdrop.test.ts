import { describe, expect, it } from "vitest";
import { transparencyVars } from "../settings/apply";
import { backdropLayers, backdropShown, SEE_THROUGH_TINT } from "./backdrop";

describe("backdropShown", () => {
	const base = { contrast: false, seeThrough: false, ambient: true, albumBackground: "fullscreen", windowFullscreen: false, immersive: false } as const;

	it("see-through: the glass carries the album colours when they're on, under the full-screen player too", () => {
		expect(backdropShown({ ...base, seeThrough: true, ambient: true })).toBe(true);
		expect(backdropShown({ ...base, seeThrough: true, ambient: true, immersive: true, windowFullscreen: true })).toBe(true);
		expect(backdropShown({ ...base, seeThrough: true, ambient: false, albumBackground: "always" })).toBe(false);
	});

	it("not see-through (transparency off, or a full-screen desktop window): the album background setting decides", () => {
		// "In full screen": a full-screen window that can't be see-through gets the waves, not a bare canvas.
		expect(backdropShown({ ...base, ambient: false, windowFullscreen: true })).toBe(true);
		expect(backdropShown({ ...base, windowFullscreen: false })).toBe(false);
		expect(backdropShown({ ...base, ambient: false, albumBackground: "always" })).toBe(true);
		// "Off" means off, even with album colours on for see-through.
		expect(backdropShown({ ...base, ambient: true, albumBackground: "off", windowFullscreen: true })).toBe(false);
		// The opaque full-screen player has waves of its own.
		expect(backdropShown({ ...base, albumBackground: "always", windowFullscreen: true, immersive: true })).toBe(false);
	});

	it("never in High contrast", () => {
		expect(backdropShown({ ...base, contrast: true, albumBackground: "always" })).toBe(false);
		expect(backdropShown({ ...base, contrast: true, seeThrough: true })).toBe(false);
	});
});

/** How much of what's behind the window shows through the backdrop. */
const behind = (l: ReturnType<typeof backdropLayers>) => 1 - l.opacity;

describe("backdropLayers", () => {
	it("fills the window with the waves when opaque", () => {
		expect(backdropLayers({ seeThrough: false, level: 35, tinted: true })).toEqual({
			opacity: 1,
			waves: 1,
		});
		expect(backdropLayers({ seeThrough: false, level: 35, tinted: false }).waves).toBe(1);
	});

	it("has no tint in see-through mode without colours from the artwork: just the neutral canvas", () => {
		const layers = backdropLayers({ seeThrough: true, level: 35, tinted: false });
		expect(layers.waves).toBe(0);
	});

	it("tints the see-through glass softly, over the neutral canvas, when the artwork gives colours", () => {
		const layers = backdropLayers({ seeThrough: true, level: 35, tinted: true });
		expect(layers.waves).toBe(SEE_THROUGH_TINT);
		expect(layers.waves).toBeLessThanOrEqual(0.5);
	});

	it("shows exactly as much of what's behind the window as the transparency level, tinted or not", () => {
		for (const level of [0, 35, 50, 80, 90]) {
			const plain = 1 - transparencyVars(true, level).bg;
			expect(behind(backdropLayers({ seeThrough: true, level, tinted: true }))).toBeCloseTo(plain, 5);
			expect(behind(backdropLayers({ seeThrough: true, level, tinted: false }))).toBeCloseTo(plain, 5);
		}
		// Out-of-range levels are clamped like the slider's.
		expect(backdropLayers({ seeThrough: true, level: 200, tinted: true }).opacity).toBeCloseTo(0.1, 5);
	});
});
