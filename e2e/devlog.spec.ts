import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mockSpotify } from "./mock-spotify";

/** Right-click menu and the developer log (errors, network, events, system). */

// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring here
test.beforeEach(({}, info) => {
	if (info.project.name !== "desktop" && !info.title.includes("[all sizes]")) test.skip();
});

async function noSeriousA11y(page: Page, label: string) {
	await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
	const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("iframe").analyze();
	expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${label}: ${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
}

const devlog = (page: Page) => page.getByRole("dialog", { name: "Developer log" });

test("right-click shows the app's menu; text fields and Shift keep the normal one", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await page.mouse.click(700, 400, { button: "right" });
	const menu = page.getByRole("menu", { name: "Menu" });
	await expect(menu).toBeVisible();
	for (const item of ["Back", "Forward", "Reload", "Developer log", "Developer tools", "Keyboard shortcuts"]) await expect(menu.getByRole("menuitem", { name: new RegExp(`^${item}`) })).toBeVisible();
	// Keyboard: first item focused, arrows move, Escape closes.
	await expect(menu.getByRole("menuitem").first()).toBeFocused();
	await page.keyboard.press("ArrowUp");
	await expect(menu.getByRole("menuitem", { name: /^Keyboard shortcuts/ })).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();

	await page.keyboard.down("Shift");
	await page.mouse.click(700, 400, { button: "right" });
	await page.keyboard.up("Shift");
	await expect(menu).toBeHidden();
	await page.locator("#global-search").click({ button: "right" });
	await expect(menu).toBeHidden();

	// Keyboard shortcuts from the menu opens the shortcuts list.
	await page.mouse.click(700, 400, { button: "right" });
	await menu.getByRole("menuitem", { name: /^Keyboard shortcuts/ }).click();
	await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
});

test("the developer log shows every API call with endpoint, status and data, and never the token", async ({ page }) => {
	await mockSpotify(page);
	await page.goto("/top/tracks");
	await expect(page.getByRole("table", { name: "Top tracks" })).toBeVisible();
	await page.mouse.click(900, 300, { button: "right" });
	await page.getByRole("menuitem", { name: /^Developer log/ }).click();
	await expect(devlog(page)).toBeVisible();
	await noSeriousA11y(page, "developer log");

	await devlog(page).getByRole("radio", { name: /^Network/ }).click();
	const list = devlog(page).getByRole("list", { name: "Log entries" });
	const topTracks = list.getByText(/GET https:\/\/api\.spotify\.com\/v1\/me\/top\/tracks\?.* → 200/).first();
	await expect(topTracks).toBeVisible();
	await topTracks.click();
	// The Authorization header is recorded only as masked.
	await expect(list.getByText(/"authorization": "•••"/).first()).toBeVisible();
	await expect(list.getByText(/access-0/)).toHaveCount(0);
	await expect(list.getByText(/"name": "Track 1"/).first()).toBeVisible();

	// Filter, then export: the file has the calls and no token.
	await devlog(page).getByPlaceholder(/Filter/).fill("/me/top/tracks");
	await expect(devlog(page).getByText(/entr(y|ies), newest first/)).toBeVisible();
	const [download] = await Promise.all([page.waitForEvent("download"), devlog(page).getByRole("button", { name: "Export" }).click()]);
	expect(download.suggestedFilename()).toMatch(/^statsify-log-.*\.json$/);
	const text = Buffer.concat(await (await download.createReadStream()).toArray()).toString("utf8");
	const exported = JSON.parse(text) as { entries: { kind: string; url?: string }[] };
	expect(exported.entries.some((e) => e.kind === "api" && e.url?.includes("/v1/me/top/tracks"))).toBe(true);
	expect(text).not.toContain("access-0");
	expect(text).not.toContain("refresh-0");

	// Events: navigation and settings changes are recorded too.
	await devlog(page).getByPlaceholder(/Filter/).fill("");
	await devlog(page).getByRole("radio", { name: "Events" }).click();
	await expect(list.getByText("/top/tracks").first()).toBeVisible();
	await devlog(page).getByRole("radio", { name: "System" }).click();
	await expect(devlog(page).getByText("signed-in", { exact: true })).toBeVisible();

	// Ctrl + Shift + L toggles it.
	await page.keyboard.press("Control+Shift+L");
	await expect(devlog(page)).toBeHidden();
	await page.keyboard.press("Control+Shift+L");
	await expect(devlog(page)).toBeVisible();
});

test("a failed request is one click from its details [all sizes]", async ({ page }) => {
	await mockSpotify(page, { fail: { "/me/top/tracks": 500 } });
	await page.goto("/top/tracks");
	const alert = page.getByRole("alert").filter({ hasText: /spotify had a problem/i });
	await expect(alert).toBeVisible({ timeout: 20_000 });
	await alert.getByRole("button", { name: "Details" }).click();
	await expect(devlog(page)).toBeVisible();
	await expect(devlog(page).getByRole("radio", { name: /^Errors/ })).toHaveAttribute("aria-checked", "true");
	await devlog(page).getByRole("radio", { name: /^Network/ }).click();
	await expect(devlog(page).getByRole("list", { name: "Log entries" }).getByText(/\/v1\/me\/top\/tracks.* → 500/).first()).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
});

test("All time on Top charts adds up the whole history, and songs open their stats", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	await page.goto("/top/tracks");
	await page.getByRole("radio", { name: /All time/ }).click();
	await expect(page.getByText(/Everything from your first listen on/)).toBeVisible();
	const summary = page.getByRole("region", { name: "All-time summary" });
	for (const label of ["Streams", "Time listened", "Songs", "Days listened", "First listen", "Latest listen", "Longest streak", "Top genre"]) await expect(summary.getByText(label, { exact: true })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Your songs" })).toBeVisible();
	await page.getByRole("link", { name: "Genres & eras" }).click();
	await expect(page.getByRole("list", { name: "Top genres all time" }).getByRole("listitem").first()).toBeVisible({ timeout: 15_000 });
	await noSeriousA11y(page, "all time genres");

	// Recently played: a song's title opens its stats.
	await page.goto("/recent");
	await page.getByRole("table").first().getByRole("button", { name: /^(?!Play|Pause|More)/ }).first().click();
	await expect(page.getByRole("dialog").getByText("Song", { exact: true })).toBeVisible();
	await expect(page.getByRole("dialog").getByText("First listened", { exact: true })).toBeVisible();
});
