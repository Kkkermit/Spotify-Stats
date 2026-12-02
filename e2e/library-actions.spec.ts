import { expect, test, type Locator, type Page } from "@playwright/test";
import { desktopOnlyUnlessAllSizes, noSeriousA11y, seedDemo, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** Liking songs (Liked Songs) and adding them to playlists: demo mode and the signed-in fake. */

desktopOnlyUnlessAllSizes();

const ALL_SCOPES = "user-library-read user-library-modify playlist-modify-private playlist-modify-public user-top-read";

const heartIn = (scope: Page | Locator) => scope.getByRole("button", { name: "Like", exact: true });
const playerHeart = (page: Page) => heartIn(page.getByRole("region", { name: "Player" }));

/** Whether the heart is on, once Spotify has said. */
async function pressed(heart: Locator): Promise<boolean> {
	await expect(heart).toBeVisible();
	await expect(heart).not.toHaveAttribute("aria-busy", "true");
	return (await heart.getAttribute("aria-pressed")) === "true";
}

/** The count of the Library's Liked songs list ("420 songs"). */
async function likedCount(page: Page): Promise<number> {
	const status = page.getByRole("status").filter({ hasText: /^[\d,]+ songs$/ });
	await expect(status).toBeVisible({ timeout: 20_000 });
	return Number((await status.innerText()).replace(/\D/g, ""));
}

const likedStatus = (page: Page, n: number) =>
	expect(page.getByRole("status").filter({ hasText: /^[\d,]+ songs$/ })).toHaveText(
		`${n.toLocaleString("en-US")} songs`,
	);

test.describe("liking songs (demo)", () => {
	test("the heart in the player bar likes and unlikes the playing song, and Liked songs follows", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/library?tab=liked");
		const count = await likedCount(page);
		const heart = playerHeart(page);
		const was = await pressed(heart);

		await heart.click();
		await expect(heart).toHaveAttribute("aria-pressed", String(!was));
		await expect(page.getByText(was ? "Removed from Liked Songs" : "Saved to Liked Songs")).toBeVisible();
		await likedStatus(page, was ? count - 1 : count + 1);

		// By keyboard too, and back to where it started.
		await heart.focus();
		await page.keyboard.press("Enter");
		await expect(heart).toHaveAttribute("aria-pressed", String(was));
		await likedStatus(page, count);
		expect(errors).toEqual([]);
	});

	test("a song's ⋯ menu saves it to Liked Songs or removes it, checking only when opened", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/top/tracks");
		const more = page.getByRole("button", { name: /^More options for/ }).first();
		await more.click();
		const item = page.getByRole("menuitem", { name: /^(Save to|Remove from) Liked Songs$/ });
		await expect(item).toBeEnabled();
		const saving = (await item.innerText()).startsWith("Save");
		await expect(page.getByRole("menuitem", { name: "Add to playlist…" })).toBeVisible();
		await item.click();
		await expect(page.getByText(saving ? "Saved to Liked Songs" : "Removed from Liked Songs")).toBeVisible();
		await expect(more).toBeFocused();

		// The answer is remembered: the menu knows straight away next time.
		await more.click();
		await expect(
			page.getByRole("menuitem", { name: saving ? "Remove from Liked Songs" : "Save to Liked Songs" }),
		).toBeEnabled();
		await page.keyboard.press("Escape");
	});

	test("removing a song from the Liked songs list keeps the keyboard in the list", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library?tab=liked");
		const count = await likedCount(page);
		const first = page
			.getByRole("table", { name: "Liked songs" })
			.getByRole("button", { name: /^More options for/ })
			.first();
		const name = ((await first.getAttribute("aria-label")) ?? "").replace("More options for ", "");
		await first.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Remove from Liked Songs" }).click();
		await likedStatus(page, count - 1);
		await expect(
			page
				.getByRole("table", { name: "Liked songs" })
				.getByRole("button", { name: `More options for ${name}`, exact: true }),
		).toHaveCount(0);
		await expect(page.locator(":focus")).toHaveAttribute("aria-label", /^More options for /);
	});
});

test.describe("adding to playlists (demo)", () => {
	test("from Now Playing: only your playlists, a filter, then Open; a second add is caught", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/now-playing");
		const song = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
		await page.getByRole("button", { name: "Add to playlist" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to playlist" });
		await expect(dialog).toBeVisible();
		const list = dialog.getByRole("list", { name: "Your playlists" });
		await expect(list.getByRole("button", { name: /^Focus Flow/ })).toBeVisible();
		await noSeriousA11y(page, "add to playlist dialog");
		// Your own playlists (collaborative ones too); not the ones others made.
		await expect(list.getByRole("button", { name: /^Dance Floor Fillers.*Collaborative/ })).toBeVisible();
		await expect(list.getByRole("button", { name: /^Deep Cuts/ })).toHaveCount(0);
		await expect(list.getByRole("button", { name: /^Discover Mix/ })).toHaveCount(0);

		await dialog.getByRole("searchbox", { name: "Filter your playlists" }).fill("focus");
		await expect(list.getByRole("button")).toHaveCount(1);
		await list.getByRole("button", { name: /^Focus Flow/ }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByText("Added to “Focus Flow”")).toBeVisible();
		await page.getByRole("button", { name: "Open", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();
		await page.getByRole("searchbox", { name: "Search this playlist" }).fill(song);
		await expect(
			page
				.getByRole("table")
				.getByRole("button", { name: `More options for ${song}`, exact: true })
				.last(),
		).toBeVisible();

		// The playlist's songs are loaded now, so adding the song again asks first.
		await page.goBack();
		await page.getByRole("button", { name: "Add to playlist" }).click();
		const again = list.getByRole("button", { name: /^Focus Flow.*Has this song$/ });
		await again.click();
		const question = dialog.getByRole("group", { name: /Already added/ });
		await expect(question).toContainText(`“${song}” is already in “Focus Flow”`);
		await noSeriousA11y(page, "duplicate question");
		await expect(question.getByRole("button", { name: "Don't add" })).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(again).toBeFocused();
		await again.click();
		await question.getByRole("button", { name: "Add anyway" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByText("Added to “Focus Flow”")).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("opening Add to playlist puts the cursor in the filter, ready to type", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		// Your playlists are known (the Library has loaded them), so the filter is there as it opens.
		await page.goto("/library");
		await expect(page.getByRole("link", { name: "Focus Flow", exact: true })).toBeVisible();
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Now playing" }).click();
		await page.getByRole("button", { name: "Add to playlist" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to playlist" });
		await expect(dialog.getByRole("searchbox", { name: "Filter your playlists" })).toBeFocused();
		await page.keyboard.type("focus");
		await expect(dialog.getByRole("list", { name: "Your playlists" }).getByRole("button")).toHaveCount(1);
	});

	test("the filter spans the dialog, and the list fades at the edge where more playlists are", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/now-playing");
		await page.getByRole("button", { name: "Add to playlist" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to playlist" });
		const list = dialog.getByRole("list", { name: "Your playlists" });
		await expect(list.getByRole("button", { name: /^Focus Flow/ })).toBeVisible();
		// As wide as the rows under it, not a fixed 20rem with a gap beside it.
		const filter = dialog.getByRole("searchbox", { name: "Filter your playlists" });
		const [box, rows] = [(await filter.locator("..").boundingBox())!, (await dialog.getByRole("button", { name: "New playlist" }).boundingBox())!];
		expect(Math.abs(box.width - rows.width)).toBeLessThanOrEqual(20);
		// More below: the bottom edge fades, so the list doesn't look like it ends there.
		const more = () => list.evaluate((el) => (el as HTMLElement).dataset.moreY ?? "none");
		await expect.poll(more).toBe("end");
		await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
		await expect.poll(more).toBe("start");
		// A row brought into view (as WebKit does for the row Tab reaches: the nearest edge, where
		// Chromium centres it) stops clear of the faded edge.
		await list.evaluate((el) => el.scrollTo({ top: 0 }));
		const seventh = list.getByRole("button").nth(6);
		await seventh.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
		const [row, edge] = [(await seventh.boundingBox())!, (await list.boundingBox())!];
		expect(row.y + row.height).toBeLessThanOrEqual(edge.y + edge.height - 40);
	});

	test("a new playlist needs a name, then starts with the song, private [all sizes]", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/now-playing");
		const song = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
		await page.getByRole("button", { name: "Add to playlist" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to playlist" });
		await dialog.getByRole("button", { name: "New playlist" }).click();
		const name = dialog.getByRole("textbox", { name: "Name of the new playlist" });
		await expect(name).toBeFocused();
		await expect(name).toHaveValue(song.slice(0, 100));
		await name.fill("   ");
		await dialog.getByRole("button", { name: "Create" }).click();
		await expect(dialog.getByText("Give the playlist a name.")).toBeVisible();
		await expect(name).toHaveAttribute("aria-invalid", "true");
		await expect(name).toHaveAccessibleDescription("Give the playlist a name.");
		await expect(name).toBeFocused();
		await noSeriousA11y(page, "new playlist form error");
		// The dialog fits the screen, whatever its size.
		const box = (await dialog.boundingBox())!;
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);

		await name.fill("Road trip");
		await page.keyboard.press("Enter");
		await expect(dialog).toBeHidden();
		await expect(page.getByText("Added to “Road trip”")).toBeVisible();
		await page.getByRole("button", { name: "Open", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Road trip" })).toBeVisible();
		// Exactly: on a phone the "New private playlist, with …" toast is still showing.
		await expect(page.getByText("Private playlist", { exact: true })).toBeVisible();
		await expect(page.getByRole("status").filter({ hasText: /tracks$/ })).toHaveText("1 tracks");
	});
});

test.describe("signed in", () => {
	test("the heart asks Spotify once for the playing song; liking sends its URI; rows don't ask", async ({ page }) => {
		const log = await mockSpotify(page, { scope: ALL_SCOPES });
		await page.goto("/library?tab=liked");
		expect(await likedCount(page)).toBe(120);
		const heart = playerHeart(page);
		expect(await pressed(heart)).toBe(true);
		const checks = () => log.requests.filter((r) => r.method === "GET" && r.path.startsWith("/me/library/contains"));
		// One check, for the playing song only: 120 rows on screen ask nothing.
		expect(checks().map((r) => new URL(r.path, "https://x").searchParams.get("uris"))).toEqual([
			"spotify:track:track0",
		]);

		await heart.click();
		await expect(heart).toHaveAttribute("aria-pressed", "false");
		await likedStatus(page, 119);
		await heart.click();
		await expect(heart).toHaveAttribute("aria-pressed", "true");
		await likedStatus(page, 120);
		expect(log.library).toEqual([
			{ method: "DELETE", uris: ["spotify:track:track0"] },
			{ method: "PUT", uris: ["spotify:track:track0"] },
		]);

		// A row's menu asks about that song when it opens.
		const more = page
			.getByRole("table", { name: "Liked songs" })
			.getByRole("button", { name: "More options for Track 5", exact: true });
		await more.click();
		await expect(page.getByRole("menuitem", { name: "Remove from Liked Songs" })).toBeEnabled();
		expect(checks().map((r) => new URL(r.path, "https://x").searchParams.get("uris"))).toEqual([
			"spotify:track:track0",
			"spotify:track:track4",
		]);
	});

	test("when Spotify refuses, the heart goes back and says so", async ({ page }) => {
		await mockSpotify(page, { scope: ALL_SCOPES });
		await page.route("https://api.spotify.com/v1/me/library?**", (route) =>
			route.request().method() === "DELETE"
				? route.fulfill({
						status: 500,
						contentType: "application/json",
						headers: { "access-control-allow-origin": "*" },
						body: JSON.stringify({ error: { status: 500, message: "Something broke" } }),
					})
				: route.fallback(),
		);
		await page.goto("/");
		const heart = playerHeart(page);
		expect(await pressed(heart)).toBe(true);
		await heart.click();
		await expect(page.getByText("Couldn't remove from Liked Songs")).toBeVisible();
		await expect(heart).toHaveAttribute("aria-pressed", "true");
	});

	test("adding offers your own and collaborative playlists, and sends the song", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, { scope: ALL_SCOPES, sharedPlaylists: true });
		await page.goto("/now-playing");
		await page.getByRole("button", { name: "Add to playlist" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to playlist" });
		const list = dialog.getByRole("list", { name: "Your playlists" });
		await expect(list.getByRole("button", { name: /^Shared Playlist.*Collaborative/ })).toBeVisible();
		await expect(list.getByRole("button", { name: /^Their Playlist/ })).toHaveCount(0);
		await expect(list.getByRole("button")).toHaveCount(5);
		await list.getByRole("button", { name: /^Playlist 2/ }).click();
		await expect(page.getByText("Added to “Playlist 2”")).toBeVisible();
		expect(log.added).toEqual([{ playlist: "playlist1", uris: ["spotify:track:track0"] }]);

		await page.getByRole("button", { name: "Add to playlist" }).click();
		await dialog.getByRole("button", { name: "New playlist" }).click();
		await dialog.getByRole("textbox", { name: "Name of the new playlist" }).fill("Saved for later");
		await dialog.getByRole("button", { name: "Create" }).click();
		await expect(page.getByText("Added to “Saved for later”")).toBeVisible();
		expect(log.created).toEqual([
			{ id: "made1", name: "Saved for later", description: "", public: false, uris: ["spotify:track:track0"] },
		]);
		expect(errors).toEqual([]);
	});

	test("an add still on its way when the dialog closes neither closes the next one nor fails unseen", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, { scope: ALL_SCOPES });
		let answer: "slow" | "fail" = "slow";
		await page.route(/\/v1\/playlists\/[^/]+\/items$/, async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			await new Promise((resolve) => setTimeout(resolve, 1_500));
			if (answer === "fail") return route.fulfill({ status: 500, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ error: { status: 500, message: "Something broke" } }) });
			return route.fallback();
		});
		await page.goto("/now-playing");
		const dialog = page.getByRole("dialog", { name: "Add to playlist" });
		const list = dialog.getByRole("list", { name: "Your playlists" });
		await page.getByRole("button", { name: "Add to playlist" }).click();
		await list.getByRole("button", { name: /^Playlist 2/ }).click();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		// Opened again before Spotify answered the first add: that answer leaves this one open.
		await page.getByRole("button", { name: "Add to playlist" }).click();
		await expect(page.getByText("Added to “Playlist 2”")).toBeVisible();
		await expect(dialog).toBeVisible();
		expect(log.added).toEqual([{ playlist: "playlist1", uris: ["spotify:track:track0"] }]);

		// A failure after closing is said in a message, not in a dialog that's gone.
		answer = "fail";
		await list.getByRole("button", { name: /^Playlist 3/ }).click();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(page.getByText("Couldn't add the song to “Playlist 3”.")).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("a sign-in from before these features asks to sign in again, and sends nothing", async ({ page }) => {
		const log = await mockSpotify(page, { scope: "user-library-read user-top-read playlist-modify-private" });
		await page.goto("/now-playing");
		const heart = heartIn(page.locator("#main"));
		expect(await pressed(heart)).toBe(true);
		await heart.click();
		const like = page.getByRole("dialog", { name: "Allow Statsify to like songs" });
		await expect(like).toBeVisible();
		await noSeriousA11y(page, "permission dialog");
		await like.getByRole("button", { name: "Not now" }).click();
		await expect(like).toBeHidden();
		await expect(heart).toBeFocused();
		await expect(heart).toHaveAttribute("aria-pressed", "true");

		await page.getByRole("button", { name: "Add to playlist" }).click();
		const add = page.getByRole("dialog", { name: "Allow Statsify to add to your playlists" });
		await expect(add.getByRole("button", { name: "Sign in again" })).toBeVisible();
		await expect(page.getByRole("dialog", { name: "Add to playlist" })).toBeHidden();
		await add.getByRole("button", { name: "Not now" }).click();
		expect(log.requests.filter((r) => r.method !== "GET")).toEqual([]);
	});

	test("when Spotify says the permission is missing, the same choice appears", async ({ page }) => {
		await mockSpotify(page, { noLibraryScope: true, noPlaylistScope: true });
		await page.goto("/now-playing");
		const heart = heartIn(page.locator("#main"));
		expect(await pressed(heart)).toBe(true);
		await heart.click();
		await expect(page.getByRole("dialog", { name: "Allow Statsify to like songs" })).toBeVisible();
		await expect(heart).toHaveAttribute("aria-pressed", "true");
		await page.keyboard.press("Escape");

		await page.getByRole("button", { name: "Add to playlist" }).click();
		await page
			.getByRole("dialog", { name: "Add to playlist" })
			.getByRole("list", { name: "Your playlists" })
			.getByRole("button")
			.first()
			.click();
		await expect(page.getByRole("dialog", { name: "Allow Statsify to add to your playlists" })).toBeVisible();
		await expect(page.getByRole("dialog", { name: "Add to playlist" })).toBeHidden();
	});
});
