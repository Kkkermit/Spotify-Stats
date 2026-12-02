import { expect, test, type Page } from "@playwright/test";
import { mockSpotify } from "./mock-spotify";
import { desktopOnlyUnlessAllSizes, seedDemo, trackErrors } from "./helpers";
import { colourAt, contrastBehind } from "./pixels";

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

/** What's behind the window: plain white by default, so how much of it shows can be measured. */
async function behindTheWindow(page: Page, colour = "#ffffff"): Promise<void> {
	await page.addInitScript((c) => {
		document.addEventListener("DOMContentLoaded", () => {
			const style = document.createElement("style");
			style.textContent = `html { background: ${c} !important; }`;
			document.head.appendChild(style);
		});
	}, colour);
}

/** Roughly what Windows 11 draws for dark Acrylic: what a dark theme's see-through glass sits on. */
const DARK_ACRYLIC = "#2c2c2c";

test.describe("text over the album colours", () => {
	for (const theme of ["midnight", "light"] as const) {
		test(`${theme}: page text over the Always background keeps its contrast`, async ({ page }) => {
			await seedDemo(page, { theme, motion: "reduced", albumBackground: "always" });
			// The waves start from a random phase on every load, so the text meets different crests:
			// a few loads, each of which must keep it readable.
			for (let load = 0; load < 3; load++) {
				await page.goto("/");
				await expect(backdrop(page).locator("[data-renderer]")).toBeVisible();
				await page.waitForTimeout(600);
				// The date above the greeting (subtle text, which takes the muted colour here).
				const date = page.locator("#main").getByText(/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, /);
				expect(await contrastBehind(page, date)).toBeGreaterThanOrEqual(4.5);
				await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
				const description = page.locator("#main").getByText("Changes apply instantly and are saved on this device.");
				expect(await contrastBehind(page, description)).toBeGreaterThanOrEqual(4.5);
			}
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

	test("text straight on the tinted glass keeps its contrast with the window's material behind it", async ({ page }) => {
		await behindTheWindow(page, DARK_ACRYLIC);
		await seedDemo(page, { transparency: true, transparencyLevel: 50, ambient: true, motion: "reduced" });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(backdrop(page)).toHaveAttribute("data-tint", "album");
		await page.waitForTimeout(800);
		// The date above the greeting and the full-screen player's album line (subtle text elsewhere).
		const date = page.locator("#main").getByText(/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, /);
		expect(await contrastBehind(page, date)).toBeGreaterThanOrEqual(4.5);
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog).toBeVisible();
		await page.waitForTimeout(400);
		expect(await contrastBehind(page, dialog.getByText(/ · \d{4}$/))).toBeGreaterThanOrEqual(4.5);
		expect(await contrastBehind(page, dialog.locator("p.eyebrow"))).toBeGreaterThanOrEqual(4.5);
	});

	test("the full-screen player with nothing playing is neutral glass, never the stand-in greens", async ({ page }) => {
		await behindTheWindow(page);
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
		await behindTheWindow(page);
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

	test("see-through panels are frosted glass, until frosted glass or performance mode is turned off", async ({ page }) => {
		await seedDemo(page, { transparency: true, transparencyLevel: 40, blur: true });
		await page.goto("/settings");
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		// The top bar and a settings panel: what they blur is what's behind them (the album tint, the window's material).
		const frosted = () =>
			page.evaluate(() => [document.querySelector("#global-search")!.closest(".chrome")!, document.querySelector("#main .card")!].map((el) => getComputedStyle(el).backdropFilter));
		await expect.poll(frosted).toEqual(["blur(22px)", "blur(22px)"]);
		await page.getByRole("switch", { name: "Frosted glass blur" }).click();
		await expect.poll(frosted).toEqual(["none", "none"]);
		await page.getByRole("switch", { name: "Frosted glass blur" }).click();
		await expect.poll(frosted).toEqual(["blur(22px)", "blur(22px)"]);
		await page.getByRole("switch", { name: "Performance mode" }).click();
		await expect.poll(frosted).toEqual(["none", "none"]);
	});
});
