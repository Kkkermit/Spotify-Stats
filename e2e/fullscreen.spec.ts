import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mockSpotify } from "./mock-spotify";
import { desktopOnlyUnlessAllSizes, seedDemo, settleAnimations, trackErrors, WCAG_TAGS } from "./helpers";

desktopOnlyUnlessAllSizes();

const waves = (page: Page) => page.getByRole("dialog").locator("[data-renderer]");
const isFullscreen = (page: Page) => page.evaluate(() => Boolean(document.fullscreenElement));

test.describe("full-screen player", () => {
	test("opens over the app in full screen, in the song's colours, and closes with Esc [all sizes]", async ({ page, isMobile }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/now-playing");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		const open = page.locator("#main").getByRole("button", { name: "Full-screen player" });
		await open.click();
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(await page.locator("#main h1").textContent() ?? "");
		if (!isMobile) await expect.poll(() => isFullscreen(page)).toBe(true);
		await expect(waves(page)).toHaveAttribute("data-renderer", /webgl|css/);
		await expect(waves(page)).toHaveAttribute("data-motion", "flow");
		// The palette comes from the artwork, not the default greens.
		await expect.poll(async () => (await waves(page).getAttribute("data-palette")) ?? "").not.toMatch(/^#1[0-9a-f]{5},/);

		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect.poll(() => isFullscreen(page)).toBe(false);
		await expect(open).toBeFocused();
		expect(errors).toEqual([]);
	});

	test("L and C switch between lyrics and cover; F opens and closes", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		await expect(page.getByRole("dialog", { name: "Full-screen player" })).toBeVisible();
		await page.keyboard.press("l");
		const lyrics = page.getByRole("dialog", { name: "Full-screen lyrics" });
		await expect(lyrics).toBeVisible();
		// The demo opens on a word-synced song.
		await expect(lyrics.getByText("Word-synced")).toBeVisible();
		await expect(lyrics.locator('.lyric-line[data-status="active"], .lyric-gap[data-status="active"]')).toHaveCount(1);
		// App shortcuts don't navigate behind the overlay.
		await expect(page).toHaveURL(/\/$/);
		await page.keyboard.press("c");
		await expect(page.getByRole("dialog", { name: "Full-screen player" })).toBeVisible();
		await page.keyboard.press("f");
		await expect(page.getByRole("dialog")).toBeHidden();
	});

	test("keeps keyboard focus inside and is accessible", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Full-screen player" }).click();
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog).toBeVisible();
		for (let i = 0; i < 25; i++) {
			await page.keyboard.press("Tab");
			expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
		}
		await settleAnimations(page);
		const results = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(WCAG_TAGS).analyze();
		expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
	});

	test("controls fade out after a few seconds and come back on movement", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await page.mouse.move(400, 300);
		await expect(dialog).toHaveAttribute("data-idle", "true", { timeout: 6_000 });
		await expect(dialog.locator("[data-controls]").first()).toHaveCSS("opacity", "0");
		await page.mouse.move(500, 320);
		await expect(dialog).toHaveAttribute("data-idle", "false");
		await page.keyboard.press("Escape");
	});

	test("the lyrics page opens straight into full-screen lyrics", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/lyrics");
		await page.locator("#main").getByRole("button", { name: "Full-screen lyrics" }).click();
		await expect(page.getByRole("dialog", { name: "Full-screen lyrics" })).toBeVisible();
	});

	test("stays still with reduced motion", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		await expect(waves(page)).toHaveAttribute("data-motion", "still");
	});

	test("says so when nothing is playing", async ({ page }) => {
		await mockSpotify(page, { empty: true, settings: { motion: "full" } });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		await expect(page.getByRole("dialog").getByRole("heading", { name: "Nothing is playing" })).toBeVisible();
	});

	test("follows a track change while open", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		const art = page.getByRole("dialog").locator("img").first();
		await expect.poll(async () => (await waves(page).getAttribute("data-palette")) ?? "").not.toBe("");
		const palette = await waves(page).getAttribute("data-palette");
		const cover = await art.getAttribute("src");
		// Skip until the artwork changes (songs from the same album share it).
		for (let i = 0; i < 6 && (await art.getAttribute("src")) === cover; i++) {
			await page.getByRole("dialog").getByRole("button", { name: "Next", exact: true }).click();
			await page.waitForTimeout(1_000);
		}
		expect(await art.getAttribute("src")).not.toBe(cover);
		await expect.poll(() => waves(page).getAttribute("data-palette")).not.toBe(palette);
	});
});

test.describe("when WebGL can't help", () => {
	test("uses CSS colours if WebGL draws nothing (some drivers)", async ({ page }) => {
		await page.addInitScript(() => {
			// A context that "works" but leaves every pixel black.
			WebGLRenderingContext.prototype.readPixels = function (...args: unknown[]) {
				(args[6] as Uint8Array).fill(0);
			} as typeof WebGLRenderingContext.prototype.readPixels;
		});
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		await expect(waves(page)).toHaveAttribute("data-renderer", "css");
		await expect(waves(page).locator("div").first()).toBeVisible();
	});

	test("uses CSS colours without WebGL at all", async ({ page }) => {
		await page.addInitScript(() => {
			const original = HTMLCanvasElement.prototype.getContext;
			HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
				return type === "webgl" ? null : (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
			} as typeof HTMLCanvasElement.prototype.getContext;
		});
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		await expect(waves(page)).toHaveAttribute("data-renderer", "css");
	});
});

test.describe("album colour background", () => {
	const backdrop = (page: Page) => page.getByTestId("album-backdrop");

	test("by default it appears only when the window is full screen", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(backdrop(page)).toHaveCount(0);
		await page.getByRole("button", { name: "Full screen", exact: true }).click();
		await expect.poll(() => isFullscreen(page)).toBe(true);
		await expect(backdrop(page)).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-backdrop", "album");
		await page.getByRole("button", { name: "Exit full screen" }).click();
		await expect(backdrop(page)).toHaveCount(0);
		await expect(page.locator("html")).toHaveAttribute("data-backdrop", "plain");
	});

	test("can be on everywhere, or off, from Settings", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const choice = page.getByRole("radiogroup", { name: "Album colour background" });
		await choice.getByRole("radio", { name: "Always" }).click();
		await expect(backdrop(page)).toBeVisible();
		await expect(backdrop(page).locator("[data-renderer]")).toHaveAttribute("data-motion", "flow");
		await page.goto("/streams");
		await expect(backdrop(page)).toBeVisible();
		await page.goto("/settings");
		await page.getByRole("radiogroup", { name: "Album colour background" }).getByRole("radio", { name: "Off" }).click();
		await expect(backdrop(page)).toHaveCount(0);
	});

	test("in transparent mode it tints at the chosen transparency and drifts slowly", async ({ page }) => {
		await seedDemo(page, { transparency: true, transparencyLevel: 70, ambient: true });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(backdrop(page)).toHaveCSS("opacity", "0.3");
		// A soft tint in the cover's own colours over the theme's neutral canvas, never the stand-in greens.
		await expect(backdrop(page)).toHaveAttribute("data-tint", "album");
		const tint = backdrop(page).locator("[data-renderer]");
		await expect(tint).toHaveAttribute("data-motion", "drift");
		await expect.poll(async () => (await tint.getAttribute("data-palette")) ?? "").not.toMatch(/^#1[0-9a-f]{5},/);
		// The page itself stays see-through so the desktop shows behind the colour.
		await expect(page.locator("body")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
		await page.locator("body").press("f");
		await expect(page.getByRole("dialog").locator("[data-renderer]")).toHaveAttribute("data-motion", "drift");
	});

	test("in transparent mode it stays neutral glass with nothing playing", async ({ page }) => {
		await mockSpotify(page, { empty: true, settings: { transparency: true, transparencyLevel: 40, ambient: true } });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(backdrop(page)).toHaveCSS("opacity", "0.6");
		await expect(backdrop(page)).toHaveAttribute("data-tint", "none");
		await expect(backdrop(page).locator("[data-renderer]")).toHaveCount(0);
	});

	test("in transparent mode a cover whose colours can't be read leaves the glass neutral", async ({ page }) => {
		// The fake image host doesn't allow cross-origin reads, as a misbehaving CDN might not.
		await mockSpotify(page, { settings: { transparency: true, transparencyLevel: 40, ambient: true } });
		await page.goto("/now-playing");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(page.locator("#main").getByRole("img", { name: /cover/ })).toBeVisible();
		await page.waitForTimeout(500);
		await expect(backdrop(page)).toHaveAttribute("data-tint", "none");
		await expect(backdrop(page).locator("[data-renderer]")).toHaveCount(0);
	});

	test("is never used with High contrast", async ({ page }) => {
		await seedDemo(page, { theme: "contrast", albumBackground: "always" });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(backdrop(page)).toHaveCount(0);
	});
});
