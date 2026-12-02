/**
 * Colours from the playing song's artwork, for the flowing album-colour background.
 *
 * The artwork is drawn into a tiny canvas, its pixels are binned, and the most prominent
 * distinct colours are picked (colourful ones favoured over greys). They are then toned so that
 * text stays readable on top: dark and rich behind light text, pale behind dark text.
 */
import { useEffect, useState } from "react";

export type RGB = [number, number, number];

/**
 * A green family from the logo, for the views where a colourful default is intended (the
 * full-screen player, the opaque waves) before any artwork loads or if it can't be read. The
 * see-through tint never uses it: there, no artwork colours means no tint (see useArtworkPalette).
 */
export const FALLBACK_PALETTE: RGB[] = [
	[43, 110, 20],
	[126, 217, 87],
	[15, 61, 31],
	[30, 90, 58],
];

const SAMPLE = 32;

function luminance([r, g, b]: RGB): number {
	const c = [r, g, b].map((v) => {
		const s = v / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function toHsl([r, g, b]: RGB): [number, number, number] {
	const [rr, gg, bb] = [r / 255, g / 255, b / 255];
	const max = Math.max(rr, gg, bb);
	const min = Math.min(rr, gg, bb);
	const l = (max + min) / 2;
	if (max === min) return [0, 0, l];
	const d = max - min;
	const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
	const h = max === rr ? (gg - bb) / d + (gg < bb ? 6 : 0) : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
	return [h / 6, s, l];
}

function fromHsl([h, s, l]: [number, number, number]): RGB {
	if (s === 0) return [Math.round(l * 255), Math.round(l * 255), Math.round(l * 255)];
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
	const p = 2 * l - q;
	const f = (t: number) => {
		const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
		if (x < 1 / 6) return p + (q - p) * 6 * x;
		if (x < 1 / 2) return q;
		if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
		return p;
	};
	return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
}

const distance = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The most prominent distinct colours in RGBA pixel data, colourful ones first; null if no pixel is opaque. */
function pickColours(data: Uint8ClampedArray, count: number): RGB[] | null {
	const weight = new Float64Array(4096);
	const sums = new Float64Array(4096 * 3);
	for (let i = 0; i + 3 < data.length; i += 4) {
		if (data[i + 3] < 128) continue;
		const r = data[i];
		const g = data[i + 1];
		const b = data[i + 2];
		const [, s, l] = toHsl([r, g, b]);
		// Favour colourful pixels; near-black and near-white say little about the artwork.
		let w = 1 + s * 3;
		if (l < 0.08 || l > 0.94) w *= 0.25;
		const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
		weight[bin] += w;
		sums[bin * 3] += r * w;
		sums[bin * 3 + 1] += g * w;
		sums[bin * 3 + 2] += b * w;
	}
	const bins = Array.from(weight.keys())
		.filter((b) => weight[b] > 0)
		.sort((a, b) => weight[b] - weight[a]);
	const picked: RGB[] = [];
	for (const bin of bins) {
		const w = weight[bin];
		const c: RGB = [Math.round(sums[bin * 3] / w), Math.round(sums[bin * 3 + 1] / w), Math.round(sums[bin * 3 + 2] / w)];
		if (picked.every((p) => distance(p, c) > 56)) picked.push(c);
		if (picked.length === count) break;
	}
	if (!picked.length) return null;
	// Too few distinct colours (e.g. a flat cover): add neighbours of the main one.
	for (let k = 1; picked.length < count; k++) {
		const [h, s, l] = toHsl(picked[0]);
		picked.push(fromHsl([(h + k * 0.07) % 1, Math.min(1, s * 0.9 + 0.05), Math.min(0.85, Math.max(0.15, l + (k % 2 ? -0.12 : 0.1)))]));
	}
	return picked;
}

/** The most prominent distinct colours in RGBA pixel data, colourful ones first (the logo greens if there are none). */
export function paletteFromPixels(data: Uint8ClampedArray, count = 4): RGB[] {
	return pickColours(data, count) ?? FALLBACK_PALETTE.slice(0, count);
}

/**
 * Tone colours for use behind text: dark enough for white text (luminance at most 0.11, so at
 * least 6:1 contrast) or light enough for near-black text (luminance at least 0.62).
 */
export function toneForBackground(colors: RGB[], scheme: "dark" | "light"): RGB[] {
	return colors.map((c) => {
		const [h, s0, l0] = toHsl(c);
		let s = Math.min(0.85, s0 * 1.1);
		let l = scheme === "dark" ? 0.16 + l0 * 0.3 : 0.8 + l0 * 0.12;
		if (scheme === "light") s = Math.min(s, 0.65);
		let out = fromHsl([h, s, l]);
		for (let i = 0; i < 40; i++) {
			const y = luminance(out);
			if (scheme === "dark" ? y <= 0.11 : y >= 0.62) break;
			l += scheme === "dark" ? -0.015 : 0.01;
			if (scheme === "light" && l > 0.97) s *= 0.9;
			out = fromHsl([h, s, Math.min(0.98, Math.max(0.04, l))]);
		}
		return out;
	});
}

export const toHex = (c: RGB) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

const MAX_CACHED = 64;
const cache = new Map<string, Promise<RGB[] | null>>();
/**
 * Palettes already read, by URL, so a view that opens later (the full-screen player, the backdrop
 * on entering full screen) has its colours on its very first render, rather than starting from the
 * stand-in greens and gliding to them.
 */
const known = new Map<string, RGB[]>();

function forget(url: string): void {
	cache.delete(url);
	known.delete(url);
}

/** Read an artwork's palette. Resolves to null if the image can't be loaded or read (or has no opaque pixels). */
function loadPalette(url: string): Promise<RGB[] | null> {
	let pending = cache.get(url);
	if (!pending) {
		const reading: Promise<RGB[] | null> = (async () => {
			try {
				const img = new Image();
				// Spotify's image CDN allows cross-origin reads, which a canvas needs.
				img.crossOrigin = "anonymous";
				img.decoding = "async";
				img.src = url;
				await img.decode();
				const canvas = document.createElement("canvas");
				canvas.width = SAMPLE;
				canvas.height = SAMPLE;
				const ctx = canvas.getContext("2d", { willReadFrequently: true });
				if (!ctx) return null;
				ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE);
				return pickColours(ctx.getImageData(0, 0, SAMPLE, SAMPLE).data, 4);
			} catch {
				// Not loaded, or a cross-origin image without permission to read it (a tainted canvas).
				return null;
			}
		})();
		pending = reading;
		cache.set(url, reading);
		void reading.then((colors) => {
			if (cache.get(url) !== reading) return;
			// A failure is often a dropped connection: the next view to ask tries again.
			if (colors) known.set(url, colors);
			else forget(url);
		});
		if (cache.size > MAX_CACHED) forget(cache.keys().next().value!);
	}
	return pending;
}

export interface ArtworkPalette {
	/** The colours to show, or null when there are none (see useArtworkPaletteState). */
	colors: RGB[] | null;
	/** A first cover's colours are still being read and there are none to show meanwhile. */
	waiting: boolean;
}

/**
 * The colours of `url`'s artwork, or null while there are none to show: no artwork, artwork that
 * can't be read, or a first cover whose colours are still being read (`waiting`). A cover read
 * before is known at once. Going straight from one cover to the next keeps the previous cover's
 * colours until the new ones are ready, so nothing flashes in between; after a stretch with no
 * artwork (nothing playing), the next cover starts from none rather than from a song that has long
 * finished.
 */
export function useArtworkPaletteState(url: string | null | undefined): ArtworkPalette {
	// The colours read last, and the cover they belong to (null colours: it couldn't be read).
	const [read, setRead] = useState<{ url: string; colors: RGB[] | null } | null>(null);
	if (!url && read) setRead(null);
	useEffect(() => {
		if (!url) return;
		let live = true;
		void loadPalette(url).then((colors) => {
			if (live) setRead({ url, colors });
		});
		return () => {
			live = false;
		};
	}, [url]);
	if (!url) return { colors: null, waiting: false };
	if (read?.url === url) return { colors: read.colors, waiting: false };
	const cached = known.get(url);
	if (cached) return { colors: cached, waiting: false };
	return { colors: read?.colors ?? null, waiting: !read?.colors };
}

/** The colours of `url`'s artwork, as useArtworkPaletteState reads them. */
export function useArtworkPalette(url: string | null | undefined): RGB[] | null {
	return useArtworkPaletteState(url).colors;
}

/** The palette of `url`'s artwork as useArtworkPalette reads it, with the logo greens whenever there is none. */
export function usePalette(url: string | null | undefined): RGB[] {
	return useArtworkPalette(url) ?? FALLBACK_PALETTE;
}
