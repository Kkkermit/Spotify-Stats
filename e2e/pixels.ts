/**
 * Measuring what the page paints, for the background specs. In the desktop app the window's
 * material (or the desktop itself) shows through wherever the page paints less than fully opaque;
 * in a test, a screenshot taken with nothing behind the page shows exactly that as its alpha.
 *
 * - `colourAt`: the average colour of a small patch of the screen.
 * - `paintedAlpha`: how opaque the page paints itself, over a grid of the whole window.
 * - `contrastBehind`: the contrast of some text against the real pixels behind it.
 * - `recordBackground`: every frame in which the window's background changes, from the first one.
 */
import { expect, type Locator, type Page } from "@playwright/test";

/** A screenshot's pixels, as the measuring functions below see them (in a blank page). */
interface Pixels {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

/** Decode a screenshot in a blank page, then run `measure` there with its pixels on `window.__px`. */
async function measurePixels<T>(
	page: Page,
	png: Buffer,
	measure: (arg: string | null) => T,
	arg: string | null,
): Promise<T> {
	const blank = await page.context().newPage();
	try {
		await blank.evaluate(async (b64) => {
			const img = new Image();
			img.src = `data:image/png;base64,${b64}`;
			await img.decode();
			const canvas = document.createElement("canvas");
			canvas.width = img.width;
			canvas.height = img.height;
			const ctx = canvas.getContext("2d")!;
			ctx.drawImage(img, 0, 0);
			(window as unknown as { __px: Pixels }).__px = {
				data: ctx.getImageData(0, 0, img.width, img.height).data,
				width: img.width,
				height: img.height,
			};
		}, png.toString("base64"));
		return await blank.evaluate(measure, arg);
	} finally {
		await blank.close();
	}
}

/** The average colour of a small square of the screen. */
export async function colourAt(page: Page, x: number, y: number): Promise<[number, number, number]> {
	const png = await page.screenshot({ clip: { x, y, width: 8, height: 8 } });
	return measurePixels(
		page,
		png,
		() => {
			const { data } = (window as unknown as { __px: Pixels }).__px;
			const sum = [0, 0, 0];
			for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
			return sum.map((v) => Math.round(v / (data.length / 4))) as [number, number, number];
		},
		null,
	);
}

export interface PaintedAlpha {
	/** The lowest alpha on the grid: the barest glass, where only the background is painted. */
	min: number;
	/** The highest alpha (panels, text). */
	max: number;
	/** The average colour where the alpha is lowest. */
	colour: [number, number, number];
}

/**
 * How opaque the page paints itself, from a screenshot with nothing behind the page, sampled
 * every 16 px across the whole window and at its corners. 255 everywhere: a solid window.
 */
export async function paintedAlpha(page: Page): Promise<PaintedAlpha> {
	const png = await page.screenshot({ omitBackground: true, animations: "disabled" });
	return measurePixels(
		page,
		png,
		() => {
			const { data, width, height } = (window as unknown as { __px: Pixels }).__px;
			const points: number[] = [];
			for (let y = 1; y < height; y += 16) for (let x = 1; x < width; x += 16) points.push((y * width + x) * 4);
			for (const [x, y] of [
				[width - 2, 1],
				[1, height - 2],
				[width - 2, height - 2],
			])
				points.push((y * width + x) * 4);
			const alphas = points.map((i) => data[i + 3]);
			const min = Math.min(...alphas);
			const bare = points.filter((i) => data[i + 3] === min);
			const colour = [0, 1, 2].map((c) => Math.round(bare.reduce((t, i) => t + data[i + c], 0) / bare.length)) as [
				number,
				number,
				number,
			];
			return { min, max: Math.max(...alphas), colour };
		},
		null,
	);
}

/**
 * The contrast of `text` against the real pixels behind it (the text hidden for the screenshot):
 * the 10th percentile over its box, so the brightest crests of the waves count, not the average.
 */
export async function contrastBehind(page: Page, text: Locator): Promise<number> {
	await expect(text).toBeVisible();
	const { colour, box } = await text.evaluate((el) => {
		const r = el.getBoundingClientRect();
		return { colour: getComputedStyle(el).color, box: { x: r.left, y: r.top, width: r.width, height: r.height } };
	});
	const hide = await page.addStyleTag({
		content:
			"* { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; }",
	});
	const png = await page.screenshot({ clip: box });
	await hide.evaluate((el) => (el as HTMLStyleElement).remove());
	return measurePixels(
		page,
		png,
		(css) => {
			const { data } = (window as unknown as { __px: Pixels }).__px;
			// The text colour as the browser resolves it, whatever syntax it was given in.
			const probe = document.createElement("span");
			probe.style.color = css ?? "";
			document.body.append(probe);
			const resolved = getComputedStyle(probe).color;
			const m = /(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)(?:\s*[,/]\s*([\d.]+))?/.exec(resolved)!;
			const srgb = resolved.startsWith("color(");
			const fg = [1, 2, 3].map((i) => Number(m[i]) * (srgb ? 255 : 1));
			const alpha = m[4] === undefined ? 1 : Number(m[4]);
			const lin = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
			const lum = (c: number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
			const ratios: number[] = [];
			for (let i = 0; i < data.length; i += 16) {
				const bg = [data[i], data[i + 1], data[i + 2]];
				const text = fg.map((v, k) => v * alpha + bg[k] * (1 - alpha));
				const [hi, lo] = [lum(text), lum(bg)].sort((a, b) => b - a);
				ratios.push((hi + 0.05) / (lo + 0.05));
			}
			ratios.sort((a, b) => a - b);
			return ratios[Math.floor(ratios.length / 10)];
		},
		colour,
	);
}

export interface BackgroundFrame {
	/** What decides the window's background: whether it's see-through, the backdrop, each layer's alpha. */
	sig: string;
	/** How much of what's behind the window the page covers (0: clear, 1: solid). */
	coverage: number;
}

/**
 * Record, from the very first frame, every frame in which the window's background changes. The
 * coverage adds up the full-window layers: the body's background (pages outside the app shell),
 * the shell's canvas, the album backdrop and the full-screen player's own waves. Call before
 * page.goto(); read with `backgroundFrames`, start over with `clearBackgroundFrames`.
 */
export async function recordBackground(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const frames: { sig: string; coverage: number }[] = [];
		(window as unknown as { __backgroundFrames: typeof frames }).__backgroundFrames = frames;
		const alpha = (colour: string) => {
			if (!colour || colour === "transparent") return 0;
			const m = /\/\s*([\d.]+)(%?)\s*\)$/.exec(colour) ?? /rgba\([^)]*,\s*([\d.]+)\)$/.exec(colour);
			return m ? Number(m[1]) / (m[2] === "%" ? 100 : 1) : 1;
		};
		let last = "";
		const sample = () => {
			requestAnimationFrame(sample);
			if (!document.body) return;
			const html = document.documentElement;
			const canvas = document.querySelector('[data-testid="app-canvas"]');
			const backdrop = document.querySelector('[data-testid="album-backdrop"]');
			const layers = [
				alpha(getComputedStyle(document.body).backgroundColor),
				canvas ? alpha(getComputedStyle(canvas).backgroundColor) : 0,
				backdrop ? Number(getComputedStyle(backdrop).opacity) : 0,
				document.querySelector(".immersive [data-renderer]") ? 1 : 0,
			];
			const coverage = Number((1 - layers.reduce((t, a) => t * (1 - a), 1)).toFixed(3));
			const sig = `transparent=${html.dataset.transparent} backdrop=${html.dataset.backdrop ?? ""} layers=${layers.map((a) => a.toFixed(2)).join(",")}`;
			if (sig !== last) frames.push({ sig, coverage });
			last = sig;
		};
		requestAnimationFrame(sample);
	});
}

export const backgroundFrames = (page: Page): Promise<BackgroundFrame[]> =>
	page.evaluate(() => (window as unknown as { __backgroundFrames: BackgroundFrame[] }).__backgroundFrames.slice());

export const clearBackgroundFrames = (page: Page): Promise<void> =>
	page.evaluate(() => {
		(window as unknown as { __backgroundFrames: BackgroundFrame[] }).__backgroundFrames.length = 0;
	});
