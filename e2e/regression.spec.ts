import { expect, test, type Page } from "@playwright/test";
import { seedDemo, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * Races and slow networks: saves that outlive their page, two tabs sharing storage, the device
 * going offline, and focus while a page is still arriving.
 */

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Open a playlist from the library, then come back, so its page code is already loaded. */
async function warmUpPlaylistPage(page: Page, name: string) {
	await page.getByRole("navigation").getByRole("link", { name: "Library" }).first().click();
	await page.getByRole("main").getByRole("link", { name, exact: true }).click();
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	await page.goBack();
}

test("a slow save to Spotify isn't offered again after leaving the page and coming back", async ({ page }) => {
	const log = await mockSpotify(page, { scope: "user-top-read playlist-modify-private" });
	let slow = false;
	await page.route("https://api.spotify.com/v1/me/playlists", async (route) => {
		if (slow && route.request().method() === "POST") await pause(3_000);
		return route.fallback();
	});
	await page.goto("/streams?range=24h");
	const group = page.getByRole("group", { name: "Top songs as a playlist" });
	await expect(group).toBeVisible({ timeout: 20_000 });
	slow = true;
	await group.getByRole("button", { name: /^Save to Spotify/ }).dblclick();
	await page.getByRole("navigation").getByRole("link", { name: "Overview" }).first().click();
	await expect(page.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
	await page.goBack();
	await expect(group.getByRole("button", { name: /^Saving…/ })).toBeDisabled();
	await expect(group.getByRole("button", { name: /^Save to Spotify/ })).toBeEnabled({ timeout: 10_000 });
	expect(log.created).toHaveLength(1);
	expect(log.created[0].uris.length).toBeGreaterThan(0);
});

test("two tabs: a folder made in one survives a pin made in the other", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	for (const tab of [a, b]) {
		await seedDemo(tab);
		await tab.goto("/library");
		await expect(tab.getByRole("heading", { level: 1 })).toBeVisible();
	}
	await a.getByRole("main").getByRole("button", { name: "New folder" }).click();
	await a.getByRole("dialog", { name: "New folder" }).getByRole("textbox").fill("Made in tab A");
	await a.keyboard.press("Enter");
	await expect(a.getByRole("main").getByRole("link", { name: /Made in tab A/ })).toBeVisible();
	// The other tab shows it without a reload...
	await expect(b.getByRole("main").getByRole("link", { name: /Made in tab A/ })).toBeVisible();

	// ...and pinning a playlist there keeps it.
	const card = b.locator(".card-interactive").filter({ has: b.getByRole("link", { name: "Focus Flow", exact: true }) });
	await card.hover();
	await card.getByRole("button", { name: "More for Focus Flow" }).click();
	await b.getByRole("menuitem", { name: "Pin to sidebar" }).click();
	await expect(a.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" })).toBeVisible();
	for (const tab of [a, b]) {
		await tab.reload();
		await expect(tab.getByRole("main").getByRole("link", { name: /Made in tab A/ })).toBeVisible();
		await expect(tab.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" })).toBeVisible();
	}
});

test("two tabs: changing the theme in one doesn't get undone by the other", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	for (const tab of [a, b]) {
		await seedDemo(tab);
		await tab.goto("/settings");
		await expect(tab.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
	}
	await a.getByRole("radio", { name: /^Light/ }).click();
	await expect(a.locator("html")).toHaveAttribute("data-theme", "light");
	await expect(b.locator("html")).toHaveAttribute("data-theme", "light");
	await b.getByRole("switch", { name: "Show lyrics" }).click();
	await a.reload();
	await expect(a.locator("html")).toHaveAttribute("data-theme", "light");
});

test("two tabs: signing out in one signs out the other, whose token refresh can't sign the browser back in", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	const logs = [await mockSpotify(a), await mockSpotify(b)];
	await a.goto("/settings");
	await b.goto("/");
	await expect(b.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
	await a.getByRole("main").getByRole("button", { name: "Sign out", exact: true }).click();
	await expect(a.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
	// The other tab leaves the account too, and says why.
	await expect(b.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
	await expect(b.getByRole("alert")).toContainText("Your session ended in another Statsify tab.");
	// Nothing in it asks Spotify for anything any more, a new token least of all.
	const requests = logs[1].requests.length;
	await pause(1_500);
	expect(logs[1].requests.length).toBe(requests);
	expect(logs[1].tokenRequests).toHaveLength(0);
	expect(await b.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
	await a.reload();
	await expect(a.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
});

test("two tabs: a token refreshed in one is used by the other, which stays signed in", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	const [logA, logB] = [await mockSpotify(a), await mockSpotify(b)];
	for (const tab of [a, b]) {
		await tab.goto("/");
		await expect(tab.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
	}
	// Tab A's next request finds its token expired, so it refreshes.
	let expire = true;
	await a.route("https://api.spotify.com/v1/me/top/**", (route) => {
		if (!expire) return route.fallback();
		expire = false;
		return route.fulfill({ status: 401, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ error: { status: 401, message: "The access token expired" } }) });
	});
	await a.getByRole("navigation").getByRole("link", { name: "Top charts" }).first().click();
	await expect(a.getByRole("heading", { level: 1, name: "Top tracks" })).toBeVisible();
	await expect.poll(() => logA.tokenRequests.length).toBe(1);
	// Tab B carries on with the new token, without a refresh of its own.
	await b.getByRole("navigation").getByRole("link", { name: "Top charts" }).first().click();
	await expect(b.getByRole("heading", { level: 1, name: "Top tracks" })).toBeVisible();
	await expect.poll(() => logB.requests.at(-1)?.auth).toBe("Bearer access-2");
	expect(logB.tokenRequests).toHaveLength(0);
});

test("two tabs: a sign-in as someone else in one closes the other's song details", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	await mockSpotify(a);
	await mockSpotify(b);
	await b.goto("/streams?range=24h");
	await b.getByRole("region", { name: /your songs/i }).getByRole("button").filter({ hasText: /\w/ }).first().click();
	const details = b.getByRole("dialog");
	await expect(details.getByText("First listened", { exact: true })).toBeVisible();
	// Another account signs in in tab A: tab B's open details were about a song of the first one.
	await a.goto("/setup");
	await a.evaluate(() =>
		localStorage.setItem("ss.auth", JSON.stringify({ accessToken: "other", refreshToken: "other-r", expiresAt: Date.now() + 3_600_000, scope: "", login: "someone-else" })),
	);
	await expect(details).toBeHidden();
	await expect(b.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
});

test("two tabs: a playlist being saved from one account's stats isn't made in the account that signs in meanwhile", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	await mockSpotify(a);
	const log = await mockSpotify(b, { scope: "user-top-read playlist-modify-private" });
	let slow = false;
	await b.route("https://api.spotify.com/v1/me", async (route) => {
		if (slow) await pause(1_500);
		return route.fallback();
	});
	await b.goto("/streams?range=24h");
	const group = b.getByRole("group", { name: "Top songs as a playlist" });
	await expect(group).toBeVisible({ timeout: 20_000 });
	slow = true;
	await group.getByRole("button", { name: /^Save to Spotify/ }).click();
	await a.goto("/setup");
	await a.evaluate(() =>
		localStorage.setItem("ss.auth", JSON.stringify({ accessToken: "other", refreshToken: "other-r", expiresAt: Date.now() + 3_600_000, scope: "", login: "someone-else" })),
	);
	await pause(2_500);
	expect(log.created).toEqual([]);
});

test("Alt + arrow on a playlist inside a pinned folder doesn't move the folder", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/library");
	await expect(page.getByRole("main").getByRole("link", { name: "Focus Flow", exact: true })).toBeVisible();
	const id = (name: string) => page.getByRole("main").getByRole("link", { name, exact: true }).first().evaluate((a) => a.getAttribute("href")!.split("/")[2]);
	const [late, focus, gym] = [await id("Late Night Drive"), await id("Focus Flow"), await id("Gym Rotation")];
	await page.evaluate(
		({ late, focus, gym }) => {
			localStorage.setItem("ss.sidebar-open-folders", JSON.stringify(["f1"]));
			const shelf = { pins: [{ kind: "folder", id: "f1" }, { kind: "playlist", id: gym }], folders: [{ id: "f1", name: "Evenings", playlists: [late, focus] }], labels: {} };
			localStorage.setItem("ss.playlist-shelf", JSON.stringify({ state: { byAccount: { demo: shelf } }, version: 1 }));
		},
		{ late, focus, gym },
	);
	await page.reload();
	const pins = page.getByRole("list", { name: "Pinned" }).locator(":scope > li");
	await expect(pins).toHaveCount(2);
	await expect(pins.first()).toContainText("Evenings");
	await page.getByRole("list", { name: "Evenings" }).getByRole("link").first().focus();
	await page.keyboard.press("Alt+ArrowDown");
	await page.waitForTimeout(300);
	await expect(pins.first()).toContainText("Evenings");
	// The folder's own row still moves.
	await page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Evenings" }).focus();
	await page.keyboard.press("Alt+ArrowDown");
	await expect(pins.last()).toContainText("Evenings");
});

test("the demo keeps working when the device goes offline", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await warmUpPlaylistPage(page, "Late Night Drive");
	await page.context().setOffline(true);
	await page.getByRole("main").getByRole("link", { name: "Focus Flow", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();
	await expect(page.getByRole("main").getByRole("row").first()).toBeVisible();
	await page.context().setOffline(false);
	expect(errors).toEqual([]);
});

test("a page that couldn't load while offline says so, and loads by itself when the connection is back", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page);
	let offline = false;
	await page.route("https://api.spotify.com/**", (route) => (offline ? route.abort("internetdisconnected") : route.fallback()));
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await warmUpPlaylistPage(page, "Playlist 1");
	offline = true;
	await page.context().setOffline(true);
	await page.getByRole("main").getByRole("link", { name: "Playlist 2", exact: true }).click();
	// Says so, instead of a skeleton waiting for the network.
	await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toBeVisible({ timeout: 20_000 });
	offline = false;
	await page.context().setOffline(false);
	await expect(page.getByRole("heading", { level: 1, name: "Playlist 2" })).toBeVisible();
	await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("pressing F quickly never leaves the window full screen with the player closed", async ({ page, isMobile }) => {
	test.skip(isMobile, "Keyboard shortcuts are for physical keyboards");
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	const windowFullscreen = () => page.evaluate(() => document.fullscreenElement !== null);
	const player = page.getByRole("dialog", { name: /^Full-screen/ });
	// Open and close before the window has finished going full screen.
	await page.locator("body").press("f");
	await page.keyboard.press("f");
	await expect(player).toHaveCount(0);
	await expect.poll(windowFullscreen).toBe(false);
	// Open, then close and open again quickly: open, and full screen.
	await page.keyboard.press("f");
	await expect(player).toBeVisible();
	await expect.poll(windowFullscreen).toBe(true);
	await page.keyboard.press("f");
	await page.keyboard.press("f");
	await expect(player).toBeVisible();
	await page.waitForTimeout(500);
	expect(await windowFullscreen()).toBe(true);
	await page.keyboard.press("Escape");
	await expect(player).toHaveCount(0);
	await expect.poll(windowFullscreen).toBe(false);
	expect(errors).toEqual([]);
});

test("holding a shortcut key acts once, not on every repeat", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	const bar = page.getByRole("region", { name: "Player" });
	const shuffle = bar.getByRole("button", { name: "Shuffle" });
	await expect(shuffle).toHaveAttribute("aria-pressed", "false");
	// A held key: the first keydown, then repeats (an even number, so acting on each would undo it).
	await page.locator("body").focus();
	for (let i = 0; i < 4; i++) await page.keyboard.down("s");
	await page.keyboard.up("s");
	await expect(shuffle).toHaveAttribute("aria-pressed", "true");
	await page.waitForTimeout(700);
	await expect(shuffle).toHaveAttribute("aria-pressed", "true");

	for (let i = 0; i < 4; i++) await page.keyboard.down(" ");
	await page.keyboard.up(" ");
	await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	await page.waitForTimeout(700);
	await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

	// F held: the full-screen player opens and stays open (repeats would close and reopen it).
	for (let i = 0; i < 4; i++) await page.keyboard.down("f");
	await page.keyboard.up("f");
	const player = page.getByRole("dialog", { name: /^Full-screen/ });
	await expect(player).toBeVisible();
	await page.waitForTimeout(500);
	await expect(player).toBeVisible();
	// And held again inside it, it closes once.
	for (let i = 0; i < 4; i++) await page.keyboard.down("f");
	await page.keyboard.up("f");
	await page.waitForTimeout(500);
	await expect(player).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("a seek set without a pointer or keys (as a screen reader does) is sent, and the bar keeps moving", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/now-playing");
	const main = page.locator("#main");
	const seek = main.getByRole("slider", { name: "Seek" });
	await expect(seek).toBeVisible();
	// fill() sets the value and fires input and change, with no pointer or key events.
	await seek.fill("100000");
	await main.getByRole("button", { name: "Play", exact: true }).click();
	await expect(main.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	// Playing on from 1:40, where the seek went, rather than stuck on it.
	await expect.poll(async () => Number(await seek.inputValue()), { timeout: 8_000 }).toBeGreaterThan(101_000);
	expect(Number(await seek.inputValue())).toBeLessThan(110_000);
});

test("a token refresh lost on a dropped connection doesn't freeze the app", async ({ page }) => {
	// A fake clock (time still flows) skips the 20 s the app gives a token request to answer.
	await page.clock.install();
	await mockSpotify(page, { expired: true });
	let refreshes = 0;
	await page.route("https://accounts.spotify.com/api/token", async (route) => {
		// The first refresh never gets an answer; the next one does.
		if (refreshes++ === 0) return;
		await route.fallback();
	});
	await page.goto("/");
	await expect.poll(() => refreshes).toBe(1);
	await page.clock.fastForward(20_000);
	await expect(page.getByRole("table", { name: "Top tracks this month" })).toBeVisible({ timeout: 15_000 });
	expect(refreshes).toBe(2);
});

test("search opened while the next page is still downloading keeps the focus", async ({ page, isMobile }) => {
	test.skip(isMobile, "Keyboard shortcuts are for physical keyboards");
	await seedDemo(page);
	// A slow connection: the Top page's code takes a while to arrive.
	await page.route(/\/assets\/Top-[\w-]+\.js$/, async (route) => {
		await pause(1_500);
		await route.fallback();
	});
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await page.locator("body").press("g");
	await page.locator("body").press("t");
	await page.locator("body").press("/");
	await expect(page.locator("#global-search")).toBeFocused();
	await expect(page.getByRole("heading", { level: 1, name: "Your top tracks" })).toBeVisible();
	await page.keyboard.type("dream");
	await expect(page.locator("#global-search")).toBeFocused();
	await expect(page.locator("#global-search")).toHaveValue("dream");
});

test("page code arrives ahead of the click: likely pages while idle, others on hover, each once", async ({ page }) => {
	const errors = trackErrors(page);
	// Chunks are named after their module plus an 8-character hash: /assets/Recent-a1b2c3d4.js. The
	// whole name counts, so two icons sharing a prefix (mic-signal, mic-vocal) aren't one chunk.
	const fetched: string[] = [];
	page.on("request", (request) => {
		const chunk = /\/assets\/([\w.-]+?)-[\w-]{8}\.js$/.exec(request.url())?.[1];
		if (chunk) fetched.push(chunk);
	});
	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	// Idle after start-up: the pages people usually open next.
	await expect.poll(() => fetched, { timeout: 15_000 }).toEqual(expect.arrayContaining(["Top", "Library", "Search", "NowPlaying", "Streams", "Insights"]));
	expect(fetched).not.toContain("Recent");

	const nav = page.getByRole("navigation", { name: "Main" });
	await nav.getByRole("link", { name: "Recently played" }).hover();
	await expect.poll(() => fetched).toContain("Recent");
	await nav.getByRole("link", { name: "Recently played" }).click();
	await expect(page.getByRole("heading", { level: 1, name: /recently played/i })).toBeVisible();
	// Keyboard focus counts as intent too.
	await nav.getByRole("link", { name: "Import history" }).focus();
	await expect.poll(() => fetched).toContain("Import");
	// Back and forth between pages already here asks for nothing again.
	await nav.getByRole("link", { name: "Insights" }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
	await nav.getByRole("link", { name: "Overview" }).click();
	await nav.getByRole("link", { name: "Insights" }).hover();
	await page.waitForTimeout(300);
	expect(fetched.filter((name, i) => fetched.indexOf(name) !== i)).toEqual([]);
	expect(errors).toEqual([]);
});
