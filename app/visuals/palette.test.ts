import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_PALETTE, paletteFromPixels, toHex, toneForBackground, useArtworkPalette, useArtworkPaletteState, usePalette, type RGB } from "./palette";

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

/**
 * Artwork reading with a fake image decoder and canvas (jsdom has neither): each test URL decodes
 * to a flat colour, "broken" URLs fail to load, and `hold(url)` keeps one loading until released.
 */
describe("reading artwork colours", () => {
	const RED: RGB = [200, 30, 40];
	const BLUE: RGB = [20, 40, 200];
	const held = new Map<string, () => void>();
	const hold = (url: string) => new Promise<void>((resolve) => held.set(url, resolve));
	const gates = new Map<string, Promise<void>>();
	/** URLs whose next load fails, like a dropped connection. */
	const flaky = new Set<string>();
	let n = 0;
	// The palette cache is per URL for the whole module, so every test uses URLs of its own.
	const url = (name: string) => `https://i.scdn.co/image/test-${++n}-${name}`;

	beforeEach(() => {
		Object.defineProperty(HTMLImageElement.prototype, "decode", {
			configurable: true,
			value(this: HTMLImageElement) {
				if (this.src.includes("broken") || flaky.delete(this.src)) return Promise.reject(new Error("could not load"));
				return gates.get(this.src) ?? Promise.resolve();
			},
		});
		let drawn = "";
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
			drawImage: (img: HTMLImageElement) => {
				drawn = img.src;
			},
			getImageData: () => ({ data: pixels([[drawn.includes("blue") ? BLUE : RED, 1024]]) }),
		})) as unknown as HTMLCanvasElement["getContext"]);
	});
	afterEach(() => {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		delete (HTMLImageElement.prototype as any).decode;
		gates.clear();
		held.clear();
	});
	const slow = (u: string) => {
		gates.set(u, hold(u));
		return u;
	};
	const release = async (u: string) => {
		await act(async () => held.get(u)?.());
	};

	it("has no colours without artwork; the stand-in greens only where they are wanted", () => {
		expect(renderHook(() => useArtworkPalette(null)).result.current).toBeNull();
		expect(renderHook(() => usePalette(undefined)).result.current).toEqual(FALLBACK_PALETTE);
	});

	it("reads the cover's colours", async () => {
		const { result } = renderHook(() => useArtworkPalette(url("red")));
		await waitFor(() => expect(result.current?.[0]).toEqual(RED));
	});

	it("gives no colours for a cover that can't be read, rather than the stand-in greens", async () => {
		const broken = url("broken");
		const { result } = renderHook(() => useArtworkPalette(broken));
		const fallback = renderHook(() => usePalette(broken));
		await act(async () => undefined);
		expect(result.current).toBeNull();
		expect(fallback.result.current).toEqual(FALLBACK_PALETTE);
	});

	it("shows nothing, not green, while the very first cover is read", async () => {
		const first = slow(url("red"));
		const { result } = renderHook(() => useArtworkPalette(first));
		await act(async () => undefined);
		expect(result.current).toBeNull();
		await release(first);
		await waitFor(() => expect(result.current?.[0]).toEqual(RED));
	});

	it("keeps the previous cover's colours while the next one is read", async () => {
		const red = url("red");
		const blue = slow(url("blue"));
		const { result, rerender } = renderHook(({ art }) => useArtworkPalette(art), { initialProps: { art: red } });
		await waitFor(() => expect(result.current?.[0]).toEqual(RED));
		rerender({ art: blue });
		await act(async () => undefined);
		expect(result.current?.[0]).toEqual(RED);
		await release(blue);
		await waitFor(() => expect(result.current?.[0]).toEqual(BLUE));
	});

	it("after a stretch with nothing playing, starts the next cover from no colours", async () => {
		const red = url("red");
		const blue = slow(url("blue"));
		const { result, rerender } = renderHook(({ art }: { art: string | null }) => useArtworkPalette(art), { initialProps: { art: red as string | null } });
		await waitFor(() => expect(result.current?.[0]).toEqual(RED));
		rerender({ art: null });
		expect(result.current).toBeNull();
		rerender({ art: blue });
		await act(async () => undefined);
		expect(result.current).toBeNull();
		await release(blue);
		await waitFor(() => expect(result.current?.[0]).toEqual(BLUE));
	});

	it("drops the colours when the next cover can't be read", async () => {
		const red = url("red");
		const broken = url("broken");
		const { result, rerender } = renderHook(({ art }) => useArtworkPalette(art), { initialProps: { art: red } });
		await waitFor(() => expect(result.current?.[0]).toEqual(RED));
		rerender({ art: broken });
		await waitFor(() => expect(result.current).toBeNull());
	});

	it("knows a cover read before on its first render, so a view opened later never starts from the greens", async () => {
		const red = url("red");
		const first = renderHook(() => useArtworkPalette(red));
		await waitFor(() => expect(first.result.current?.[0]).toEqual(RED));
		first.unmount();
		// The full-screen player opening later: its very first render has the colours.
		const renders: ReturnType<typeof useArtworkPaletteState>[] = [];
		renderHook(() => {
			const state = useArtworkPaletteState(red);
			renders.push(state);
			return state;
		});
		expect(renders[0].waiting).toBe(false);
		expect(renders[0].colors?.[0]).toEqual(RED);
	});

	it("says it's waiting only while a first cover is read with no colours to show", async () => {
		const red = url("red");
		const blue = slow(url("blue"));
		const { result, rerender } = renderHook(({ art }: { art: string | null }) => useArtworkPaletteState(art), { initialProps: { art: null as string | null } });
		expect(result.current).toEqual({ colors: null, waiting: false });
		rerender({ art: red });
		expect(result.current.waiting).toBe(true);
		await waitFor(() => expect(result.current.waiting).toBe(false));
		expect(result.current.colors?.[0]).toEqual(RED);
		// Moving on to a cover still being read: the previous colours meanwhile, so not waiting.
		rerender({ art: blue });
		expect(result.current.waiting).toBe(false);
		expect(result.current.colors?.[0]).toEqual(RED);
		await release(blue);
		await waitFor(() => expect(result.current.colors?.[0]).toEqual(BLUE));
		// A cover that can't be read is known to have none: not waiting either.
		const broken = url("broken");
		rerender({ art: broken });
		await waitFor(() => expect(result.current).toEqual({ colors: null, waiting: false }));
	});

	it("tries a cover again after it failed to load (a dropped connection), when a view next asks", async () => {
		const red = url("red");
		flaky.add(red);
		const first = renderHook(() => useArtworkPalette(red));
		await act(async () => undefined);
		expect(first.result.current).toBeNull();
		first.unmount();
		const again = renderHook(() => useArtworkPalette(red));
		await waitFor(() => expect(again.result.current?.[0]).toEqual(RED));
	});
});
