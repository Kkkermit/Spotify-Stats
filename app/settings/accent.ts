/**
 * Accent colours: the presets, and turning any colour (a preset or one the user picks) into every
 * accent-coloured token the app uses: buttons and their text, accent text, glows, charts and
 * heatmaps. Lightness is adjusted (in OKLCH, so the hue stays put) until each token meets its
 * WCAG contrast target on the theme's own surfaces, so any colour stays readable on any theme.
 */

export type AccentPreset = "lime" | "emerald" | "blue" | "purple" | "pink" | "red" | "orange" | "yellow" | "white";
export type AccentId = AccentPreset | "custom";

export const ACCENT_PRESETS: { id: AccentPreset; label: string; color: string }[] = [
	{ id: "lime", label: "Green", color: "#7ed957" },
	{ id: "emerald", label: "Teal", color: "#34d399" },
	{ id: "blue", label: "Blue", color: "#4dabf7" },
	{ id: "purple", label: "Purple", color: "#a78bfa" },
	{ id: "pink", label: "Pink", color: "#f472b6" },
	{ id: "red", label: "Red", color: "#ff6b6b" },
	{ id: "orange", label: "Orange", color: "#ff9f43" },
	{ id: "yellow", label: "Yellow", color: "#fcd34d" },
	{ id: "white", label: "Mono", color: "#f5f5f5" },
];

export const ACCENT_IDS: readonly AccentId[] = [...ACCENT_PRESETS.map((p) => p.id), "custom"];
export const DEFAULT_ACCENT_COLOR = "#7ed957";

/** "#abc" or "#aabbcc" (any case) → "#aabbcc", or null. */
export function normalizeHex(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
	if (!m) return null;
	const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
	return `#${h.toLowerCase()}`;
}

export function accentColor(accent: AccentId, custom: string): string {
	if (accent === "custom") return normalizeHex(custom) ?? DEFAULT_ACCENT_COLOR;
	return ACCENT_PRESETS.find((p) => p.id === accent)?.color ?? DEFAULT_ACCENT_COLOR;
}

/** sRGB channels, 0..1. */
export type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
	const h = (normalizeHex(hex) ?? DEFAULT_ACCENT_COLOR).slice(1);
	return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Rgb;
}

export function rgbToHex(rgb: Rgb): string {
	return `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** Hue 0..360, saturation and lightness 0..1. */
export function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	if (max === min) return [0, 0, l];
	const d = max - min;
	const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
	const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return [h * 60, s, l];
}

export function hslToRgb([h, s, l]: [number, number, number]): Rgb {
	const k = (n: number) => (n + h / 30) % 12;
	const a = s * Math.min(l, 1 - l);
	const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
	return [f(0), f(8), f(4)];
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** WCAG relative luminance. */
function luminance(rgb: Rgb): number {
	const [r, g, b] = rgb.map(toLinear);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1..21. */
export function contrast(a: Rgb, b: Rgb): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

type Lab = [number, number, number];

function rgbToOklab(rgb: Rgb): Lab {
	const [r, g, b] = rgb.map(toLinear);
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function oklabToLinear([L, a, b]: Lab): Rgb {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

const inGamut = (lin: Rgb) => lin.every((c) => c >= -1e-4 && c <= 1 + 1e-4);

/** The colour at OKLCH lightness L (0..1), same hue; chroma is reduced if needed to stay in sRGB. */
function withLightness(rgb: Rgb, L: number): Rgb {
	const [, a, b] = rgbToOklab(rgb);
	const target = Math.min(1, Math.max(0, L));
	let lo = 0;
	let hi = 1;
	let lin = oklabToLinear([target, a, b]);
	if (!inGamut(lin)) {
		for (let i = 0; i < 20; i++) {
			const k = (lo + hi) / 2;
			if (inGamut(oklabToLinear([target, a * k, b * k]))) lo = k;
			else hi = k;
		}
		lin = oklabToLinear([target, a * lo, b * lo]);
	}
	return lin.map((c) => toGamma(Math.min(1, Math.max(0, c)))) as Rgb;
}

function lightness(rgb: Rgb): number {
	return rgbToOklab(rgb)[0];
}

/** Mix in OKLab: t = 0 gives a, t = 1 gives b. */
function mix(a: Rgb, b: Rgb, t: number): Rgb {
	const A = rgbToOklab(a);
	const B = rgbToOklab(b);
	const lin = oklabToLinear([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
	return lin.map((c) => toGamma(Math.min(1, Math.max(0, c)))) as Rgb;
}

/**
 * The colour, made lighter (or darker) only as much as needed for `min` contrast against every
 * background. Returns it unchanged when it already passes.
 */
function ensureContrast(rgb: Rgb, backgrounds: Rgb[], min: number, direction: "lighter" | "darker"): Rgb {
	// Judged on the colour as it will be written (#rrggbb), so rounding can't tip it under.
	const passes = (c: Rgb) => backgrounds.every((bg) => contrast(snap(c), bg) >= min);
	if (passes(rgb)) return rgb;
	const start = lightness(rgb);
	let lo = direction === "lighter" ? start : 0;
	let hi = direction === "lighter" ? 1 : start;
	// Binary search the smallest change of lightness that passes.
	for (let i = 0; i < 24; i++) {
		const mid = (lo + hi) / 2;
		const ok = passes(withLightness(rgb, mid));
		if (direction === "lighter") {
			if (ok) hi = mid;
			else lo = mid;
		} else if (ok) lo = mid;
		else hi = mid;
	}
	return snap(withLightness(rgb, direction === "lighter" ? hi : lo));
}

/** Round to the nearest #rrggbb colour. */
const snap = (c: Rgb): Rgb => c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255) / 255) as Rgb;

export type ResolvedTheme = "midnight" | "oled" | "forest" | "light" | "contrast";

/** Each theme's canvas and surfaces (keep in step with the themes in index.css). */
const SURFACES: Record<ResolvedTheme, { bg: string; surfaces: [string, string, string] }> = {
	midnight: { bg: "#070707", surfaces: ["#121212", "#1c1c1c", "#262626"] },
	oled: { bg: "#000000", surfaces: ["#0b0b0b", "#151515", "#1f1f1f"] },
	forest: { bg: "#08120b", surfaces: ["#0f1c13", "#162619", "#1e3222"] },
	light: { bg: "#f3f5f1", surfaces: ["#ffffff", "#f3f5f1", "#e7ebe4"] },
	contrast: { bg: "#000000", surfaces: ["#000000", "#0d0d0d", "#1a1a1a"] },
};

const BLACK: Rgb = hexToRgb("#0a0a0a");
const WHITE: Rgb = [1, 1, 1];

const rgba = (rgb: Rgb, alpha: number) => `rgb(${rgb.map((c) => Math.round(c * 255)).join(" ")} / ${alpha})`;

/** How strong the soft accent tint is (`--accent-soft`). */
const SOFT_ALPHA = { light: 0.1, dark: 0.14 } as const;

/** `fg` at `alpha` over `bg`, as the browser composites it (in sRGB, then rounded to #rrggbb). */
const over = (bg: Rgb, fg: Rgb, alpha: number): Rgb => hexToRgb(rgbToHex(bg.map((c, i) => c * (1 - alpha) + fg[i] * alpha) as Rgb));

/** Black or white, whichever reads better on the colour. */
function inkFor(fill: Rgb): Rgb {
	return contrast(BLACK, fill) >= contrast(WHITE, fill) ? BLACK : WHITE;
}

/** The accent-coloured CSS custom properties for a colour on a theme. */
export function accentTokens(hex: string, theme: ResolvedTheme): Record<string, string> {
	const base = hexToRgb(hex);
	const { bg: bgHex, surfaces: surfaceHex } = SURFACES[theme];
	const bg = hexToRgb(bgHex);
	const surfaces = surfaceHex.map(hexToRgb);
	const all = [bg, ...surfaces];
	const light = theme === "light";
	const mono = Math.max(...base) - Math.min(...base) < 0.04 && lightness(base) > 0.9;

	let accent: Rgb;
	let text: Rgb;
	if (theme === "contrast") {
		accent = ensureContrast(base, all, 14, "lighter");
		text = accent;
	} else if (light) {
		// On light surfaces a near-white accent (Mono) flips to near-black, like ink on paper.
		accent = mono ? hexToRgb("#0b0b0b") : ensureContrast(base, [surfaces[0]], 1.6, "darker");
		text = ensureContrast(accent, all, 4.5, "darker");
	} else {
		accent = ensureContrast(base, [bg, surfaces[0]], 3, "lighter");
		text = ensureContrast(accent, all, 4.5, "lighter");
	}

	// Accent text also sits on the soft accent tint (badges, selected rows), which is darker on Light
	// and lighter on dark themes than the bare surface: hold it to 4.5:1 there too. On Light the tint
	// is made from the text itself, so settle it twice.
	for (let pass = 0; pass < 2; pass++) {
		const tinted = surfaces.map((s) => over(s, light ? text : accent, light ? SOFT_ALPHA.light : SOFT_ALPHA.dark));
		text = ensureContrast(text, [...all, ...tinted], 4.5, light ? "darker" : "lighter");
	}

	// Text on the accent: black or white, at least 4.5:1 (lighten/darken the fill if neither is).
	let ink = inkFor(accent);
	if (contrast(ink, accent) < 4.5) {
		accent = ensureContrast(accent, [ink], 4.5, ink === BLACK ? "lighter" : "darker");
		ink = inkFor(accent);
	}
	const hover = withLightness(accent, lightness(accent) + (ink === BLACK ? 0.06 : -0.06));

	// Charts: a step quieter than the accent, still 3:1 against the card they sit on.
	const chart = light ? ensureContrast(withLightness(accent, Math.min(lightness(accent), 0.62)), [surfaces[0]], 3, "darker") : theme === "contrast" ? accent : ensureContrast(withLightness(accent, lightness(accent) * 0.86), [surfaces[0]], 3, "lighter");

	// Heatmap: five steps of the accent's own hue, from dim to the accent itself (on Light, from pale
	// to deep), keeping their colour rather than greying out. Empty cells are drawn hollow.
	const L = lightness(accent);
	// On Light, the pale steps tint white with a mid tone of the hue (white mixed with a dark accent
	// is grey, darker than the steps after it), and the deep steps always step down: capped at the
	// accent's own lightness they used to repeat a colour for a red, a blue or a near-black accent.
	const tone = L >= 0.74 ? accent : withLightness(accent, 0.74);
	const deepest = Math.min(0.48, L);
	const heat = light
		? mono
			? [0.25, 0.45, 0.65, 0.85, 1].map((t) => mix(WHITE, accent, t))
			: [mix(WHITE, tone, 0.4), mix(WHITE, tone, 0.75), ...[0.74, L >= 0.62 ? 0.62 : (0.74 + deepest) / 2, deepest].map((l) => withLightness(accent, l))]
		: [0.46, 0.59, 0.72, 0.85, 1].map((k) => withLightness(accent, L * k));

	return {
		"--accent": rgbToHex(accent),
		"--accent-hover": rgbToHex(hover),
		"--accent-ink": rgbToHex(ink),
		"--accent-text": rgbToHex(text),
		"--accent-glow": rgba(accent, light ? 0.3 : 0.35),
		"--accent-soft": light ? rgba(text, SOFT_ALPHA.light) : rgba(accent, SOFT_ALPHA.dark),
		"--chart-1": rgbToHex(chart),
		"--chart-ink": rgbToHex(inkFor(chart)),
		...Object.fromEntries(heat.map((c, i) => [`--heat-${i + 1}`, rgbToHex(c)])),
	};
}
