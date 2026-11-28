import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** Start every test in demo mode, skipping the landing page. */
async function enterDemo(page: Page, path = "/") {
	await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	await page.goto(path);
}

/** Let entrance animations finish so contrast is measured at full opacity. */
async function settle(page: Page) {
	await page.waitForFunction(() =>
		document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
	);
}

async function expectAccessible(page: Page, label: string) {
	await settle(page);
	const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("iframe").analyze();
	const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
	expect(serious.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ")} – ${v.help}`)).toEqual([]);
}

async function expectNoHorizontalScroll(page: Page) {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("first run", () => {
	test("landing page explains the app and offers sign-in or demo", async ({ page }) => {
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible();
		await expectAccessible(page, "landing");
		await expectNoHorizontalScroll(page);
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page).toHaveURL(/\/setup$/);
		await expect(page.getByRole("heading", { name: "Connect to Spotify" })).toBeVisible();
		await expect(page.getByLabel("Redirect URI")).toHaveText("http://127.0.0.1:4173/callback");
		await expectAccessible(page, "setup");
		await page.getByLabel("Client ID").fill("not-valid");
		await page.getByRole("button", { name: "Save and sign in" }).click();
		await expect(page.getByText(/doesn't look right/)).toBeVisible();
	});

	test("demo mode opens the dashboard", async ({ page }) => {
		await page.goto("/");
		await page.getByRole("button", { name: "Explore the demo" }).first().click();
		await expect(page.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
		await expect(page.getByRole("region", { name: "Player" })).toBeVisible();
	});
});

const ROUTES: [string, RegExp][] = [
	["/", /good (morning|afternoon|evening)|up late/i],
	["/top/tracks", /your top tracks/i],
	["/top/artists", /your top artists/i],
	["/top/albums", /your top albums/i],
	["/top/genres", /your top genres/i],
	["/streams", /^streams$/i],
	["/streams?range=custom", /^streams$/i],
	["/recent", /recently played/i],
	["/insights", /insights/i],
	["/library", /library/i],
	["/library?tab=liked", /library/i],
	["/search?q=the", /search/i],
	["/now-playing", /.+/],
	["/lyrics", /.+/],
	["/import", /import your listening history/i],
	["/settings", /settings/i],
	["/nope", /page not found/i],
];

test.describe("every page", () => {
	for (const [path, heading] of ROUTES) {
		test(`${path} renders, is accessible and fits the screen`, async ({ page }) => {
			const errors: string[] = [];
			page.on("pageerror", (e) => errors.push(e.message));
			await enterDemo(page, path);
			await expect(page.getByRole("heading", { level: 1, name: heading }).first()).toBeAttached();
			await page.waitForLoadState("networkidle");
			await page.waitForTimeout(400);
			await expectAccessible(page, path);
			await expectNoHorizontalScroll(page);
			expect(errors).toEqual([]);
		});
	}
});

test.describe("player", () => {
	test("play, skip, shuffle and repeat", async ({ page, isMobile }) => {
		await enterDemo(page, "/now-playing");
		const main = page.locator("#main");
		const title = main.getByRole("heading", { level: 1 });
		await expect(title).toBeVisible();
		const before = await title.textContent();

		await main.getByRole("button", { name: "Play", exact: true }).click();
		await expect(main.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

		await main.getByRole("button", { name: "Next", exact: true }).click();
		await expect(title).not.toHaveText(before ?? "");

		const shuffle = main.getByRole("button", { name: /shuffle/i }).first();
		await shuffle.click();
		await expect(shuffle).toHaveAttribute("aria-pressed", "true");

		const repeat = main.getByRole("button", { name: /repeat/i }).first();
		await repeat.click();
		await expect(repeat).toHaveAttribute("aria-pressed", "true");

		if (!isMobile) {
			// Space on a focused button activates that button; the global shortcut applies elsewhere.
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await page.keyboard.press("Space");
			await expect(main.getByRole("button", { name: "Play", exact: true })).toBeVisible();
		}
	});

	test("devices dialog lists Spotify Connect devices", async ({ page }) => {
		await enterDemo(page, "/now-playing");
		await page.locator("#main").getByRole("button", { name: /this pc|choose device/i }).click();
		const dialog = page.getByRole("dialog", { name: "Connect to a device" });
		await expect(dialog.getByRole("button", { name: /living room speaker/i })).toBeVisible();
		await dialog.getByRole("button", { name: /living room speaker/i }).click();
		await expect(page.getByText("Playing on Living Room Speaker")).toBeVisible();
	});

	test("track menu opens a 30-second preview", async ({ page }) => {
		await enterDemo(page, "/top/tracks");
		await page.getByRole("button", { name: /more options for/i }).first().click();
		await page.getByRole("menuitem", { name: /preview/i }).click();
		await expect(page.getByRole("complementary", { name: /preview/i })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("complementary", { name: /preview/i })).toBeHidden();
	});
});

test.describe("library & playlists", () => {
	test("search a large playlist and render it virtually", async ({ page }) => {
		await enterDemo(page, "/library");
		await page.getByRole("link", { name: "Everything I've Ever Liked" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Everything I've Ever Liked" })).toBeVisible();
		await expect(page.getByText(/^\d[\d,]* tracks$/).first()).toBeVisible();
		const rows = await page.getByRole("row").count();
		expect(rows).toBeLessThan(80); // ~800 tracks, only visible rows are in the DOM

		await page.getByRole("searchbox", { name: "Search this playlist" }).fill("light");
		await expect(page.getByText(/tracks match “light”/)).toBeVisible();

		await page.getByRole("button", { name: "Playlist stats" }).click();
		await expect(page.getByRole("region", { name: "Most featured artists" })).toBeVisible();
	});

	test("filter playlists by name", async ({ page }) => {
		await enterDemo(page, "/library");
		await page.getByRole("searchbox", { name: "Filter playlists" }).fill("focus");
		await expect(page.getByRole("link", { name: "Focus Flow" })).toBeVisible();
		await expect(page.getByRole("link", { name: "Gym Rotation" })).toHaveCount(0);
	});
});

test.describe("history import", () => {
	test("imports an extended streaming history file", async ({ page }) => {
		await enterDemo(page, "/import");
		const plays = Array.from({ length: 3 }, (_, i) => ({
			ts: `2019-0${i + 1}-15T12:00:00Z`,
			ms_played: 180000,
			master_metadata_track_name: `E2E Song ${i}`,
			master_metadata_album_artist_name: "E2E Artist",
			master_metadata_album_album_name: "E2E Album",
			spotify_track_uri: `spotify:track:e2e${i}`,
			platform: "Windows 10",
			conn_country: "GB",
			reason_end: "trackdone",
			skipped: null,
			shuffle: false,
			offline: false,
		}));
		await page.locator('input[type="file"]').setInputFiles({ name: "Streaming_History_Audio_2019.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(plays)) });
		await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
		await expect(page.getByRole("cell", { name: "Extended streaming history" })).toBeVisible();
		await page.goto("/insights");
		await expect(page.getByRole("radio", { name: "2019" })).toBeVisible();
	});
});

test.describe("settings & keyboard", () => {
	test("themes and transparency apply instantly", async ({ page }) => {
		await enterDemo(page, "/settings");
		await page.getByRole("radio", { name: /^Light/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		await page.getByRole("radio", { name: "Emerald" }).click();
		await expect(page.locator("html")).toHaveAttribute("data-accent", "emerald");
		await page.getByRole("switch", { name: "Transparent background" }).click();
		await expect(page.locator("html")).toHaveAttribute("data-transparent", "true");
		const slider = page.getByRole("slider", { name: "Transparency level" });
		await slider.focus();
		await slider.press("ArrowRight");
		expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--bg-alpha"))).toBe("0.6");
		await expectAccessible(page, "settings (light)");
		await page.reload();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
	});

	test("keyboard shortcuts navigate and open help", async ({ page, isMobile }) => {
		test.skip(isMobile, "Keyboard shortcuts are for physical keyboards");
		await enterDemo(page, "/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.locator("body").press("?");
		await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
		await page.keyboard.press("Escape");
		await page.locator("body").press("g");
		await page.locator("body").press("t");
		await expect(page).toHaveURL(/\/top\/tracks/);
		await page.locator("body").press("/");
		await expect(page.locator("#global-search")).toBeFocused();
	});

	test("skip link moves focus to the main content", async ({ page, isMobile }) => {
		test.skip(isMobile, "Skip links are a keyboard feature");
		await enterDemo(page, "/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.keyboard.press("Tab");
		const skip = page.getByRole("link", { name: "Skip to content" });
		await expect(skip).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/#main$/);
	});
});

test("stays light on memory after browsing every page", async ({ page, browserName }) => {
	test.skip(browserName !== "chromium");
	await enterDemo(page, "/");
	for (const [path] of ROUTES) {
		await page.goto(path);
		await page.waitForLoadState("networkidle");
	}
	const heapMb = await page.evaluate(() => {
		const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
		return mem ? mem.usedJSHeapSize / 1_048_576 : 0;
	});
	console.log(`JS heap after full tour: ${heapMb.toFixed(1)} MB`);
	expect(heapMb).toBeLessThan(120);
});

test.describe("extreme screen sizes", () => {
	for (const size of [
		{ width: 320, height: 640, label: "320px phone / 400% zoom" },
		{ width: 3840, height: 2160, label: "4K" },
	]) {
		test(`${size.label}: every page fits without horizontal scrolling`, async ({ browser }, info) => {
			test.skip(info.project.name !== "desktop", "Runs once with explicit viewports");
			const context = await browser.newContext({ viewport: { width: size.width, height: size.height } });
			const page = await context.newPage();
			const errors: string[] = [];
			page.on("pageerror", (e) => errors.push(e.message));
			await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
			for (const [path] of ROUTES) {
				await page.goto(path);
				await page.waitForLoadState("networkidle");
				const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
				expect(overflow, `${path} at ${size.width}px`).toBeLessThanOrEqual(1);
			}
			expect(errors).toEqual([]);
			await context.close();
		});
	}
});
