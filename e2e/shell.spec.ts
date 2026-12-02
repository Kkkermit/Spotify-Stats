import { expect, test, type Locator } from "@playwright/test";
import { desktopOnlyUnlessAllSizes, seedDemo } from "./helpers";
import { mockSpotify } from "./mock-spotify";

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

/** The colour an element paints behind its content, as [r, g, b, a] (0-255), whatever notation the browser reports. */
const background = (locator: Locator) =>
	locator.evaluate((el) => {
		const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
		ctx.fillStyle = getComputedStyle(el).backgroundColor;
		ctx.fillRect(0, 0, 1, 1);
		return Array.from(ctx.getImageData(0, 0, 1, 1).data);
	});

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

test.describe("sidebar", () => {
	test("a long pinned name is cut short on its own line, and only the current page is marked", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		// As long as a folder's name can be (60 characters).
		const name = "Chill mixes for late nights, long weekends and slow Sundays";
		await page.getByRole("main").getByRole("button", { name: "New folder" }).click();
		await page.getByPlaceholder("Folder name").fill(name);
		await page.getByRole("button", { name: "Create" }).click();
		await page
			.getByRole("link", { name: /^Chill mixes/ })
			.first()
			.click();
		await page.getByRole("button", { name: "Pin to sidebar" }).click();
		const pin = page.getByRole("list", { name: "Pinned" }).getByRole("link", { name });
		await expect(pin).toBeVisible();
		// One line inside its 44 px row: a wrapped name would spill over the rows around it.
		const label = await pin.evaluate((el) => {
			const text = Array.from(el.querySelectorAll("span"))
				.filter((s) => s.textContent === el.textContent)
				.at(-1)!;
			return { height: text.getBoundingClientRect().height, cut: text.scrollWidth > text.clientWidth };
		});
		expect(label.height).toBeLessThanOrEqual(24);
		expect(label.cut).toBe(true);
		expect((await box(pin)).height).toBeLessThanOrEqual(44);

		// The marker beside the current page grows in; the other pages have none.
		const nav = page.getByRole("navigation", { name: "Main" });
		const marker = (link: Locator) =>
			link.evaluate((el) => el.querySelector("span[aria-hidden]")!.getBoundingClientRect().height);
		await nav.getByRole("link", { name: "Library" }).click();
		await expect.poll(() => marker(nav.getByRole("link", { name: "Library" }))).toBe(20);
		expect(await marker(nav.getByRole("link", { name: "Overview" }))).toBe(0);
	});

	test("signed in, Sign out under your name is a 24 px target", async ({ page }) => {
		await mockSpotify(page);
		await page.goto("/");
		const signOut = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Sign out" });
		await expect(signOut).toBeVisible();
		expect((await box(signOut)).height).toBeGreaterThanOrEqual(24);
	});

	test("a playlist card's menu button stays dark over the artwork on Light, so its icon shows", async ({ page }) => {
		await seedDemo(page, { theme: "light" });
		await page.goto("/library");
		const card = page
			.locator(".card-interactive")
			.filter({ has: page.getByRole("link", { name: "Focus Flow", exact: true }) });
		await card.hover();
		const button = card.getByRole("button", { name: "More for Focus Flow" });
		await button.hover();
		await expect
			.poll(async () => {
				const [r, g, b, a] = await background(button);
				return a > 128 && r < 80 && g < 80 && b < 80;
			})
			.toBe(true);
		expect((await box(button)).width).toBe(32);
	});
});
