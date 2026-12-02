import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockSpotify } from "./mock-spotify";
import { desktopOnlyUnlessAllSizes, seedDemo, trackErrors } from "./helpers";

/**
 * Where the backgrounds go: a see-through window is the same glass everywhere (pages outside the
 * app shell, the Lyrics page, the full-screen player), never the stand-in greens, and performance
 * mode drops blur, glow and decorative animation.
 */

desktopOnlyUnlessAllSizes();

const backdrop = (page: Page) => page.getByTestId("album-backdrop");

/** The alpha of a computed colour, whichever syntax the browser reports it in. */
async function bodyAlpha(page: Page): Promise<number> {
	const colour = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
	const m = /\/\s*([\d.]+)\s*\)$/.exec(colour) ?? /rgba\([^)]*,\s*([\d.]+)\)$/.exec(colour);
	return m ? Number(m[1]) : colour.startsWith("rgb(") || colour.startsWith("color(") ? 1 : 0;
}

/** What's behind the window: plain white, so how much of it shows can be measured. */
async function whiteBehindTheWindow(page: Page): Promise<void> {
	await page.addInitScript(() => {
		document.addEventListener("DOMContentLoaded", () => {
			const style = document.createElement("style");
			style.textContent = "html { background: #ffffff !important; }";
			document.head.appendChild(style);
		});
	});
}

/** The average colour of a small square of the screen. */
async function colourAt(page: Page, x: number, y: number): Promise<[number, number, number]> {
	const png = await page.screenshot({ clip: { x, y, width: 8, height: 8 } });
	const blank = await page.context().newPage();
	try {
		return await blank.evaluate(async (b64) => {
			const img = new Image();
			img.src = `data:image/png;base64,${b64}`;
			await img.decode();
			const canvas = document.createElement("canvas");
			canvas.width = img.width;
			canvas.height = img.height;
			const ctx = canvas.getContext("2d")!;
			ctx.drawImage(img, 0, 0);
			const d = ctx.getImageData(0, 0, img.width, img.height).data;
			const sum = [0, 0, 0];
			for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += d[i + c];
			return sum.map((v) => Math.round(v / (d.length / 4))) as [number, number, number];
		}, png.toString("base64"));
	} finally {
		await blank.close();
	}
}

/**
 * The contrast of `text` against the real pixels behind it (the text hidden for the screenshot):
 * the 10th percentile over its box, so the brightest crests of the waves count, not the average.
 */
async function contrastBehind(page: Page, text: Locator): Promise<number> {
	await expect(text).toBeVisible();
	const { colour, box } = await text.evaluate((el) => {
		const r = el.getBoundingClientRect();
		return { colour: getComputedStyle(el).color, box: { x: r.left, y: r.top, width: r.width, height: r.height } };
	});
	const hide = await page.addStyleTag({ content: "* { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; }" });
	const png = await page.screenshot({ clip: box });
	await hide.evaluate((el) => (el as HTMLStyleElement).remove());
	const blank = await page.context().newPage();
	try {
		return await blank.evaluate(
			async ([b64, css]) => {
				const probe = document.createElement("span");
				probe.style.color = css;
				document.body.append(probe);
				const m = /(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)(?:\s*[,/]\s*([\d.]+))?/.exec(getComputedStyle(probe).color)!;
				const srgb = getComputedStyle(probe).color.startsWith("color(");
				const fg = [1, 2, 3].map((i) => Number(m[i]) * (srgb ? 255 : 1));
				const alpha = m[4] === undefined ? 1 : Number(m[4]);
				const img = new Image();
				img.src = `data:image/png;base64,${b64}`;
				await img.decode();
				const canvas = document.createElement("canvas");
				canvas.width = img.width;
				canvas.height = img.height;
				const ctx = canvas.getContext("2d")!;
				ctx.drawImage(img, 0, 0);
				const d = ctx.getImageData(0, 0, img.width, img.height).data;
				const lin = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
				const lum = (c: number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
				const ratios: number[] = [];
				for (let i = 0; i < d.length; i += 16) {
					const bg = [d[i], d[i + 1], d[i + 2]];
					const text = fg.map((v, k) => v * alpha + bg[k] * (1 - alpha));
					const [hi, lo] = [lum(text), lum(bg)].sort((a, b) => b - a);
					ratios.push((hi + 0.05) / (lo + 0.05));
				}
				ratios.sort((a, b) => a - b);
				return ratios[Math.floor(ratios.length / 10)];
			},
			[png.toString("base64"), colour] as const,
		);
	} finally {
		await blank.close();
	}
}

test.describe("text over the album colours", () => {
	for (const theme of ["midnight", "light"] as const) {
		test(`${theme}: page text over the Always background keeps its contrast`, async ({ page }) => {
			await seedDemo(page, { theme, motion: "reduced", albumBackground: "always" });
			await page.goto("/");
			await expect(backdrop(page).locator("[data-renderer]")).toBeVisible();
			await page.waitForTimeout(600);
			// The date above the greeting (subtle text) and the greeting's name (muted).
			const date = page.locator("#main").getByText(/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, /);
			expect(await contrastBehind(page, date)).toBeGreaterThanOrEqual(4.5);
			await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
			const description = page.locator("#main").getByText("Changes apply instantly and are saved on this device.");
			expect(await contrastBehind(page, description)).toBeGreaterThanOrEqual(4.5);
		});

		test(`${theme}: the line under the Now Playing cover keeps its contrast over the cover's shadow`, async ({ page }) => {
			await seedDemo(page, { theme, motion: "reduced" });
			await page.goto("/now-playing");
			await expect(page.locator("#main h1")).toBeVisible();
			await page.waitForTimeout(400);
			const status = page.locator("#main section p.eyebrow").first();
			expect(await contrastBehind(page, status)).toBeGreaterThanOrEqual(4.5);
		});

		test(`${theme}: the full-screen player's text keeps its contrast over its waves`, async ({ page }) => {
			await seedDemo(page, { theme, motion: "reduced" });
			await page.goto("/");
			await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
			await page.locator("body").press("f");
			const dialog = page.getByRole("dialog", { name: "Full-screen player" });
			await expect(dialog.locator("[data-renderer]")).toBeVisible();
			await page.waitForTimeout(600);
			// The album and year (subtle text) and the artists (muted).
			expect(await contrastBehind(page, dialog.getByText(/ · \d{4}$/))).toBeGreaterThanOrEqual(4.5);
			expect(await contrastBehind(page, dialog.getByRole("heading", { level: 2 }).locator("xpath=following-sibling::p[1]"))).toBeGreaterThanOrEqual(4.5);
			// Lyric lines not being sung are dim, but stay 3:1 (large text).
			await page.keyboard.press("l");
			const lyrics = page.getByRole("dialog", { name: "Full-screen lyrics" });
			const upcoming = lyrics.locator('.lyric-line[data-status="future"]').first();
			await page.mouse.move(300, 300);
			expect(await contrastBehind(page, upcoming)).toBeGreaterThanOrEqual(3);
		});
	}
});

test.describe("see-through window", () => {
	test("pages outside the app (landing, set-up) are glass at the chosen transparency, not bare [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await page.addInitScript(() => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { transparency: true, transparencyLevel: 40 }, version: 2 }));
		});
		await page.goto("/");
		await expect(page.getByRole("button", { name: "Explore the demo" })).toBeVisible();
		await expect.poll(() => bodyAlpha(page)).toBeCloseTo(0.6, 2);
		await page.goto("/setup");
		await expect(page.getByRole("heading", { level: 1, name: "Connect to Spotify" })).toBeVisible();
		await expect.poll(() => bodyAlpha(page)).toBeCloseTo(0.6, 2);
		// Inside the app the shell draws the glass, so the body stays clear (no glass on glass).
		await page.goto("/");
		await page.getByRole("button", { name: "Explore the demo" }).click();
		await expect(page.locator("[data-shell]")).toBeAttached();
		await expect.poll(() => bodyAlpha(page)).toBe(0);
		expect(errors).toEqual([]);
	});

	test("the full-screen player with nothing playing is neutral glass, never the stand-in greens", async ({ page }) => {
		await whiteBehindTheWindow(page);
		await mockSpotify(page, { empty: true, settings: { motion: "full", transparency: true, transparencyLevel: 40, ambient: true } });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog.getByRole("heading", { name: "Nothing is playing" })).toBeVisible();
		// No colours of its own: the window's glass, untinted.
		await expect(dialog.locator("[data-renderer]")).toHaveCount(0);
		await expect(backdrop(page)).toHaveAttribute("data-tint", "none");
		await page.waitForTimeout(800);
		// 60 % of the Midnight canvas (#070707) over white: a neutral grey, exactly as see-through as
		// the rest of the window.
		const [r, g, b] = await colourAt(page, 24, (page.viewportSize()?.height ?? 768) - 40);
		expect(Math.max(r, g, b) - Math.min(r, g, b), `neutral, not tinted: ${r},${g},${b}`).toBeLessThanOrEqual(3);
		expect(g).toBeGreaterThan(100);
		expect(g).toBeLessThan(112);
	});

	test("the full-screen player without album colours is the plain glass, as see-through as the app", async ({ page }) => {
		await whiteBehindTheWindow(page);
		await seedDemo(page, { transparency: true, transparencyLevel: 50, ambient: false });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog.getByRole("img", { name: /cover$/ })).toBeVisible();
		await expect(dialog.locator("[data-renderer]")).toHaveCount(0);
		await expect(backdrop(page)).toHaveCount(0);
		await page.waitForTimeout(800);
		// Half the canvas over white, not the song's colours over the canvas over white.
		const [r, g, b] = await colourAt(page, 24, (page.viewportSize()?.height ?? 768) - 40);
		expect(Math.max(r, g, b) - Math.min(r, g, b), `neutral: ${r},${g},${b}`).toBeLessThanOrEqual(3);
		expect(g).toBeGreaterThan(124);
		expect(g).toBeLessThan(137);
	});

	test("the Lyrics page is the same glass as every other page, not a solid slab", async ({ page }) => {
		await seedDemo(page, { transparency: true, transparencyLevel: 60, ambient: false });
		await page.goto("/lyrics");
		await expect(page.locator(".lyric-line").first()).toBeVisible();
		await expect(page.getByTestId("lyrics-backdrop")).toHaveCount(0);
		await expect(page.getByTestId("lyrics-shade")).toHaveCount(0);
		// Opaque, the page keeps its blurred artwork.
		await page.goto("/settings");
		await page.getByRole("switch", { name: "Transparent background" }).click();
		await page.goto("/lyrics");
		await expect(page.getByTestId("lyrics-backdrop")).toBeAttached();
		await expect(page.getByTestId("lyrics-shade")).toBeAttached();
	});
});

test.describe("performance mode", () => {
	const eqAnimations = (page: Page) =>
		page.evaluate(() => document.getAnimations().filter((a) => (a as CSSAnimation).animationName === "eq").length);

	test("turns off glow, the playing bars' animation and blur behind dialogs", async ({ page }) => {
		await seedDemo(page, { performance: true });
		await page.goto("/now-playing");
		await page.locator("#main").getByRole("button", { name: "Play", exact: true }).click();
		await expect(page.locator("#main").getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		await expect(page.locator(".animate-eq").first()).toBeVisible();
		expect(await eqAnimations(page)).toBe(0);
		expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent-glow").trim())).toBe("transparent");
		await page.locator("#main").getByRole("button", { name: /This PC/ }).click();
		const dialog = page.locator("dialog[open]");
		await expect(dialog).toBeVisible();
		expect(await dialog.evaluate((el) => getComputedStyle(el, "::backdrop").backdropFilter)).toBe("none");
		await page.keyboard.press("Escape");

		// And back on without it (moving within the app, so the demo keeps playing).
		const nav = page.getByRole("navigation", { name: "Main" });
		await nav.getByRole("link", { name: "Settings" }).click();
		await page.getByRole("switch", { name: "Performance mode" }).click();
		await nav.getByRole("link", { name: "Now playing" }).click();
		await expect(page.locator("#main").getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		await expect.poll(() => eqAnimations(page)).toBeGreaterThan(0);
		expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent-glow").trim())).not.toBe("transparent");
	});
});
