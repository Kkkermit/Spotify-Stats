import { expect, test, type Page } from "@playwright/test";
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
