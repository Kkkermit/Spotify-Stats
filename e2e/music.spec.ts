import { expect, test, type Page } from "@playwright/test";
import { desktopOnlyUnlessAllSizes, enterDemo, seedDemo } from "./helpers";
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

test("a page still loading says what's coming in its heading, which focus lands on", async ({ page }) => {
	await mockSpotify(page, { latency: 2_500 });
	for (const [path, loading, name] of [
		["/playlist/playlist0", "Loading playlist", "Playlist 1"],
		["/album/album0", "Loading album", "Album 1"],
		["/artist/artist0", "Loading artist", "Artist 1"],
	]) {
		await page.goto(path);
		await expect(page.getByRole("heading", { level: 1, name: loading })).toBeVisible();
		await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 15_000 });
	}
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

test("Now Playing shows the song's name and heart without scrolling on a laptop screen", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/now-playing");
	const main = page.locator("#main");
	const heading = page.getByRole("heading", { level: 1 });
	const heart = main.getByRole("button", { name: "Like" });
	await expect(heart).toBeVisible();
	const pane = (await main.boundingBox())!;
	const heartBox = (await heart.boundingBox())!;
	expect(heartBox.y + heartBox.height).toBeLessThanOrEqual(pane.y + pane.height);

	// A short window still shows the name the focus lands on.
	await page.setViewportSize({ width: 1280, height: 600 });
	const shortPane = (await main.boundingBox())!;
	const headingBox = (await heading.boundingBox())!;
	expect(headingBox.y + headingBox.height).toBeLessThanOrEqual(shortPane.y + shortPane.height);
	// A tall one keeps the cover at its full size.
	await page.setViewportSize({ width: 1920, height: 1080 });
	await expect.poll(async () => (await main.getByRole("img", { name: /cover$/ }).boundingBox())?.width).toBe(448);
});

test("on a phone a section's button goes under its title instead of squeezing it", async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 667 });
	await enterDemo(page, "/search?q=the");
	const title = page.getByRole("heading", { name: "In your library" });
	const action = page.getByRole("button", { name: "Include liked songs" });
	await expect(action).toBeVisible();
	const [t, a] = [(await title.boundingBox())!, (await action.boundingBox())!];
	// One line of heading, with the button on a line of its own below, not in a column beside it.
	expect(t.height).toBeLessThanOrEqual(36);
	expect(a.y).toBeGreaterThanOrEqual(t.y + t.height);
	expect(Math.abs(a.x - t.x)).toBeLessThanOrEqual(1);

	// A short title with no description keeps its "See all" beside it.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await expect(page.getByRole("list", { name: "Top artists this month" })).toBeVisible();
	const shelfTitle = page.getByRole("heading", { name: "Top artists this month" });
	// Both measured at once: the page above is still settling as the Overview loads.
	const beside = await shelfTitle.evaluate((h) => {
		const link = Array.from(h.closest("section")!.querySelectorAll("a")).find(
			(a) => a.textContent?.trim() === "See all",
		)!;
		const [t, a] = [h.getBoundingClientRect(), link.getBoundingClientRect()];
		return { sameRow: a.top < t.bottom, after: a.left > t.right };
	});
	expect(beside).toEqual({ sameRow: true, after: true });
});

test("a sideways row of cards starts at the page's edge and stays put as it loads", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await enterDemo(page, "/");
	const shelf = page.getByRole("list", { name: "Top artists this month" });
	const heading = page.getByRole("heading", { name: "Top artists this month" });
	await shelf.scrollIntoViewIfNeeded();
	await expect(shelf.getByRole("link").first()).toBeVisible();
	await page.waitForTimeout(500);
	// The first card lines up with the heading above it, as the page's gutter has it.
	const [first, title] = [(await shelf.getByRole("listitem").first().boundingBox())!, (await heading.boundingBox())!];
	expect(Math.abs(first.x - title.x)).toBeLessThanOrEqual(12);
	expect(await shelf.evaluate((el) => el.scrollLeft)).toBe(0);
});

test("a slider with nothing to control looks disabled, like the buttons beside it", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/");
	const player = page.getByRole("region", { name: "Player" });
	const volume = player.getByRole("slider", { name: "Volume" });
	await expect(volume).toBeDisabled();
	await expect(volume).toHaveCSS("opacity", "0.4");
	await expect(player.getByRole("button", { name: "Mute" })).toBeDisabled();
});

test("an album's artists read as a list, without a gap before each comma", async ({ page }) => {
	await mockSpotify(page);
	const artists = [
		{ id: "artist1", name: "Artist One", uri: "spotify:artist:artist1", type: "artist" },
		{ id: "artist2", name: "Artist Two", uri: "spotify:artist:artist2", type: "artist" },
	];
	await page.route("https://api.spotify.com/v1/albums/duets*", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			headers: { "access-control-allow-origin": "*" },
			body: JSON.stringify({
				id: "duets",
				type: "album",
				album_type: "album",
				name: "Duets",
				uri: "spotify:album:duets",
				release_date: "1999-05-01",
				release_date_precision: "day",
				label: "Duet Records",
				images: [],
				artists,
				total_tracks: 1,
				tracks: {
					items: [
						{
							id: "song1",
							type: "track",
							name: "Song",
							uri: "spotify:track:song1",
							duration_ms: 200_000,
							explicit: false,
							track_number: 1,
							is_local: false,
							artists,
							external_urls: { spotify: "https://open.spotify.com/track/song1" },
						},
					],
					total: 1,
				},
			}),
		}),
	);
	await page.goto("/album/duets");
	const header = page.locator("#main header");
	const [one, two] = [
		(await header.getByRole("link", { name: "Artist One" }).boundingBox())!,
		(await header.getByRole("link", { name: "Artist Two" }).boundingBox())!,
	];
	// Just ", " between the names (about 7 px), not a flex gap on top of it.
	expect(two.x - (one.x + one.width)).toBeLessThan(12);
	await expect(header.getByText("Duet Records")).toBeVisible();
});

test("the playlist's sort order toggle names itself in its tip and says whether it's on", async ({ page }) => {
	await enterDemo(page, "/library");
	await page.locator('a[href^="/playlist/"]').first().click();
	const toggle = page.getByRole("button", { name: "Sort descending" });
	await toggle.hover();
	const tip = page.getByRole("tooltip", { includeHidden: true });
	await expect(tip).toHaveText(/Sort descending.*off/);
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await page.mouse.move(0, 0);
	await toggle.hover();
	await expect(tip).toHaveText(/Sort descending.*on/);
});

test("a name that is one very long word never pushes past the screen", async ({ page }) => {
	// The fifth playlist and the fifth song in the queue are named with 400 letters and no space.
	await mockSpotify(page, { hostile: true, playlistSizes: [25, 3, 3, 3, 3] });
	await page.goto("/search?q=Playlist");
	await expect(page.getByRole("link", { name: /^A{400} Playlist$/ }).first()).toBeVisible();
	const overflow = await page.evaluate(() => {
		const main = document.getElementById("main")!;
		return main.scrollWidth - main.clientWidth;
	});
	expect(overflow).toBeLessThanOrEqual(1);

	const player = page.getByRole("region", { name: "Player" });
	for (let i = 0; i < 4; i++) await player.getByRole("button", { name: "Next", exact: true }).click();
	await expect(player.getByRole("link", { name: /^A{400} Track/ })).toBeVisible();
	await page.locator("body").press("f");
	const title = page.getByRole("dialog").getByRole("heading", { level: 2, name: /^A{400} Track/ });
	await expect(title).toBeVisible();
	const box = (await title.boundingBox())!;
	expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("on a phone the Overview's Now Playing card centres the song under its centred cover", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await enterDemo(page, "/");
	const cover = page.locator("#main").getByRole("link", { name: "Open now playing" });
	await expect(cover).toBeVisible();
	const centres = await cover.evaluate((link) => {
		const card = link.parentElement!;
		const c = link.getBoundingClientRect();
		// The song's name and its heart, as one line.
		const name = card.querySelector("h2")!.getBoundingClientRect();
		const heart = card.querySelector("h2")!.nextElementSibling!.getBoundingClientRect();
		return { cover: c.x + c.width / 2, line: (name.left + heart.right) / 2 };
	});
	expect(Math.abs(centres.line - centres.cover)).toBeLessThanOrEqual(4);
});

test("the playing song's number takes the accent colour, as its title does", async ({ page }) => {
	// The fake player has the playlist's first song loaded (paused), so it shows its number.
	await mockSpotify(page);
	await page.goto("/playlist/playlist0");
	const rows = page.getByRole("table").getByRole("row");
	await expect(rows.first()).toBeVisible();
	const colours = (row: number) =>
		rows.nth(row).evaluate((el) => {
			const [numberCell, titleCell] = el.querySelectorAll('[role="cell"]');
			return {
				number: getComputedStyle(numberCell.querySelector("span")!).color,
				title: getComputedStyle(titleCell.querySelector("p")!).color,
			};
		});
	const playing = await colours(0);
	const other = await colours(1);
	expect(playing.number).toBe(playing.title);
	expect(playing.number).not.toBe(other.number);
});

test("covers keep the rounding they're given, and the sheen over them follows it", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	const radius = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius);

	// Now Playing: a 2xl cover in a 2xl leaning frame, the sheen on top rounded the same.
	await page.goto("/now-playing");
	const cover = page.locator("#main").getByRole("img", { name: /cover$/ });
	await expect(cover).toBeVisible();
	const now = await cover.evaluate((img) => {
		const r = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius);
		return { cover: r(img), sheen: r(img.parentElement!.querySelector("span[aria-hidden]")!) };
	});
	expect(now.cover).toBe(16);
	expect(now.sheen).toBe(now.cover);

	// The Lyrics header's small cover: rounded-lg, not the default for its size.
	await page.goto("/lyrics");
	const art = page.locator("#main header img").first();
	await expect(art).toBeVisible();
	expect(await art.evaluate(radius)).toBe(8);

	// Search's playlist chips: round pictures in round chips.
	await page.goto("/search?q=drive");
	const chip = page.getByRole("region", { name: "In your library" }).getByRole("link", { name: "Late Night Drive" });
	await expect(chip).toBeVisible();
	const round = await chip.evaluate((link) => {
		const img = link.querySelector("img")!;
		return {
			radius: parseFloat(getComputedStyle(img).borderTopLeftRadius),
			half: img.getBoundingClientRect().width / 2,
		};
	});
	expect(round.radius).toBeGreaterThanOrEqual(round.half);
});

test("the player bar's volume slider is its own width, not the rest of the row", async ({ page }) => {
	await enterDemo(page, "/");
	const volume = page.getByRole("region", { name: "Player" }).getByRole("slider", { name: "Volume" });
	await expect(volume).toBeVisible();
	expect((await volume.boundingBox())!.width).toBe(96);
});

test("the player bar's song name is a 24 px target, clear of the artist under it (WCAG 2.5.8)", async ({ page }) => {
	await enterDemo(page, "/");
	const player = page.getByRole("region", { name: "Player" });
	const name = player.getByRole("link", { name: "Cherry Cola" });
	const artist = player.getByRole("link", { name: "The Static Atlas" });
	await expect(artist).toBeVisible();
	const [n, a] = [(await name.boundingBox())!, (await artist.boundingBox())!];
	expect(n.height).toBeGreaterThanOrEqual(24);
	expect(n.width).toBeGreaterThanOrEqual(24);
	// The artist link is smaller than 24 px: a 24 px circle on its centre must not reach the name.
	expect(a.y + a.height / 2 - 12).toBeGreaterThanOrEqual(n.y + n.height);
});
