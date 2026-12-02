import { expect, test, type Locator, type Page } from "@playwright/test";
import { desktopOnlyUnlessAllSizes, enterDemo, seedDemo, settled, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * The stats and history pages (Overview, Top charts, Streams, Insights, Import) and their charts
 * at the sizes and in the states where their layout used to give way: tablets and phones, slow
 * and failing requests, empty accounts.
 */

desktopOnlyUnlessAllSizes();

/** Every element matched by `selector` inside `root` shows its whole text. */
const whole = (root: Locator, selector: string) =>
	root.evaluate(
		(el, sel) =>
			Array.from(el.querySelectorAll<HTMLElement>(sel))
				.filter((e) => e.getClientRects().length > 0)
				.map((e) => ({ text: e.textContent, cut: e.scrollWidth > e.clientWidth + 1 }))
				.filter((e) => e.cut),
		selector,
	);

/** Text leaves inside `root` matching `pattern`: how many lines each takes, and whether two overlap. */
const labelLayout = (root: Locator, pattern: string) =>
	root.evaluate((el, source) => {
		const re = new RegExp(source);
		const leaves = Array.from(el.querySelectorAll<HTMLElement>("*")).filter(
			(e) => e.children.length === 0 && re.test(e.textContent?.trim() ?? "") && e.getClientRects().length > 0,
		);
		const boxes = leaves.map((e) => {
			const range = document.createRange();
			range.selectNodeContents(e);
			return {
				text: e.textContent,
				lines: new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size,
				box: e.getBoundingClientRect(),
			};
		});
		const overlaps = boxes.flatMap((a, i) =>
			boxes
				.slice(i + 1)
				.filter(
					(b) =>
						a.box.right > b.box.left + 1 &&
						b.box.right > a.box.left + 1 &&
						a.box.bottom > b.box.top + 1 &&
						b.box.bottom > a.box.top + 1,
				)
				.map((b) => `${a.text} / ${b.text}`),
		);
		return { count: boxes.length, wrapped: boxes.filter((b) => b.lines > 1).map((b) => b.text), overlaps };
	}, pattern);

async function openStreams(page: Page, range = "1m") {
	await enterDemo(page, `/streams?range=${range}`);
	await settled(page);
}

test("song, artist and album names keep their room in the rankings [all sizes]", async ({ page }) => {
	// Tablets used to get every column at once, which left a song's name about 50 px.
	await openStreams(page);
	const rankings = page.getByRole("region", { name: "Your songs" });
	await expect(rankings.getByRole("listitem").first()).toBeVisible();
	expect(await whole(rankings, "li:nth-child(-n+5) [data-row-button] > span:first-child")).toEqual([]);
	const width = await rankings
		.locator("li [data-row-button]")
		.first()
		.evaluate((el) => el.clientWidth);
	expect(width).toBeGreaterThan(120);
});

test("a 320 px phone keeps room for each play's song name, and every figure in the detail sheet", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await openStreams(page);
	const plays = page.getByRole("region", { name: "Every play" });
	await expect(plays.getByRole("button").first()).toBeVisible();
	expect(await whole(plays, "li:nth-child(-n+6) button p:first-child")).toEqual([]);
	// The time a play ended moves under its name rather than disappearing.
	await expect(plays.getByRole("listitem").first().locator("time:visible")).toHaveText(/ago|\d/);

	// The rankings put the figure under the name there, rather than beside it.
	const rankings = page.getByRole("region", { name: "Your songs" });
	expect(await whole(rankings, "li:nth-child(-n+5) [data-row-button] > span:first-child")).toEqual([]);
	await expect(rankings.getByRole("listitem").first()).toContainText(/\d+ streams?/);

	await rankings.locator("[data-row-button]").first().click();
	const stats = page.getByRole("dialog").getByRole("region", { name: "All-time stats" });
	await expect(stats).toContainText("Skipped");
	expect(await whole(stats, "p")).toEqual([]);
});

test("chart axes keep each label on one line, apart from the next, on a phone", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await openStreams(page, "1w");
	const chart = page.getByRole("region", { name: /^Streams · / });
	const days = await labelLayout(chart, "^[A-Z][a-z]{2} \\d{1,2}$");
	expect(days.count).toBeGreaterThan(1);
	expect(days.wrapped).toEqual([]);
	expect(days.overlaps).toEqual([]);

	await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" }).click();
	const clock = page.getByRole("region", { name: "Listening clock" });
	const hours = await labelLayout(clock, "^\\d{1,2} (AM|PM)$");
	expect(hours.count).toBeGreaterThan(1);
	expect(hours.wrapped).toEqual([]);
	expect(hours.overlaps).toEqual([]);
});

test("month axes say the year the way a day axis can't be mistaken for", async ({ page }) => {
	await enterDemo(page, "/insights");
	await settled(page);
	const discovery = page.getByRole("region", { name: "New artists per month" });
	const months = await labelLayout(discovery, "^[A-Z][a-z]{2} ’\\d\\d$");
	expect(months.count).toBeGreaterThan(1);
	// "Oct 23" would read as the 23rd of October.
	expect((await labelLayout(discovery, "^[A-Z][a-z]{2} \\d\\d$")).count).toBe(0);
});

test("Insights on a phone: the calendar opens on the latest weeks, hours and dates stay whole, favourites keep their names", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 667 });
	await enterDemo(page, "/insights");
	await settled(page);
	const calendar = page.getByRole("region", { name: /^Listening calendar\. Use the arrow keys/ });
	await expect
		.poll(() => calendar.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
		.toBeLessThanOrEqual(2);
	expect(await calendar.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

	const week = page.getByRole("region", { name: "When you listen" });
	const ranges = await labelLayout(week, "^(\\w+s, )?\\d{1,2} (AM|PM)–\\d{1,2} (AM|PM)$");
	expect(ranges.count).toBeGreaterThan(0);
	expect(ranges.wrapped).toEqual([]);

	const forgotten = page.getByRole("region", { name: "Forgotten favourites" });
	expect(await whole(forgotten, "li:nth-child(-n+5) button > span:nth-child(2) > span:first-child")).toEqual([]);
});

test("a lone Top albums takes the whole row of the top lists", async ({ page }) => {
	await enterDemo(page, "/insights");
	await settled(page);
	const albums = await page.getByRole("region", { name: "Top albums", exact: true }).boundingBox();
	const artists = await page.getByRole("region", { name: "Top artists", exact: true }).boundingBox();
	const tracks = await page.getByRole("region", { name: "Top tracks", exact: true }).boundingBox();
	expect(albums && artists && tracks).toBeTruthy();
	if (!albums || !artists || !tracks) return;
	if (Math.abs(tracks.y - artists.y) < 2 && albums.y > artists.y + 10) {
		// Two columns: the third list spans both instead of leaving half a row empty.
		expect(albums.width).toBeGreaterThan(artists.width * 1.9);
	}
});

test("Import lines up the saved history's figures, row by row", async ({ page }) => {
	await enterDemo(page, "/import");
	const figures = page.getByRole("definition");
	await expect(figures).toHaveCount(8);
	const tops = await figures.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().bottom)));
	const lefts = await figures.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
	// Figures that share a row share a baseline, however many lines their label takes.
	for (let i = 1; i < tops.length; i++)
		if (lefts[i] > lefts[i - 1]) expect(Math.abs(tops[i] - tops[i - 1]), `figure ${i + 1}`).toBeLessThanOrEqual(1);
});

test("the now-playing card's controls line up with its text [all sizes]", async ({ page }) => {
	await enterDemo(page, "/");
	const main = page.locator("#main");
	const title = main.getByRole("heading", { level: 2 }).first();
	const shuffle = main.getByRole("button", { name: "Shuffle" }).first();
	const repeat = main.getByRole("button", { name: /^Repeat/ }).first();
	await expect(shuffle).toBeVisible();
	const [t, s, r] = await Promise.all([title.boundingBox(), shuffle.boundingBox(), repeat.boundingBox()]);
	if (!t || !s || !r) throw new Error("no boxes");
	const card = await title.evaluate((el) => getComputedStyle(el.parentElement!).justifyContent);
	if (card === "center") {
		// Under the cover (a phone), centred with the title.
		expect(Math.abs((s.x + r.x + r.width) / 2 - (t.x + t.width / 2))).toBeLessThan(40);
	} else {
		// Beside the cover, starting where the text does (the button's own padding aside).
		expect(Math.abs(s.x - t.x)).toBeLessThan(16);
	}
});

test("Overview's two song lists sit side by side only when both have room", async ({ page }) => {
	const boxes = async () => {
		const tracks = await page.getByRole("region", { name: "Top tracks this month" }).boundingBox();
		const recent = await page.getByRole("region", { name: "Recently played" }).boundingBox();
		if (!tracks || !recent) throw new Error("no boxes");
		return { tracks, recent };
	};
	await seedDemo(page, { uiScale: 1.5 });
	await page.goto("/");
	await expect(page.getByRole("table", { name: "Recently played" })).toBeVisible();
	// The largest interface size scales the page, not the window: one list under the other.
	let { tracks, recent } = await boxes();
	expect(recent.y).toBeGreaterThanOrEqual(tracks.y + tracks.height - 1);

	await page.evaluate(() => {
		const s = JSON.parse(localStorage.getItem("ss.settings")!);
		s.state.uiScale = 1;
		localStorage.setItem("ss.settings", JSON.stringify(s));
	});
	await page.reload();
	await expect(page.getByRole("table", { name: "Recently played" })).toBeVisible();
	({ tracks, recent } = await boxes());
	expect(Math.abs(recent.y - tracks.y)).toBeLessThan(2);
});

test("the Delete history dialog fits a 320 px phone, even at the largest interface size", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await seedDemo(page, { uiScale: 1.5 });
	await page.goto("/import");
	await page.getByRole("button", { name: "Delete history" }).click();
	const dialog = page.getByRole("dialog", { name: "Delete your saved history?" });
	await expect(dialog).toBeVisible();
	const d = await dialog.boundingBox();
	for (const name of ["Cancel", "Delete"]) {
		const b = await dialog.getByRole("button", { name, exact: true }).boundingBox();
		expect(b && d && b.x >= d.x && b.x + b.width <= d.x + d.width, name).toBe(true);
	}
	expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test.describe("signed in", () => {
	test("the listening clock waits for recently played, and says when it couldn't load", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { latency: 2500 });
		await page.goto("/");
		const clock = page.getByRole("region", { name: "Listening clock" });
		await expect(clock.getByRole("status", { name: "Loading" })).toBeVisible();
		await expect(clock).not.toContainText("No listening data yet");
		// Loading cards take the shelf's shape: one row, as tall as the cards that replace it.
		const artists = page.getByRole("region", { name: "Top artists this month" });
		const loading = await artists.getByRole("status", { name: "Loading" }).boundingBox();
		await expect(artists.getByRole("list", { name: "Top artists this month" })).toBeVisible({ timeout: 15_000 });
		const loaded = await artists.getByRole("list", { name: "Top artists this month" }).boundingBox();
		expect(Math.abs((loading?.height ?? 0) - (loaded?.height ?? 0))).toBeLessThan(40);
		expect(errors).toEqual([]);
	});

	test("a failed recently played is an error with a retry, not an empty clock", async ({ page }) => {
		await mockSpotify(page, { fail: { "/me/player/recently-played": 500 } });
		await page.goto("/");
		const clock = page.getByRole("region", { name: "Listening clock" });
		await expect(clock.getByRole("alert")).toBeVisible({ timeout: 20_000 });
		await expect(clock.getByRole("button", { name: "Try again" })).toBeVisible();
		await expect(clock).not.toContainText("No listening data yet");
	});

	test("cards that load in a grid keep the grid's columns", async ({ page }) => {
		await page.setViewportSize({ width: 1920, height: 1080 });
		await mockSpotify(page, { latency: 2500 });
		await page.goto("/top/artists");
		const columns = (cards: Locator) =>
			cards.evaluateAll((els) => {
				const top = Math.round(els[0].getBoundingClientRect().top);
				return els.filter((e) => Math.abs(Math.round(e.getBoundingClientRect().top) - top) < 2).length;
			});
		const main = page.locator("#main");
		const loading = main.getByRole("status", { name: "Loading" });
		await expect(loading).toBeVisible();
		const skeleton = await columns(loading.locator(":scope > div > div"));
		await expect(main.getByRole("link", { name: "Artist 1", exact: true })).toBeVisible({ timeout: 15_000 });
		const cards = await columns(main.getByRole("link", { name: /^Artist \d+$/ }));
		expect(skeleton).toBe(cards);
	});

	test("songs arrive where their placeholders were", async ({ page }) => {
		await mockSpotify(page, { latency: 2500 });
		for (const [path, table] of [
			["/top/tracks", "Top tracks"],
			["/recent", /^Played /],
		] as const) {
			await page.goto(path);
			const loading = page.locator("#main").getByRole("status", { name: "Loading songs" });
			await expect(loading).toBeVisible();
			const before = await loading.boundingBox();
			const songs = page.getByRole("table", { name: table }).first();
			await expect(songs).toBeVisible({ timeout: 15_000 });
			const after = await songs.boundingBox();
			expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0)), path).toBeLessThan(8);
		}
	});

	test("Insights doesn't ask for an import before it knows there's no history", async ({ page }) => {
		await mockSpotify(page, { latency: 2500 });
		await page.goto("/insights");
		await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
		// Spotify hasn't said who is signed in yet, so the history (kept per account) can't open.
		await expect(page.getByRole("status", { name: "Loading your history" })).toBeVisible();
		await expect(page.getByText("Unlock the full picture")).toHaveCount(0);
		await expect(page.getByText("So far these are only the plays Statsify saved.")).toBeVisible({ timeout: 20_000 });
	});

	test("offline, the history pages say so with a retry instead of loading for ever", async ({ page }) => {
		await mockSpotify(page, { offline: true });
		await page.goto("/streams");
		const alert = page
			.locator("#main")
			.getByRole("alert")
			.filter({ hasText: /offline/i });
		await expect(alert).toBeVisible({ timeout: 30_000 });
		await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();

		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Import history" }).click();
		await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();
		await expect(page.getByText("can't reach Spotify to check which account you're signed in to")).toBeVisible({
			timeout: 30_000,
		});
	});

	test("Top genres: an empty account gets one explanation, not zeros; a failed list, an error", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/top/genres");
		const main = page.locator("#main");
		await expect(main.getByText("Not enough listening yet")).toBeVisible();
		await expect(main.getByText("0 artists in 0 tracks")).toHaveCount(0);
		await expect(main.getByText("0:00", { exact: true })).toHaveCount(0);
	});

	test("an empty Overview keeps its notes compact inside their sections", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/");
		const note = page
			.getByRole("region", { name: "Top tracks this month" })
			.getByRole("heading", { name: "Not enough listening yet" });
		await expect(note).toBeVisible();
		// The page-wide empty state's 56 px of padding, halved where it sits inside a section.
		expect(await note.evaluate((el) => getComputedStyle(el.parentElement!).paddingTop)).toBe("32px");
	});

	test("Top genres shows an error when the top tracks fail", async ({ page }) => {
		await mockSpotify(page, { fail: { "/me/top/tracks": 500 } });
		await page.goto("/top/genres");
		const alert = page.getByRole("alert").filter({ hasText: /spotify had a problem/i });
		await expect(alert).toBeVisible({ timeout: 20_000 });
		await expect(page.getByText("No release dates available.")).toHaveCount(0);
	});
});

test("the saved log gives each song its room on a 320 px phone", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await enterDemo(page, "/recent");
	await page.getByRole("radio", { name: /^Saved log/ }).click();
	const table = page.getByRole("table", { name: "Most recent 300 plays in your saved log" });
	await expect(table.getByRole("row").nth(1)).toBeVisible();
	expect(await whole(table, "tbody tr:nth-child(-n+6) td:first-child button")).toEqual([]);
});
