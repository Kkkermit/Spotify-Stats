import { expect, test, type Locator, type Page } from "@playwright/test";
import { desktopOnlyUnlessAllSizes, noSeriousA11y, seedDemo, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** Liking songs (Liked Songs): demo mode and the signed-in fake. */

desktopOnlyUnlessAllSizes();

const ALL_SCOPES = "user-library-read user-library-modify user-top-read";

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

	test("a sign-in from before liking was possible asks to sign in again, and sends nothing", async ({ page }) => {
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
		expect(log.requests.filter((r) => r.method !== "GET")).toEqual([]);
	});

	test("when Spotify says the permission is missing, the same choice appears", async ({ page }) => {
		await mockSpotify(page, { noLibraryScope: true });
		await page.goto("/now-playing");
		const heart = heartIn(page.locator("#main"));
		expect(await pressed(heart)).toBe(true);
		await heart.click();
		await expect(page.getByRole("dialog", { name: "Allow Statsify to like songs" })).toBeVisible();
		await expect(heart).toHaveAttribute("aria-pressed", "true");
	});
});
