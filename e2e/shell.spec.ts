import { expect, test, type Locator } from "@playwright/test";
import { desktopOnlyUnlessAllSizes, seedDemo } from "./helpers";

/**
 * The app shell, the pages outside it and the shared overlays, laid out as people see them: sheets
 * and menus that fit short screens, names cut short in their rows, rows spaced alike, dialog
 * buttons that fit a small phone, title bar buttons whose ring and colours show.
 */

desktopOnlyUnlessAllSizes();

const box = async (locator: Locator) => {
	const b = await locator.boundingBox();
	if (!b) throw new Error("not on screen");
	return b;
};

test.describe("phone", () => {
	test("the More sheet fits a phone on its side: Close stays in reach and the list scrolls", async ({ page }) => {
		await page.setViewportSize({ width: 568, height: 320 });
		await seedDemo(page);
		await page.goto("/");
		await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More", exact: true }).click();
		const sheet = page.getByRole("dialog", { name: "More" });
		await expect(sheet).toBeVisible();
		await expect.poll(async () => (await box(sheet)).y).toBeGreaterThanOrEqual(0);
		await expect(sheet.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
		const settings = sheet.getByRole("link", { name: "Settings" });
		await settings.scrollIntoViewIfNeeded();
		await expect(settings).toBeInViewport({ ratio: 1 });
		await settings.click();
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
	});
});

test.describe("top bar", () => {
	for (const width of [1366, 2560]) {
		test(`its controls line up with the page's edges at ${width} px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await seedDemo(page);
			await page.goto("/settings");
			const heading = page.getByRole("heading", { level: 1, name: "Settings" });
			await expect(heading).toBeVisible();
			// The page's content edges: its heading on the left, a card of the right-hand column on the right.
			const [back, account, h, card] = await Promise.all([
				box(page.getByRole("button", { name: "Go back" })),
				box(page.getByRole("button", { name: "Account" })),
				box(heading),
				box(page.getByRole("region", { name: "Motion & performance" })),
			]);
			expect(Math.abs(back.x - h.x)).toBeLessThanOrEqual(1);
			expect(Math.abs(account.x + account.width - (card.x + card.width))).toBeLessThanOrEqual(1);
		});
	}
});
