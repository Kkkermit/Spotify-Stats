import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Tooltips, interface size, the sidebar handle, remembered playlist order, the heatmap and
 * calendar, rankings and detail views, podcasts and the import summary. Demo mode.
 */

// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring here
test.beforeEach(({}, info) => {
	if (info.project.name !== "desktop" && !info.title.includes("[all sizes]")) test.skip();
});

async function enterDemo(page: Page, path = "/") {
	await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	await page.goto(path);
}

function trackErrors(page: Page) {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error" && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text());
	});
	return errors;
}

async function noSeriousA11y(page: Page, label: string) {
	await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
	const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("iframe").analyze();
	expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${label}: ${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
}

/** Wait until deferred work (aria-busy) has settled. */
async function settled(page: Page) {
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

test("tooltips are themed, follow the pointer and keyboard, and hide on Escape", async ({ page }) => {
	await enterDemo(page);
	const button = page.getByRole("button", { name: "Keyboard shortcuts" });
	await button.hover();
	const tip = page.getByRole("tooltip");
	await expect(tip).toHaveText(/Keyboard shortcuts/);
	// Styled like the app, not the browser's plain tooltip.
	const style = await tip.evaluate((el) => ({ radius: getComputedStyle(el).borderRadius, position: getComputedStyle(el).position }));
	expect(style.position).toBe("fixed");
	expect(parseFloat(style.radius)).toBeGreaterThan(4);
	await page.keyboard.press("Escape");
	await expect(tip).toHaveCount(0);
	// No native title tooltips on icon buttons (they would show twice).
	expect(await page.locator("button[title]").count()).toBe(0);
	// Keyboard focus shows the tip at once.
	await page.mouse.move(0, 0);
	await button.focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	await expect(tip).toBeVisible();
});

test("the sidebar collapses from its edge handle and with [", async ({ page }) => {
	await enterDemo(page);
	const nav = page.getByRole("navigation", { name: "Main" });
	const width = () => nav.evaluate((el) => el.getBoundingClientRect().width);
	const wide = await width();
	await nav.hover();
	await page.getByRole("button", { name: "Collapse sidebar" }).click();
	await expect.poll(width).toBeLessThan(wide / 2);
	await expect(page.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
	await page.locator("body").press("[");
	await expect.poll(width).toBeGreaterThan(wide - 2);
});

test("interface size scales the whole app and is remembered", async ({ page }) => {
	await enterDemo(page, "/settings");
	const slider = page.getByRole("slider", { name: "Interface size" });
	await slider.focus();
	for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
	await expect(page.getByText("120%")).toBeVisible();
	const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
	await expect.poll(size).toBeCloseTo(19.2, 1);
	await page.reload();
	await expect.poll(size).toBeCloseTo(19.2, 1);
	await page.getByRole("button", { name: "Reset", exact: true }).first().click();
	await expect.poll(size).toBeCloseTo(16, 1);
});

test("a playlist keeps the order you picked, and the sort menu has room for its arrow", async ({ page }) => {
	await enterDemo(page, "/library");
	const firstPlaylist = page.locator('a[href^="/playlist/"]').first();
	const href = await firstPlaylist.getAttribute("href");
	await firstPlaylist.click();
	const sort = page.getByLabel("Sort by");
	await sort.selectOption("title");
	const geometry = await sort.evaluate((el) => {
		const box = el.getBoundingClientRect();
		const arrow = el.parentElement!.querySelector("svg")!.getBoundingClientRect();
		return { padRight: parseFloat(getComputedStyle(el).paddingRight), gap: box.right - arrow.right, textFits: el.scrollWidth <= el.clientWidth + 1 };
	});
	expect(geometry.padRight).toBeGreaterThanOrEqual(32);
	expect(geometry.gap).toBeGreaterThanOrEqual(8);
	await page.goto("/");
	await page.goto(href!);
	await expect(page.getByLabel("Sort by")).toHaveValue("title");
});

test("the heatmap marks empty hours and can be read by keyboard; the calendar opens a day", async ({ page }) => {
	const errors = trackErrors(page);
	await enterDemo(page, "/insights");
	const heat = page.getByRole("region", { name: /Listening by day of the week and hour/ });
	await heat.scrollIntoViewIfNeeded();
	await expect(page.getByText("Busiest hour:")).toBeVisible();
	await heat.focus();
	await page.keyboard.press("ArrowRight");
	await expect(page.locator("p[aria-live]").filter({ hasText: /day, \d/ }).first()).toBeVisible();

	const calendar = page.getByRole("region", { name: /Listening calendar\. Use the arrow keys/ });
	await calendar.scrollIntoViewIfNeeded();
	await expect(page.getByText(/of \d[\d,]* days with listening/)).toBeVisible();
	await calendar.focus();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/streams\?range=custom&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
	const url = new URL(page.url());
	expect(url.searchParams.get("from")).toBe(url.searchParams.get("to"));
	await noSeriousA11y(page, "streams for one day");
	expect(errors).toEqual([]);
});

test("rankings sort every way, remember the choice, and open details [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await enterDemo(page, "/streams?range=1y");
	await settled(page);
	const rankings = page.getByRole("region", { name: /Your songs/ });
	await expect(rankings).toBeVisible();
	await page.getByRole("radio", { name: "Artists" }).click();
	await page.getByLabel("Sort by").selectOption("streams-asc");
	await settled(page);
	const list = page.getByRole("list", { name: /Your artists, fewest streams/ });
	const counts = await list.getByRole("button").evaluateAll((els) => els.map((e) => Number(/: ([\d,]+) streams?/.exec(e.getAttribute("aria-label") ?? "")?.[1].replace(/,/g, "") ?? NaN)));
	expect(counts.length).toBeGreaterThan(3);
	expect(counts).toEqual([...counts].sort((a, b) => a - b));

	await page.getByPlaceholder("Filter artists").fill("zzzz-nothing");
	await expect(page.getByText(/No artists match/)).toBeVisible();
	await page.getByRole("button", { name: "Clear filter" }).click();

	await page.reload();
	await settled(page);
	await expect(page.getByLabel("Sort by")).toHaveValue("streams-asc");
	await expect(page.getByRole("radio", { name: "Artists" })).toHaveAttribute("aria-checked", "true");

	await page.getByLabel("Sort by").selectOption("streams");
	await settled(page);
	await page.getByRole("list", { name: /Your artists, most streams/ }).getByRole("button").first().click();
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByText("Artist", { exact: true })).toBeVisible();
	for (const label of ["Streams", "Time listened", "Rank by streams", "First listened", "Last listened"]) await expect(dialog.getByText(label, { exact: true })).toBeVisible();
	await expect(dialog.getByText(/^Last year:/).first()).toBeVisible();
	// Into one of the artist's songs, and back.
	await dialog.getByRole("list", { name: "Top songs" }).getByRole("button").first().click();
	await expect(dialog.getByText("Song", { exact: true })).toBeVisible();
	await expect(dialog.getByRole("heading", { name: "Recent plays" })).toBeVisible();
	await noSeriousA11y(page, "song details");
	await dialog.getByRole("button", { name: "Back" }).click();
	await expect(dialog.getByText("Artist", { exact: true })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	expect(errors).toEqual([]);
});

test("Insights top lists show pictures and open details", async ({ page }) => {
	await enterDemo(page, "/insights");
	await settled(page);
	const artists = page.getByRole("list", { name: "Top artists" });
	await artists.scrollIntoViewIfNeeded();
	await expect(artists.locator("img").first()).toBeVisible();
	await expect(page.getByRole("list", { name: "Top albums" }).locator("img").first()).toBeVisible();
	await artists.getByRole("button").first().click();
	await expect(page.getByRole("dialog").getByText("Artist", { exact: true })).toBeVisible();
});

test("podcasts and the import summary show what the history holds", async ({ page }) => {
	await enterDemo(page, "/insights");
	await settled(page);
	await expect(page.getByRole("heading", { name: "Podcasts & audiobooks" })).toBeVisible();
	await expect(page.getByRole("list", { name: "Top shows" }).getByRole("listitem")).not.toHaveCount(0);
	await page.goto("/import");
	await expect(page.getByRole("heading", { name: "What your history includes" })).toBeVisible();
	await expect(page.getByText("Podcasts and audiobooks, per show")).toBeVisible();
});
