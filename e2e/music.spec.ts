import { expect, test, type Page } from "@playwright/test";
import { desktopOnlyUnlessAllSizes, enterDemo } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * The music pages and the player as people see them: song lists that give titles the room on a
 * phone, loading states shaped like what arrives, the Now Playing song in view on a laptop,
 * headers that read evenly, and controls that look the way they behave.
 */

desktopOnlyUnlessAllSizes();

/** The box of the first element matching `selector` inside the main pane, or null. */
const boxOf = (page: Page, selector: string) =>
	page.evaluate((s) => {
		const el = document.querySelector(s);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { x: r.x, y: r.y, width: r.width, height: r.height };
	}, selector);

test("a song list as wide as a phone gives the title the room the length took", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await enterDemo(page, "/library?tab=liked");
	const row = page.getByRole("table", { name: "Liked songs" }).getByRole("row").first();
	await expect(row).toBeVisible();
	// The title cell (artwork, title and artists) gets what the length used to take: more than
	// the 64 px it was left on a 320 px screen.
	const cell = await row.getByRole("cell").nth(1).boundingBox();
	expect(cell!.width).toBeGreaterThanOrEqual(160);
	await expect(row.getByText(/^\d+:\d\d$/)).toBeHidden();

	// Wider, the length is back.
	await page.setViewportSize({ width: 1366, height: 768 });
	await expect(row.getByText(/^\d+:\d\d$/)).toBeVisible();
});

test("songs and covers arrive where their loading shapes were", async ({ page }) => {
	await mockSpotify(page, { latency: 1_500 });
	// A playlist's songs: the same row height, and the artwork where the grey square was.
	await page.goto("/playlist/playlist0");
	const loadingRows = page.getByRole("status", { name: "Loading songs" });
	await expect(loadingRows).toBeVisible();
	const shape = await loadingRows.evaluate((el) => {
		const row = el.firstElementChild!.getBoundingClientRect();
		const art = el.firstElementChild!.children[1].firstElementChild!.getBoundingClientRect();
		return { height: row.height, artX: art.x, artWidth: art.width };
	});
	const row = page.getByRole("table").getByRole("row").first();
	await expect(row).toBeVisible({ timeout: 15_000 });
	const loaded = await row.evaluate((el) => {
		const art = el.querySelector("img, [role=img], div[aria-hidden]")!.getBoundingClientRect();
		return { height: el.getBoundingClientRect().height, artX: art.x, artWidth: art.width };
	});
	expect(loaded.height).toBe(shape.height);
	expect(Math.abs(loaded.artX - shape.artX)).toBeLessThanOrEqual(1);
	expect(loaded.artWidth).toBe(shape.artWidth);

	// The library's cards: the same grid, so each card is as wide as its loading shape.
	await page.goto("/library");
	await expect(page.locator("#main").getByRole("status", { name: "Loading" })).toBeVisible();
	const loadingCard = await boxOf(page, '#main [role="status"][aria-label="Loading"] .grid > *');
	await expect(page.getByRole("link", { name: "Playlist 1" })).toBeVisible({ timeout: 15_000 });
	const card = await page.getByRole("link", { name: "Playlist 1" }).evaluate((el) => {
		const r = el.closest(".group")!.getBoundingClientRect();
		return { x: r.x, width: r.width };
	});
	expect(Math.abs(card.width - loadingCard!.width)).toBeLessThanOrEqual(1);
	expect(Math.abs(card.x - loadingCard!.x)).toBeLessThanOrEqual(1);
});
