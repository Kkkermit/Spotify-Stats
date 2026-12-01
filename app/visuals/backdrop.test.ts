import { describe, expect, it } from "vitest";
import { transparencyVars } from "../settings/apply";
import { backdropLayers, SEE_THROUGH_TINT } from "./backdrop";

/** How much of what's behind the window shows through the backdrop. */
const behind = (l: ReturnType<typeof backdropLayers>) => 1 - l.opacity;

describe("backdropLayers", () => {
	it("fills the window with the waves when opaque", () => {
		expect(backdropLayers({ seeThrough: false, level: 35, tinted: true })).toEqual({
			opacity: 1,
			neutral: false,
			waves: 1,
		});
		expect(backdropLayers({ seeThrough: false, level: 35, tinted: false }).waves).toBe(1);
	});

	it("has no tint in see-through mode without colours from the artwork: just the neutral canvas", () => {
		const layers = backdropLayers({ seeThrough: true, level: 35, tinted: false });
		expect(layers.waves).toBe(0);
		expect(layers.neutral).toBe(true);
	});

	it("tints the see-through glass softly, over the neutral canvas, when the artwork gives colours", () => {
		const layers = backdropLayers({ seeThrough: true, level: 35, tinted: true });
		expect(layers.neutral).toBe(true);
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
