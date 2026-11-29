import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";

/**
 * Full-screen Both view, accent colours, pinned playlists and folders, the top bar, the Overview
 * artists row, and the desktop window's material in and out of focus and full screen.
 */

// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring here
test.beforeEach(({}, info) => {
	if (info.project.name !== "desktop" && !info.title.includes("[all sizes]")) test.skip();
});

async function demo(page: Page, settings: Record<string, unknown> = {}) {
	// Seed once per test, so choices made in the app survive reloads.
	await page.addInitScript((s) => {
		if (sessionStorage.getItem("seeded")) return;
		sessionStorage.setItem("seeded", "1");
		localStorage.setItem("ss.demo", "true");
		localStorage.setItem("ss.settings", JSON.stringify({ state: { motion: "full", ...s }, version: 2 }));
	}, settings);
}

function trackErrors(page: Page) {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error" && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text());
	});
	return errors;
}

const cssVar = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

async function noSeriousA11y(page: Page, label: string) {
	await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
	const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("iframe").analyze();
	expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${label}: ${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
}

test.describe("full-screen player", () => {
	test("Both shows the cover and the lyrics side by side, with the app hidden behind [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await demo(page, { transparency: true, transparencyLevel: 80 });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		await expect(page.getByRole("dialog", { name: "Full-screen player" })).toBeVisible();
		await page.keyboard.press("b");
		const dialog = page.getByRole("dialog", { name: "Full-screen player and lyrics" });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole("radio", { name: "Both" })).toHaveAttribute("aria-checked", "true");
		await expect(dialog.getByRole("region", { name: "Now playing" }).getByRole("img")).toBeVisible();
		await expect(dialog.getByRole("region", { name: "Lyrics" }).locator('.lyric-line[data-status="active"], .lyric-gap[data-status="active"]')).toHaveCount(1);
		// The app behind can't be seen or reached, even with the window see-through.
		const shell = page.locator("[data-shell]");
		await expect(shell).toHaveAttribute("inert", "");
		await expect(page.locator("#main")).toBeHidden();
		await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();

		// Both is remembered: F opens it next time.
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(page.locator("#main")).toBeVisible();
		await expect(shell).not.toHaveAttribute("inert");
		await page.locator("body").press("f");
		await expect(page.getByRole("dialog", { name: "Full-screen player and lyrics" })).toBeVisible();
		expect(errors).toEqual([]);
	});
});

test.describe("accent colour", () => {
	test("presets and your own colour recolour the app, and stay after a restart", async ({ page }) => {
		await demo(page);
		await page.goto("/settings");
		const group = page.getByRole("radiogroup", { name: "Accent colour" });
		await expect(group.getByRole("radio")).toHaveCount(10);
		await group.getByRole("radio", { name: "Blue" }).click();
		await expect.poll(() => cssVar(page, "--accent")).toBe("#4dabf7");
		// Arrow keys move along the colours.
		await page.keyboard.press("ArrowRight");
		await expect(group.getByRole("radio", { name: "Purple" })).toHaveAttribute("aria-checked", "true");
		await expect(group.getByRole("radio", { name: "Purple" })).toBeFocused();

		await group.getByRole("radio", { name: "Custom colour" }).click();
		await page.getByRole("textbox", { name: "Hex" }).fill("#ff3366");
		await expect.poll(() => cssVar(page, "--accent")).toBe("#ff3366");
		await expect(page.getByRole("spinbutton", { name: "Red" })).toHaveValue("255");
		await page.getByRole("spinbutton", { name: "Blue" }).fill("0");
		await expect.poll(() => cssVar(page, "--accent")).toBe("#ff3300");
		const hue = page.getByRole("slider", { name: "Hue" });
		await hue.fill("200");
		await expect.poll(() => cssVar(page, "--accent")).not.toBe("#ff3300");
		const chosen = await cssVar(page, "--accent");
		await noSeriousA11y(page, "settings with a custom accent");

		// After a restart the colour is there from the very first paint (no green flash).
		await page.reload();
		expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--accent"))).toBe(chosen);
		await expect(page.getByRole("radiogroup", { name: "Accent colour" }).getByRole("radio", { name: "Custom colour" })).toHaveAttribute("aria-checked", "true");
	});

	test("on Light, text in a pale accent is darkened so it stays readable", async ({ page }) => {
		await demo(page, { theme: "light", accent: "yellow" });
		await page.goto("/settings");
		// Yellow text on white would be about 1.5:1; it's darkened to at least 4.5:1.
		await expect.poll(() => cssVar(page, "--accent-text")).not.toBe("#fcd34d");
		await expect(page.getByText(/Shown a little darker on this theme/)).toBeVisible();
	});
});

test.describe("pinned playlists and folders", () => {
	const card = (page: Page, name: string) => page.locator(".card-interactive").filter({ has: page.getByRole("link", { name, exact: true }) });
	async function cardMenu(page: Page, name: string, item: string) {
		await card(page, name).hover();
		await card(page, name).getByRole("button", { name: `More for ${name}` }).click();
		await page.getByRole("menuitem", { name: item }).click();
	}

	test("pin up to four playlists or folders to the sidebar, and they stay after a restart", async ({ page }) => {
		const errors = trackErrors(page);
		await demo(page);
		await page.goto("/library");
		await expect(card(page, "Late Night Drive")).toBeVisible();
		const pinned = page.getByRole("list", { name: "Pinned" });
		await expect(pinned).toHaveCount(0);

		await cardMenu(page, "Late Night Drive", "Pin to sidebar");
		await cardMenu(page, "Focus Flow", "Pin to sidebar");
		await expect(pinned.getByRole("link")).toHaveText(["Late Night Drive", "Focus Flow"]);

		// A folder with two playlists, pinned too; it opens in the sidebar to show them.
		await page.getByRole("button", { name: "New folder" }).click();
		await page.getByPlaceholder("Folder name").fill("Chill mixes");
		await page.getByRole("button", { name: "Create" }).click();
		for (const name of ["Gym Rotation", "Sunday Morning"]) {
			await cardMenu(page, name, "Add to folder…");
			await page.getByRole("checkbox", { name: /Chill mixes/ }).click();
			await expect(page.getByRole("checkbox", { name: /Chill mixes/ })).toHaveAttribute("aria-checked", "true");
			await page.getByRole("dialog", { name: "Add to folder" }).getByRole("button", { name: "Close" }).click();
		}
		await page.getByRole("link", { name: /^Chill mixes/ }).click();
		await expect(page).toHaveURL(/\/library\?folder=/);
		await expect(page.getByRole("heading", { name: "Chill mixes" })).toBeVisible();
		await expect(page.locator(".card-interactive")).toHaveCount(2);
		await page.getByRole("button", { name: "Pin to sidebar" }).click();
		await pinned.getByRole("button", { name: "Show playlists in Chill mixes" }).click();
		await expect(pinned.getByRole("link")).toHaveText(["Late Night Drive", "Focus Flow", "Chill mixes", "Gym Rotation", "Sunday Morning"]);

		// The fourth pin fits; a fifth doesn't, and says why.
		await page.goto("/library");
		await cardMenu(page, "Throwback Archive", "Pin to sidebar");
		await cardMenu(page, "Rainy Day Indie", "Pin to sidebar");
		await expect(page.getByText("The sidebar holds 4 pins")).toBeVisible();
		await expect(pinned.getByRole("link", { name: "Rainy Day Indie" })).toHaveCount(0);
		await noSeriousA11y(page, "library with folders and pins");

		// Pinned items open their playlist (or folder), and survive a restart.
		await pinned.getByRole("link", { name: "Focus Flow" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Unpin", exact: true })).toHaveAttribute("aria-pressed", "true");
		await page.reload();
		await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link").first()).toHaveText("Late Night Drive");

		// Unpin from the sidebar; delete the folder (its playlists stay).
		await page.getByRole("list", { name: "Pinned" }).getByRole("button", { name: "Unpin Late Night Drive" }).click();
		await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Late Night Drive" })).toHaveCount(0);
		await page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Chill mixes" }).click();
		await page.getByRole("button", { name: "Delete", exact: true }).click();
		await page.getByRole("button", { name: "Delete folder" }).click();
		await expect(page).toHaveURL(/\/library$/);
		await expect(page.getByRole("link", { name: /^Chill mixes/ })).toHaveCount(0);
		await expect(card(page, "Gym Rotation")).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("a playlist page can pin itself and add itself to a folder", async ({ page }) => {
		await demo(page);
		await page.goto("/library");
		await page.getByRole("link", { name: "Focus Flow", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();
		await page.getByRole("button", { name: "Pin", exact: true }).click();
		await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" })).toBeVisible();
		await page.getByRole("button", { name: "Add to folder" }).click();
		await page.getByPlaceholder("Folder name").fill("Work");
		await page.getByRole("button", { name: "Create" }).click();
		await page.getByRole("dialog", { name: "Add to folder" }).getByRole("button", { name: "Close" }).click();
		await expect(page.getByRole("button", { name: "In Work" })).toBeVisible();
	});
});

test.describe("layout", () => {
	test("pages scroll under nothing: the top bar sits above the scrolling area [all sizes]", async ({ page }) => {
		await demo(page, { transparency: true, transparencyLevel: 80 });
		await page.goto("/top/tracks");
		await expect(page.getByRole("table", { name: "Top tracks" })).toBeVisible();
		const search = page.locator("#global-search");
		const before = await search.boundingBox();
		await page.locator("#main").evaluate((el) => el.scrollTo(0, 600));
		await expect.poll(() => page.locator("#main").evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
		expect(await search.boundingBox()).toEqual(before);
		// The scrolling area starts below the bar, so nothing passes behind it.
		const bar = await search.evaluate((el) => el.closest(".chrome")!.getBoundingClientRect().bottom);
		const main = await page.locator("#main").evaluate((el) => el.getBoundingClientRect().top);
		expect(main).toBeGreaterThanOrEqual(Math.floor(bar));
	});

	test("Overview's top artists fill exactly one row at any width", async ({ page }) => {
		await demo(page);
		for (const width of [1280, 1600, 1920, 2560]) {
			await page.setViewportSize({ width, height: 1000 });
			await page.goto("/");
			const row = page.getByRole("list", { name: "Top artists this month" });
			await expect(row.getByRole("listitem").first()).toBeVisible();
			const { columns, items } = await row.evaluate((el) => ({ columns: getComputedStyle(el).gridTemplateColumns.split(" ").length, items: el.children.length }));
			expect(items, `at ${width}px`).toBe(columns);
		}
	});
});

test.describe("desktop window", () => {
	test("Acrylic stays see-through when the window isn't active, and full screen is solid", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await demo(page, { transparency: true, desktopEffect: "acrylic", transparencyLevel: 60 });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		const effects = async () => (await desktop.calls()).filter((c) => c.cmd === "plugin:window|set_effects").map((c) => JSON.stringify(c.args));
		await expect.poll(async () => (await effects()).at(-1)).toMatch(/acrylic/i);

		// Windows draws Acrylic only for the active window: a plain blur stands in meanwhile.
		await expect.poll(() => desktop.emit("tauri://blur", null)).toBeGreaterThan(0);
		await expect.poll(async () => (await effects()).at(-1)).toMatch(/"blur"/i);
		await desktop.emit("tauri://focus", null);
		await expect.poll(async () => (await effects()).at(-1)).toMatch(/acrylic/i);

		// Full screen: solid (no flicker), no title bar; leaving it restores both.
		await expect(page.getByRole("button", { name: "Maximise" })).toBeVisible();
		await page.keyboard.press("F11");
		await expect(page.locator("html")).toHaveAttribute("data-transparent", "false");
		await expect.poll(async () => (await effects()).at(-1)).toMatch(/null|\{\}/);
		await expect(page.getByRole("button", { name: "Maximise" })).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(page.locator("html")).toHaveAttribute("data-transparent", "true");
		await expect(page.getByRole("button", { name: "Maximise" })).toBeVisible();
		await expect.poll(async () => (await effects()).at(-1)).toMatch(/acrylic/i);
		expect(await desktop.unknown()).toEqual([]);
	});

	test("the full-screen player starts below the title bar while the window has its frame", async ({ page }) => {
		await fakeDesktop(page);
		await demo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog).toBeVisible();
		// Opening it made the window full screen, so there's no title bar.
		await expect(page.getByRole("button", { name: "Maximise" })).toHaveCount(0);
		expect((await dialog.boundingBox())?.y).toBe(0);
		await dialog.getByRole("button", { name: "Show the window frame" }).click();
		await expect(page.getByRole("button", { name: "Maximise" })).toBeVisible();
		await expect.poll(async () => (await dialog.boundingBox())?.y).toBe(36);
	});
});
