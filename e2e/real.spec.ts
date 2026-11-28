import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";

/**
 * Signed-in (real API) code path against a fake Spotify: empty accounts, failures, auth edge
 * cases, hostile data and large libraries. Runs on the desktop project unless noted.
 */

// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring here
test.beforeEach(({}, info) => {
	if (info.project.name !== "desktop" && !info.title.includes("[all sizes]")) test.skip();
});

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

test.describe("signed in", () => {
	test("overview, charts, library and playlist use real API shapes", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
		await expect(page.getByRole("table", { name: "Top tracks this month" }).getByRole("row").first()).toContainText("Track 1");
		expect(log.requests.every((r) => r.auth === "Bearer access-0")).toBe(true);

		await page.goto("/library");
		await page.getByRole("link", { name: "Playlist 3" }).click();
		await expect(page.getByText("140 tracks").first()).toBeVisible();
		await expect(page.getByRole("row").first()).toBeVisible();
		await page.goto("/top/genres");
		await expect(page.getByRole("region", { name: "Genres" })).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("artist pages list albums and singles within Spotify's page-size limit", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page);
		await page.goto("/artist/artist0");
		const albums = page.getByRole("region", { name: /Albums and singles/i });
		await expect(albums.getByRole("link").first()).toBeVisible();
		await expect(page.getByText(/invalid limit/i)).toHaveCount(0);
		const asked = log.requests.filter((r) => r.path.startsWith("/artists/artist0/albums"));
		expect(asked.length).toBeGreaterThan(0);
		expect(asked.every((r) => Number(new URL(r.path, "http://x").searchParams.get("limit")) <= 10)).toBe(true);
		expect(errors).toEqual([]);
	});

	test("falls back to the legacy playlist tracks endpoint", async ({ page }) => {
		const log = await mockSpotify(page, { legacyPlaylistEndpoint: true });
		await page.goto("/playlist/playlist1");
		await expect(page.getByRole("row").first()).toBeVisible();
		await expect(page.getByRole("status").filter({ hasText: /^60 tracks$/ })).toBeVisible();
		expect(log.requests.some((r) => r.path.includes("/playlists/playlist1/tracks"))).toBe(true);
	});

	test("a brand-new account sees helpful empty states everywhere [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { empty: true });
		const checks: [string, RegExp][] = [
			["/", /nothing playing|not enough listening|no plays yet/i],
			["/top/tracks", /not enough listening/i],
			["/top/artists", /no top artists/i],
			["/top/albums", /no top albums/i],
			["/top/genres", /no genre data|not enough/i],
			["/recent", /nothing played yet/i],
			["/library", /no playlists yet/i],
			["/library?tab=liked", /no liked songs/i],
			["/library?tab=albums", /no saved albums/i],
			["/library?tab=artists", /not following any artists/i],
			["/insights", /not enough listening|nothing/i],
			["/search?q=zzz", /no results/i],
			["/now-playing", /nothing is playing/i],
		];
		for (const [path, text] of checks) {
			await page.goto(path);
			await expect(page.getByText(text).first(), path).toBeVisible();
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
			expect(overflow, `${path} overflow`).toBeLessThanOrEqual(1);
		}
		await noSeriousA11y(page, "empty now playing");
		expect(errors).toEqual([]);
	});

	test("server errors show a retryable error state", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { fail: { "/me/top/tracks": 500 } });
		await page.goto("/top/tracks");
		const alert = page.getByRole("alert").filter({ hasText: /spotify had a problem/i });
		await expect(alert).toBeVisible({ timeout: 20_000 });
		await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
		await noSeriousA11y(page, "error state");
		expect(errors).toEqual([]);
	});

	test("rate limiting is retried transparently", async ({ page }) => {
		const log = await mockSpotify(page, { rateLimit: { "/me/top/artists": 2 } });
		await page.goto("/top/artists");
		await expect(page.locator("#main").getByRole("link", { name: "Artist 1", exact: true })).toBeVisible({ timeout: 15_000 });
		expect(log.requests.filter((r) => r.path.startsWith("/me/top/artists")).length).toBeGreaterThanOrEqual(3);
	});

	test("offline shows an offline message, not a crash", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { offline: true });
		await page.goto("/top/tracks");
		await expect(page.getByText(/you're offline/i).first()).toBeVisible({ timeout: 20_000 });
		expect(errors).toEqual([]);
	});

	test("an expired token is refreshed before use", async ({ page }) => {
		const log = await mockSpotify(page, { expired: true });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
		expect(log.tokenRequests[0]?.get("grant_type")).toBe("refresh_token");
		expect(log.tokenRequests[0]?.get("client_id")).toBe(CLIENT_ID);
		expect(log.requests.some((r) => r.auth === "Bearer access-0")).toBe(false);
		const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("ss.auth") ?? "{}"));
		expect(stored.refreshToken).toBe("refresh-2");
	});

	test("a revoked session signs out with an explanation", async ({ page }) => {
		await mockSpotify(page, { expired: true, refresh: "revoked" });
		await page.goto("/insights");
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible();
		await expect(page.getByText(/session expired/i)).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
	});

	test("playback without Premium explains why", async ({ page }) => {
		await mockSpotify(page, { premium: false });
		await page.goto("/now-playing");
		await page.locator("#main").getByRole("button", { name: "Play", exact: true }).click();
		await expect(page.getByText(/needs spotify premium/i)).toBeVisible();
	});

	test("with no active device, playback picks an available one", async ({ page }) => {
		const log = await mockSpotify(page, { devices: [{ id: "d9", name: "Kitchen Speaker", type: "Speaker", is_active: false }] });
		await page.goto("/top/tracks");
		await page.getByRole("button", { name: "Play all" }).click();
		await expect.poll(() => log.playBodies.length).toBeGreaterThan(0);
		expect(log.requests.some((r) => r.method === "PUT" && r.path === "/me/player")).toBe(true);
		await expect(page.getByText(/no active spotify device/i)).toHaveCount(0);
	});

	test("with no devices at all, the user is told how to fix it", async ({ page }) => {
		await mockSpotify(page, { devices: [] });
		await page.goto("/top/tracks");
		await page.getByRole("button", { name: "Play all" }).click();
		await expect(page.getByText(/no active spotify device/i)).toBeVisible();
		await expect(page.getByRole("button", { name: "Open Spotify" })).toBeVisible();
	});

	test("playlists you can't access explain Spotify's restriction", async ({ page }) => {
		await mockSpotify(page, { fail: { "/playlists/playlist2/items": 403 } });
		await page.goto("/playlist/playlist2");
		await expect(page.getByText(/spotify didn't allow this/i)).toBeVisible();
	});

	test("unknown ids show not-found states", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page);
		for (const path of ["/playlist/does-not-exist", "/artist/nope", "/album/nope"]) {
			await page.goto(path);
			await expect(page.getByRole("heading", { name: "Not found" }), path).toBeVisible();
		}
		expect(errors).toEqual([]);
	});
});

test.describe("hostile data", () => {
	test("names, descriptions and links can't inject script or break layout", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { hostile: true });
		const opened: string[] = [];
		await page.exposeFunction("__recordOpen", (u: string) => opened.push(u));
		await page.addInitScript(() => {
			const orig = window.open.bind(window);
			window.open = (url?: string | URL, ...rest: unknown[]) => {
				(window as unknown as { __recordOpen: (u: string) => void }).__recordOpen(String(url));
				return url && String(url).startsWith("javascript:") ? null : orig(url as string, ...(rest as [string?, string?]));
			};
		});
		for (const path of ["/", "/top/tracks", "/top/artists", "/library", "/playlist/playlist0", "/artist/artist0", "/search?q=track"]) {
			await page.goto(path);
			await page.waitForLoadState("networkidle");
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
			expect(overflow, `${path} overflow`).toBeLessThanOrEqual(1);
		}
		await page.goto("/top/tracks");
		await page.getByRole("button", { name: /more options for/i }).first().click();
		await page.getByRole("menuitem", { name: "Open in Spotify" }).click();
		await page.waitForTimeout(300);
		expect(opened.filter((u) => u.startsWith("javascript:"))).toEqual([]);
		expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
		expect(errors).toEqual([]);
	});
});

test.describe("sign-in callback", () => {
	test("denied consent, forged state and injected text show safe, clear errors", async ({ page }) => {
		await page.addInitScript(() => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v".repeat(64), state: "s1", redirectUri: "http://127.0.0.1:4173/callback", createdAt: Date.now() }));
		});
		await page.goto("/callback?error=access_denied&state=s1");
		await expect(page.getByRole("heading", { name: /sign-in didn't finish/i })).toBeVisible();
		await expect(page.getByText(/cancelled/i)).toBeVisible();
		await page.goto("/callback?code=abc&state=forged");
		await expect(page.getByText(/invalid or has expired/i)).toBeVisible();
		await expect(page.getByRole("link", { name: "Back to start" })).toBeVisible();
		await page.goto("/callback?error=Your%20account%20is%20locked.%20Call%20+1-555-0100");
		await expect(page.getByText(/invalid or has expired/i)).toBeVisible();
		await expect(page.getByText(/555-0100/)).toHaveCount(0);
	});

	test("a valid callback exchanges the code with PKCE and signs in", async ({ page }) => {
		const tokenBodies: URLSearchParams[] = [];
		await page.route("https://accounts.spotify.com/api/token", (route) => {
			tokenBodies.push(new URLSearchParams(route.request().postData() ?? ""));
			return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ access_token: "A1", refresh_token: "R1", expires_in: 3600 }) });
		});
		await page.route("https://api.spotify.com/v1/**", (route) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ id: "me", display_name: "New User", items: [] }) }));
		await page.addInitScript((clientId) => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { clientId }, version: 1 }));
			localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v".repeat(64), state: "good-state", redirectUri: "http://127.0.0.1:4173/callback", createdAt: Date.now() }));
		}, CLIENT_ID);
		await page.goto("/callback?code=the-code&state=good-state");
		await expect(page).toHaveURL(/127\.0\.0\.1:4173\/$/);
		expect(tokenBodies[0].get("code_verifier")).toBe("v".repeat(64));
		expect(tokenBodies[0].get("code")).toBe("the-code");
		// Refreshing the callback URL can't replay the code.
		await page.goto("/callback?code=the-code&state=good-state");
		await expect(page.getByText(/invalid or has expired/i)).toBeVisible();
	});
});

test.describe("resilience", () => {
	test("corrupted local storage doesn't crash the app", async ({ page }) => {
		const errors = trackErrors(page);
		await page.addInitScript(() => {
			localStorage.setItem("ss.settings", "{not json");
			localStorage.setItem("ss.auth", "garbage");
			localStorage.setItem("ss.demo", "maybe");
		});
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("nonsense setting values fall back to safe defaults", async ({ page }) => {
		const errors = trackErrors(page);
		await page.addInitScript(() => {
			localStorage.setItem("ss.demo", "true");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { theme: "hacker", accent: 42, transparency: "yes", transparencyLevel: "lots", motion: null, previewVolume: 99, defaultRange: "forever" }, version: 1 }));
		});
		await page.goto("/top/tracks");
		await expect(page.getByRole("heading", { level: 1, name: /top tracks/i })).toBeVisible();
		const html = page.locator("html");
		await expect(html).toHaveAttribute("data-theme", "midnight");
		await expect(html).toHaveAttribute("data-accent", "lime");
		const alpha = await page.evaluate(() => document.documentElement.style.getPropertyValue("--bg-alpha"));
		expect(Number.isFinite(Number(alpha))).toBe(true);
		await page.goto("/settings");
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("a page that fails to load shows a recoverable error screen", async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
		await page.route(/\/assets\/Insights-.*\.js$/, (route) => route.abort());
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.getByRole("link", { name: "Insights" }).first().click();
		await expect(page.getByRole("heading", { name: /couldn't load|something went wrong/i })).toBeVisible();
		await expect(page.getByRole("button", { name: /reload/i })).toBeVisible();
	});
});

test.describe("stress", () => {
	test("a 10,000-track playlist loads, scrolls, searches and sorts", async ({ page }) => {
		test.setTimeout(120_000);
		const errors = trackErrors(page);
		await mockSpotify(page, { playlistSizes: [10_000, 20] });
		await page.goto("/playlist/playlist0");
		await expect(page.getByText("10,000 tracks", { exact: true })).toBeVisible({ timeout: 60_000 });
		expect(await page.getByRole("row").count()).toBeLessThan(80);
		const main = page.locator("#main");
		for (let i = 0; i < 6; i++) await main.evaluate((el) => el.scrollBy(0, 4000));
		await expect(page.getByRole("row").first()).toBeVisible();
		const t0 = Date.now();
		await page.getByRole("searchbox", { name: "Search this playlist" }).fill("Track 99");
		await expect(page.getByText(/tracks match “Track 99”/)).toBeVisible();
		expect(Date.now() - t0).toBeLessThan(3000);
		await page.getByLabel("Sort by").selectOption("duration");
		await page.getByRole("button", { name: "Playlist stats" }).click();
		await expect(page.getByRole("region", { name: "Most featured artists" })).toBeVisible();
		const heap = await page.evaluate(() => ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1_048_576);
		console.log(`10k playlist heap: ${heap.toFixed(1)} MB`);
		expect(heap).toBeLessThan(200);
		expect(errors).toEqual([]);
	});

	test("rapid player clicks settle on a consistent state", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page);
		await page.goto("/now-playing");
		const main = page.locator("#main");
		await expect(main.getByRole("button", { name: "Play", exact: true })).toBeVisible();
		for (let i = 0; i < 9; i++) await main.getByRole("button", { name: /^(Play|Pause)$/ }).click({ delay: 0 });
		await page.waitForTimeout(2500);
		// Odd number of toggles from paused: should end playing, and UI must agree with the server.
		await expect(main.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		for (let i = 0; i < 5; i++) await main.getByRole("button", { name: "Next", exact: true }).click({ delay: 0 });
		await page.waitForTimeout(2500);
		await expect(main.getByRole("heading", { level: 1 })).toHaveText(/Track \d+/);
		expect(errors).toEqual([]);
	});

	test("rapid navigation never shows an error", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { latency: 150 });
		await page.goto("/");
		const links = ["Top charts", "Recently played", "Insights", "Library", "Search", "Now playing", "Import history", "Settings", "Overview"];
		for (let round = 0; round < 3; round++) {
			for (const name of links) await page.getByRole("link", { name, exact: true }).first().click({ noWaitAfter: true });
		}
		await page.waitForTimeout(2000);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(page.getByRole("alert")).toHaveCount(0);
		expect(errors).toEqual([]);
	});
});
