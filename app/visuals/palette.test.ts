import { describe, expect, it } from "vitest";
import { FALLBACK_PALETTE, paletteFromPixels, toHex, toneForBackground, type RGB } from "./palette";

function pixels(blocks: [RGB, number][]): Uint8ClampedArray {
	const out: number[] = [];
	for (const [c, n] of blocks) for (let i = 0; i < n; i++) out.push(c[0], c[1], c[2], 255);
	return new Uint8ClampedArray(out);
}

const lum = ([r, g, b]: RGB) => {
	const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
	return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a: RGB, b: RGB) => {
	const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
	return (x + 0.05) / (y + 0.05);
};

describe("paletteFromPixels", () => {
	it("picks the most prominent distinct colours, colourful ones first", () => {
		const palette = paletteFromPixels(
			pixels([
				[[200, 30, 40], 300], // red
				[[20, 40, 200], 200], // blue
				[[128, 128, 128], 400], // grey: common but colourless
				[[30, 200, 60], 100], // green
				[[202, 32, 42], 50], // another red, too close to count again
			]),
		);
		expect(palette).toHaveLength(4);
		expect(palette[0]).toEqual([200, 30, 40]);
		expect(palette.slice(1, 3)).toEqual(expect.arrayContaining([[20, 40, 200]]));
		expect(palette.some((c) => c[0] === 128 && c[1] === 128)).toBe(true);
	});

	it("fills in variations for a flat, single-colour cover", () => {
		const palette = paletteFromPixels(pixels([[[90, 20, 160], 1024]]));
		expect(palette).toHaveLength(4);
		expect(new Set(palette.map(toHex)).size).toBe(4);
	});

	it("falls back to the logo greens for an empty or transparent image", () => {
		expect(paletteFromPixels(new Uint8ClampedArray(0))).toEqual(FALLBACK_PALETTE);
		expect(paletteFromPixels(new Uint8ClampedArray([255, 0, 0, 0]))).toEqual(FALLBACK_PALETTE);
	});
});

describe("toneForBackground", () => {
	const loud: RGB[] = [
		[255, 255, 0],
		[0, 255, 255],
		[255, 255, 255],
		[0, 0, 0],
		[255, 0, 128],
	];

	it("keeps white text readable on dark-toned colours", () => {
		for (const c of toneForBackground(loud, "dark")) expect(contrast(c, [255, 255, 255])).toBeGreaterThanOrEqual(5.5);
	});

	it("keeps dark text readable on light-toned colours", () => {
		for (const c of toneForBackground(loud, "light")) expect(contrast(c, [11, 11, 11])).toBeGreaterThanOrEqual(10);
	});

	it("keeps the hue of the artwork", () => {
		const [red] = toneForBackground([[220, 20, 30]], "dark");
		expect(red[0]).toBeGreaterThan(red[1] * 2);
	});
});
