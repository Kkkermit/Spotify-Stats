import { expect, test, type Page } from "@playwright/test";
import { mockSpotify } from "./mock-spotify";
import { desktopOnlyUnlessAllSizes, noSeriousA11y, seedDemo, trackErrors } from "./helpers";
import { contrastBehind } from "./pixels";

/**
 * Lyrics against a fake LRCLIB and a fake Spotify player. The player starts paused at 0:30,
 * where the test lyrics are on "one two three" (word-synced) or "Sing it from the top".
 */

desktopOnlyUnlessAllSizes();

const FULL_MOTION = { motion: "full" };
const activeLine = (page: Page) => page.locator('.lyric-line[data-status="active"]');
/** Word states on the current line: 0 not yet, 1 being sung, 2 sung. */
const wordStates = (page: Page) => activeLine(page).locator("[data-w]").evaluateAll((els) => els.map((e) => e.getAttribute("data-s") ?? "0").join(""));

/** The Lyrics page covers the whole scrolling area, top to bottom, and that area doesn't scroll. */
async function expectFillsMain(page: Page) {
	const fit = await page.evaluate(() => {
		const main = document.getElementById("main")!;
		const view = main.firstElementChild!.getBoundingClientRect();
		const area = main.getBoundingClientRect();
		return { top: view.top - area.top, bottom: area.bottom - view.bottom, overflow: main.scrollHeight - main.clientHeight };
	});
	expect(Math.abs(fit.top), "space above the page").toBeLessThanOrEqual(1);
	expect(Math.abs(fit.bottom), "space between the page and the player bar").toBeLessThanOrEqual(1);
	expect(fit.overflow, "the page scrolls").toBeLessThanOrEqual(1);
}

test.describe("lyrics", () => {
	test("word-synced lyrics light up the exact word being sung", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { lyrics: "word", settings: FULL_MOTION });
		await page.goto("/lyrics");
		await expect(page.locator("header").getByText("Word-synced")).toBeVisible();
		await expect(activeLine(page)).toHaveText("one two three");
		// Paused at exactly 0:30.000: "one" is about to start.
		await expect.poll(() => wordStates(page)).toBe("000");
		await expect(page.locator('.lyric-line[data-status="past"]').last()).toHaveText("Warm up the room");

		// Timing nudges move the lyrics clock, which makes the check exact while paused.
		const sooner = page.getByRole("button", { name: "Show lyrics sooner" });
		for (let i = 0; i < 5; i++) await sooner.click();
		await expect(page.getByRole("group", { name: "Lyrics timing" })).toContainText("0.5 s sooner");
		await expect.poll(() => wordStates(page)).toBe("100");
		const fill = () => activeLine(page).locator("[data-w]").first().evaluate((e) => getComputedStyle(e).getPropertyValue("--p").trim());
		expect(await fill()).toBe("0.500");

		for (let i = 0; i < 10; i++) await sooner.click();
		await expect.poll(() => wordStates(page)).toBe("210");

		// Later by 2 s (net -0.5 s): back on the line before.
		const later = page.getByRole("button", { name: "Show lyrics later" });
		for (let i = 0; i < 20; i++) await later.click();
		await expect(page.getByRole("group", { name: "Lyrics timing" })).toContainText("0.5 s later");
		await expect(activeLine(page)).toHaveText("Warm up the room");

		await page.getByRole("button", { name: /^Lyrics timing: .* Reset$/ }).click();
		await expect(activeLine(page)).toHaveText("one two three");
		await expect.poll(() => wordStates(page)).toBe("000");
		expect(errors).toEqual([]);
	});

	test("stays in time with the song while it plays", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "word", clocked: true, settings: FULL_MOTION });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("one two three");
		await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Play", exact: true }).click();

		// Catch the frame where each change happens and compare with where the song really is.
		const when = async (fn: () => boolean) => {
			await page.waitForFunction(fn, undefined, { polling: "raf", timeout: 10_000 });
			return log.position();
		};
		const twoStarts = await when(() => document.querySelectorAll('.lyric-line[data-status="active"] [data-w]')[1]?.getAttribute("data-s") === "1");
		const lineTwo = await when(() => document.querySelector('.lyric-line[data-status="active"]')?.textContent === "four five six");
		const sixStarts = await when(() => document.querySelectorAll('.lyric-line[data-status="active"] [data-w]')[2]?.getAttribute("data-s") === "1");
		// Within a quarter of a second of the real position (the app leads by ~0.1 s on purpose).
		for (const [label, at, expected] of [
			["two", twoStarts, 31_000],
			["line 2", lineTwo, 34_000],
			["six", sixStarts, 36_000],
		] as const) {
			expect(Math.abs(at - expected), `${label} lit at ${at}`).toBeLessThan(250);
		}
		// Words only ever move forward while playing: the line ends fully sung. That lasts one second
		// (until the next line starts), so look every frame: an occasional poll on a busy machine
		// can miss it.
		await when(() => {
			const words = document.querySelectorAll('.lyric-line[data-status="active"] [data-w]');
			return words.length === 3 && [...words].every((w) => w.getAttribute("data-s") === "2");
		});
	});

	test("a word that has just been sung keeps its colour as the next word starts", async ({ page }) => {
		await mockSpotify(page, { lyrics: "word", clocked: true, settings: FULL_MOTION });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("one two three");
		await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Play", exact: true }).click();
		// Watch "one" every frame from the moment it finishes: it must go straight to the sung
		// colour and stay there, never dipping back to the unsung colour and fading up.
		const samples = await page.evaluate(
			() =>
				new Promise<string[]>((resolve) => {
					const out: string[] = [];
					const tick = () => {
						const words = document.querySelectorAll<HTMLElement>('.lyric-line[data-status="active"] [data-w]');
						const one = words[0];
						if (one?.dataset.s === "2") out.push(getComputedStyle(one).color);
						if (out.length >= 20) resolve(out);
						else requestAnimationFrame(tick);
					};
					requestAnimationFrame(tick);
				}),
		);
		expect(new Set(samples).size, samples.join(" | ")).toBe(1);
		const [sung, singing] = await activeLine(page)
			.locator("[data-w]")
			.evaluateAll((els) => els.slice(0, 2).map((e) => ({ color: getComputedStyle(e).color, transition: getComputedStyle(e).transitionProperty, s: e.getAttribute("data-s") })));
		expect(sung.s).toBe("2");
		expect(sung.transition).not.toMatch(/\bcolor\b|\ball\b/);
		expect(singing.s).toBe("1");
		expect(singing.color).toBe(sung.color);
	});

	test("selecting a line in the Now Playing card plays from there", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line" });
		await page.goto("/now-playing");
		const card = page.getByRole("region", { name: "Lyrics" });
		await expect(card.locator('.lyric-line[data-status="active"]')).toHaveText("Sing it from the top");
		await card.getByRole("button", { name: "And a third to follow" }).click();
		await expect.poll(() => log.requests.some((r) => r.method === "PUT" && r.path === "/me/player/seek?position_ms=38000")).toBe(true);
		await expect(card.locator('.lyric-line[data-status="active"]')).toHaveText("And a third to follow");
	});

	test("selecting a line plays from there", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		await page.getByRole("button", { name: "And a third to follow" }).click();
		await expect(activeLine(page)).toHaveText("And a third to follow");
		await expect.poll(() => log.requests.some((r) => r.method === "PUT" && r.path === "/me/player/seek?position_ms=38000")).toBe(true);
		await expect(page.locator("header").getByText("Synced", { exact: true })).toBeVisible();
	});

	test("scrolling away stops following until you come back", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		const region = page.getByRole("region", { name: "Lyrics" });
		await region.hover();
		await page.mouse.wheel(0, 900);
		const back = page.getByRole("button", { name: "Back to current line" });
		await expect(back).toBeVisible();
		await back.click();
		await expect(back).toBeHidden();
		await expect(activeLine(page)).toBeInViewport();
	});

	test("asks LRCLIB once per song, with only the song's details, then uses the cache", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		expect(log.lyricsRequests).toHaveLength(1);
		const [req] = log.lyricsRequests;
		expect(req.path).toBe("/api/get");
		expect(Object.keys(req.params).sort()).toEqual(["album_name", "artist_name", "duration", "track_name"]);
		expect(req.params).toMatchObject({ track_name: "Track 1", artist_name: "Artist 1", duration: "120" });
		expect(req.client).toMatch(/^Statsify \d+\.\d+\.\d+ \(https:\/\/github\.com\//);
		expect(req.auth).toBeNull();
		expect(req.cookie).toBeNull();

		await page.reload();
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		expect(log.lyricsRequests).toHaveLength(1);
	});

	test("shows the next song's lyrics after a skip", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Track 1");
		await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Next", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Track 1");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		expect(new Set(log.lyricsRequests.map((r) => r.params.track_name)).size).toBe(2);
	});

	test("plain, instrumental and missing lyrics each get their own screen", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { lyrics: "plain" });
		await page.goto("/lyrics");
		await expect(page.getByText("These lyrics aren't synced to the song.")).toBeVisible();
		await expect(page.getByText("And a third to follow")).toBeVisible();
		await expect(page.locator("header").getByText("Not synced")).toBeVisible();
		await expect(page.getByRole("group", { name: "Lyrics timing" })).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("instrumental tracks say so", async ({ page }) => {
		await mockSpotify(page, { lyrics: "instrumental" });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "Instrumental" })).toBeVisible();
	});

	test("songs without lyrics explain why and link to LRCLIB", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "missing" });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "No lyrics for this song yet" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Add them on LRCLIB" })).toBeVisible();
		// /get, /get with a cleaned title, then /search.
		expect(log.lyricsRequests.map((r) => r.path)).toEqual(["/api/get", "/api/get", "/api/search"]);
		await noSeriousA11y(page, "lyrics missing");
	});

	test("a failed lookup can be retried", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line", lyricsFailures: 1 });
		await page.goto("/lyrics");
		const alert = page.getByRole("alert").filter({ hasText: "Couldn't load the lyrics" });
		await expect(alert).toBeVisible();
		await expect(alert).toContainText("The lyrics service isn't working right now.");
		await alert.getByRole("button", { name: "Try again" }).click();
		await expect(activeLine(page)).toHaveText("Sing it from the top");
	});

	test("a busy lyrics service is retried automatically", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line", lyricsBusy: 1 });
		await page.goto("/lyrics");
		await expect(page.getByRole("status", { name: "Loading lyrics" })).toBeVisible();
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		expect(log.lyricsRequests.length).toBe(2);
	});

	test("lyrics can be turned off, and nothing is looked up while they are", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line", settings: { lyrics: false } });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "Lyrics are turned off" })).toBeVisible();
		await expect(page.getByText(/sends the song's title, artist, album and length/)).toBeVisible();
		expect(log.lyricsRequests).toHaveLength(0);
		await page.getByRole("button", { name: "Turn on lyrics" }).click();
		await expect(activeLine(page)).toHaveText("Sing it from the top");

		await page.goto("/settings");
		const toggle = page.getByRole("switch", { name: "Show lyrics" });
		await expect(toggle).toBeChecked();
		await toggle.click();
		await expect(toggle).not.toBeChecked();
	});

	test("nothing playing", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "Nothing is playing" })).toBeVisible();
		// The heading says "Lyrics"; no "LYRICS" above it says it again.
		await expect(page.locator("#main header").getByText("Lyrics", { exact: true })).toHaveCount(1);
	});

	test("on a small phone a lyrics note taller than the space scrolls, its button in reach", async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await mockSpotify(page, { lyrics: "line", settings: { lyrics: false } });
		await page.goto("/lyrics");
		const turnOn = page.getByRole("button", { name: "Turn on lyrics" });
		await expect(page.getByRole("heading", { name: "Lyrics are turned off" })).toBeVisible();
		// Taller than the space left on a 320 × 568 screen: the note scrolls (by wheel or finger, not
		// only by script) rather than being cut off with its button.
		await page.getByRole("heading", { name: "Lyrics are turned off" }).hover();
		await page.mouse.wheel(0, 600);
		await expect(turnOn).toBeInViewport({ ratio: 1 });
		await turnOn.click();
		await expect(activeLine(page)).toHaveText("Sing it from the top");
	});

	test("a short window (a phone on its side, 200 % zoom) keeps the header to one slim row", async ({ page }) => {
		await page.setViewportSize({ width: 683, height: 384 });
		await mockSpotify(page, { lyrics: "word" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("one two three");
		const header = page.locator("#main header");
		// Its controls are all still there.
		await expect(header.getByRole("group", { name: "Lyrics timing" })).toBeVisible();
		await expect(header.getByRole("button", { name: "Full-screen lyrics" })).toBeVisible();
		expect((await header.boundingBox())!.height).toBeLessThanOrEqual(72);
		// Room on screen for several lines of lyrics, not one, and the page fits without scrolling.
		const shown = await page.getByRole("region", { name: "Lyrics" }).evaluate((el) => {
			const r = el.getBoundingClientRect();
			const main = document.getElementById("main")!;
			const m = main.getBoundingClientRect();
			return { height: Math.min(r.bottom, m.bottom) - Math.max(r.top, m.top), overflow: main.scrollHeight - main.clientHeight };
		});
		expect(shown.height).toBeGreaterThanOrEqual(150);
		expect(shown.overflow).toBeLessThanOrEqual(1);

		// Wider (a phone on its side, past the tablet breakpoint) the kind of lyrics shows too, on
		// one line: the song's name gives way, not the badge.
		await page.setViewportSize({ width: 844, height: 390 });
		const badge = header.getByText("Word-synced", { exact: true });
		await expect(badge).toBeVisible();
		// Its text on one line, not "Word-" over "synced" spilling out of the pill.
		expect(await badge.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
		expect((await header.boundingBox())!.height).toBeLessThanOrEqual(72);
	});

	test("on a phone a lyrics note sits in the middle of the space, as Nothing is playing does", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await mockSpotify(page, { lyrics: "instrumental" });
		await page.goto("/lyrics");
		const heading = page.getByRole("heading", { name: "Instrumental" });
		await expect(heading).toBeVisible();
		const [note, area] = await Promise.all([
			heading.boundingBox(),
			page.evaluate(() => {
				const header = document.querySelector("#main header")!.getBoundingClientRect();
				const main = document.getElementById("main")!.getBoundingClientRect();
				return { top: header.bottom, bottom: main.bottom };
			}),
		]);
		const middle = (area.top + area.bottom) / 2;
		expect(Math.abs(note!.y + note!.height / 2 - middle)).toBeLessThan(80);
	});

	test("the Lyrics page's small text keeps its contrast over the blurred cover", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toBeVisible();
		await expect.poll(() => page.getByTestId("lyrics-backdrop").evaluate((img) => (img as HTMLImageElement).complete)).toBe(true);
		await page.waitForTimeout(300);
		const header = page.locator("#main header");
		expect(await contrastBehind(page, header.getByText("Lyrics", { exact: true }))).toBeGreaterThanOrEqual(4.5);
		expect(await contrastBehind(page, header.locator("p").last())).toBeGreaterThanOrEqual(4.5);
	});

	test("hostile lyrics are shown as plain text", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { lyrics: "hostile" });
		await page.goto("/lyrics");
		await expect(page.locator(".lyric-line").first()).toBeVisible();
		await expect(page.getByText(`<img src=x onerror="window.__xss=1">`)).toBeVisible();
		expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
		expect(await page.locator(".lyrics img, .lyrics script").count()).toBe(0);
		expect(errors).toEqual([]);
	});

	test("the player bar button and the L key open and close lyrics", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		const button = page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Lyrics" }).last();
		await button.click();
		await expect(page).toHaveURL(/\/lyrics$/);
		await expect(button).toHaveAttribute("aria-pressed", "true");
		await button.click();
		await expect(page).toHaveURL(/\/$/);
		await page.locator("body").press("l");
		await expect(page).toHaveURL(/\/lyrics$/);
		await page.locator("body").press("l");
		await expect(page).toHaveURL(/\/$/);
	});

	test("the page's background reaches the player bar, and the page itself doesn't scroll [all sizes]", async ({ page }) => {
		await mockSpotify(page, { lyrics: "missing" });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "No lyrics for this song yet" })).toBeVisible();
		await expectFillsMain(page);
	});

	test("synced lyrics scroll inside the page, under its header, in a page that fills the space [all sizes]", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		await expectFillsMain(page);
		await expect(activeLine(page)).toBeInViewport();
		await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
		const scroller = page.locator(".lyrics-scroller");
		expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
	});

	test("Now Playing shows the current lines and links to full lyrics [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/now-playing");
		const card = page.getByRole("region", { name: "Lyrics" });
		await expect(card.locator('.lyric-line[data-status="active"]')).toHaveText("Sing it from the top");
		// On phones the card sits below the player; the current line must be visible inside it.
		await card.scrollIntoViewIfNeeded();
		await expect(card.locator('.lyric-line[data-status="active"]')).toBeInViewport({ ratio: 0.9 });
		await noSeriousA11y(page, "now playing with lyrics");
		await card.getByRole("link", { name: "Full lyrics" }).click();
		await expect(page).toHaveURL(/\/lyrics$/);
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		await noSeriousA11y(page, "lyrics");
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		expect(overflow).toBeLessThanOrEqual(1);
		expect(errors).toEqual([]);
	});
});
