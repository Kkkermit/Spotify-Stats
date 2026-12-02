import { describe, expect, it } from "vitest";
import { ACCENT_PRESETS, accentColor, accentTokens, contrast, hexToRgb, hslToRgb, normalizeHex, rgbToHex, rgbToHsl, type ResolvedTheme } from "./accent";
import { sanitizeSettings } from "./store";

const THEMES: Record<ResolvedTheme, string[]> = {
	midnight: ["#070707", "#121212", "#1c1c1c", "#262626"],
	oled: ["#000000", "#0b0b0b", "#151515", "#1f1f1f"],
	forest: ["#08120b", "#0f1c13", "#162619", "#1e3222"],
	light: ["#f3f5f1", "#ffffff", "#f3f5f1", "#e7ebe4"],
	contrast: ["#000000", "#000000", "#0d0d0d", "#1a1a1a"],
};
const ratio = (a: string, b: string) => contrast(hexToRgb(a), hexToRgb(b));

/** A surface with an `rgb(r g b / a)` tint painted over it, as #rrggbb. */
function tint(surface: string, rgba: string): string {
	const [r, g, b, a] = (rgba.match(/[\d.]+/g) ?? []).map(Number);
	const s = hexToRgb(surface);
	return rgbToHex([r, g, b].map((c, i) => s[i] * (1 - a) + (c / 255) * a) as [number, number, number]);
}

// Presets, plus colours that are hard to make readable: black, white, pure blue, pure yellow, mid grey.
const COLOURS = [...ACCENT_PRESETS.map((p) => p.color), "#000000", "#ffffff", "#0000ff", "#ffff00", "#808080", "#1a0033"];

describe("accent colours", () => {
	it("reads hex in the forms people type", () => {
		expect(normalizeHex("#ABC")).toBe("#aabbcc");
		expect(normalizeHex("  12ab3F ")).toBe("#12ab3f");
		for (const bad of ["", "#12345", "red", "#ggg000", 42, null]) expect(normalizeHex(bad)).toBeNull();
		expect(accentColor("custom", "nonsense")).toBe("#7ed957");
		expect(accentColor("blue", "#000000")).toBe("#4dabf7");
	});

	it("round-trips RGB and HSL", () => {
		for (const hex of ["#7ed957", "#4dabf7", "#f472b6", "#808080"]) expect(rgbToHex(hslToRgb(rgbToHsl(hexToRgb(hex))))).toBe(hex);
	});

	it.each(Object.keys(THEMES) as ResolvedTheme[])("keeps every colour readable on %s", (theme) => {
		const [bg, ...surfaces] = THEMES[theme];
		for (const colour of COLOURS) {
			const t = accentTokens(colour, theme);
			const at = `${colour} on ${theme}`;
			// Accent text: 4.5:1 on the canvas and every surface, bare or with the soft accent tint.
			for (const s of [bg, ...surfaces]) expect(ratio(t["--accent-text"], s), at).toBeGreaterThanOrEqual(4.5);
			for (const s of surfaces) expect(ratio(t["--accent-text"], tint(s, t["--accent-soft"])), `${at}, tinted`).toBeGreaterThanOrEqual(4.5);
			// Text on accent buttons, and on chart bars: 4.5:1.
			expect(ratio(t["--accent-ink"], t["--accent"]), at).toBeGreaterThanOrEqual(4.5);
			expect(ratio(t["--chart-ink"], t["--chart-1"]), at).toBeGreaterThanOrEqual(4.5);
			// Chart bars: 3:1 against the card they sit on (non-text contrast).
			expect(ratio(t["--chart-1"], surfaces[0]), at).toBeGreaterThanOrEqual(3);
			// Every token is a colour CSS understands.
			for (const v of Object.values(t)) expect(v).toMatch(/^(#[0-9a-f]{6}|rgb\(\d+ \d+ \d+ \/ [\d.]+\))$/);
		}
	});

	it("leaves the default green as it was designed on Midnight", () => {
		const t = accentTokens("#7ed957", "midnight");
		expect(t["--accent"]).toBe("#7ed957");
		expect(t["--accent-text"]).toBe("#7ed957");
		expect(t["--accent-ink"]).toBe("#0a0a0a");
	});

	it("turns Mono into black ink on the Light theme", () => {
		expect(accentTokens("#f5f5f5", "light")["--accent"]).toBe("#0b0b0b");
		expect(accentTokens("#f5f5f5", "light")["--accent-ink"]).toBe("#ffffff");
	});

	it("heatmap steps go from faint to the accent, each a different colour", () => {
		for (const theme of ["midnight", "light"] as const) {
			const t = accentTokens("#4dabf7", theme);
			const steps = [1, 2, 3, 4, 5].map((i) => t[`--heat-${i}`]);
			expect(new Set(steps).size).toBe(5);
		}
	});

	it("keeps every heatmap step apart from the next, even for a dark, red or blue accent on Light", () => {
		// The deep steps used to stop at the accent's own lightness, so two in a row came out the same.
		for (const theme of ["midnight", "oled", "forest", "light", "contrast"] as const) {
			for (const hex of ["#4dabf7", "#1a1a1a", "#000000", "#e00000", "#0050ff", "#ffff66", "#ff00ff"]) {
				const t = accentTokens(hex, theme);
				const steps = [1, 2, 3, 4, 5].map((i) => hexToRgb(t[`--heat-${i}`]));
				for (let i = 1; i < steps.length; i++)
					expect(contrast(steps[i], steps[i - 1]), `${theme} ${hex} heat ${i} → ${i + 1}`).toBeGreaterThan(1.15);
			}
		}
	});

	it("settings keep a valid accent and colour, and fold Mint into Teal", () => {
		expect(sanitizeSettings({ accent: "mint" }).accent).toBe("emerald");
		expect(sanitizeSettings({ accent: "custom", accentColor: "#F0A" })).toMatchObject({ accent: "custom", accentColor: "#ff00aa" });
		expect(sanitizeSettings({ accent: "plaid", accentColor: "url(javascript:alert(1))" })).toMatchObject({ accent: "lime", accentColor: "#7ed957" });
	});
});
