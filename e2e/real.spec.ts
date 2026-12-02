import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";
import { desktopOnlyUnlessAllSizes, enterDemo, noSeriousA11y, trackErrors } from "./helpers";

/**
 * Signed-in (real API) code path against a fake Spotify: empty accounts, failures, auth edge
 * cases, hostile data and large libraries.
 */

desktopOnlyUnlessAllSizes();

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

	test("changing the Client ID in Settings asks first, then signs out cleanly", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page);
		await page.goto("/settings");
		const field = page.getByRole("textbox", { name: "Spotify Client ID" });
		const form = page.locator("form").filter({ has: field });
		const fresh = "f".repeat(32);
		await field.fill(fresh);
		await form.getByRole("button", { name: "Save" }).click();
		const dialog = page.getByRole("dialog", { name: "Change the Client ID?" });
		await dialog.getByRole("button", { name: "Keep the current ID" }).click();
		await expect(dialog).toBeHidden();
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).not.toBeNull();

		await form.getByRole("button", { name: "Save" }).click();
		await dialog.getByRole("button", { name: "Change and sign out" }).click();
		// Signed out with the reason, rather than a confusing "session expired" at the next refresh.
		await expect(page.getByText("Client ID changed. Sign in again to use the new one.")).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ss.settings") ?? "{}").state?.clientId)).toBe(fresh);
		expect(errors).toEqual([]);
	});

	test("erasing local data erases it before signing out, and says so when it can't", async ({ page }) => {
		let meDown = true;
		await mockSpotify(page);
		// Spotify can't say who is signed in (offline, an outage), so no history is loaded yet.
		await page.route("https://api.spotify.com/v1/me", (route) =>
			meDown ? route.fulfill({ status: 503, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }) : route.fallback(),
		);
		await page.goto("/settings");
		await page.getByRole("button", { name: "Sign out and erase data" }).click();
		const dialog = page.getByRole("dialog", { name: "Sign out and erase local data?" });
		await dialog.getByRole("button", { name: "Erase and sign out" }).click();
		await expect(dialog.getByRole("alert")).toContainText("Couldn't erase it, so you're still signed in.");
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).not.toBeNull();
		await dialog.getByRole("button", { name: "Cancel" }).click();

		// Once Spotify answers, the plays saved meanwhile are what goes.
		meDown = false;
		await page.reload();
		await page.getByRole("navigation").getByRole("link", { name: "Import history" }).first().click();
		await expect(page.getByText("Your saved history")).toBeVisible();
		await page.getByRole("navigation").getByRole("link", { name: "Settings" }).first().click();
		await page.getByRole("button", { name: "Sign out and erase data" }).click();
		await dialog.getByRole("button", { name: "Erase and sign out" }).click();
		await expect(page.getByText("You're signed out, and this account's listening history was removed from this device.")).toBeVisible();
		const left = await page.evaluate(
			() =>
				new Promise<number>((resolve) => {
					const req = indexedDB.open("spotify-stats");
					req.onsuccess = () => {
						const count = req.result.transaction("datasets").objectStore("datasets").count();
						count.onsuccess = () => resolve(count.result);
					};
				}),
		);
		expect(left).toBe(0);
	});

	test("a history dropped before Spotify says who you are is refused with a reason", async ({ page }) => {
		await mockSpotify(page);
		await page.route("https://api.spotify.com/v1/me", (route) =>
			route.fulfill({ status: 503, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }),
		);
		await page.goto("/import");
		await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();
		const files = await page.evaluateHandle(() => {
			const data = new DataTransfer();
			const record = { ts: "2025-05-01T10:00:00Z", ms_played: 200_000, master_metadata_track_name: "Song", master_metadata_album_artist_name: "Band" };
			data.items.add(new File([JSON.stringify([record])], "Streaming_History_Audio_2025.json", { type: "application/json" }));
			return data;
		});
		await page.getByText("Drop your Spotify data here").dispatchEvent("drop", { dataTransfer: files });
		await expect(page.getByText("Statsify can't tell yet which account to add this to")).toBeVisible();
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
				// Only the schemes the app may open (isSafeExternalUrl); anything else is refused.
				return url && /^(https|spotify):/i.test(String(url)) ? orig(url as string, ...(rest as [string?, string?])) : null;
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
		expect(opened.filter((u) => !/^(https|spotify):/i.test(u))).toEqual([]);
		expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
		expect(errors).toEqual([]);
	});

	test("on a 320 px phone, names that are one long word wrap instead of running off the screen", async ({ browser }) => {
		const context = await browser.newContext({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true });
		const page = await context.newPage();
		const errors = trackErrors(page);
		await mockSpotify(page, { hostile: true });
		const sideways = () =>
			page.evaluate(() => {
				const main = document.getElementById("main")!;
				return Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth);
			});
		// Each page's title is a name from Spotify; `onerror="window.__xss=1">` has no break in it.
		for (const path of ["/playlist/playlist0", "/artist/artist0", "/album/album0", "/now-playing"]) {
			await page.goto(path);
			await expect(page.getByRole("heading", { level: 1, name: /onerror/ })).toBeVisible();
			await page.waitForLoadState("networkidle");
			expect(await sideways(), path).toBeLessThanOrEqual(1);
		}
		// A toast quoting a long name the person typed stays inside the screen.
		await page.getByRole("button", { name: "Add to playlist" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to playlist" });
		await dialog.getByRole("button", { name: "New playlist" }).click();
		await dialog.getByRole("textbox", { name: "Name of the new playlist" }).fill("W".repeat(100));
		await dialog.getByRole("button", { name: "Create" }).click();
		const toast = page.getByText(`Added to “${"W".repeat(100)}”`);
		await expect(toast).toBeVisible();
		expect(await toast.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(errors).toEqual([]);
		await context.close();
	});
});

test.describe("sign-in callback", () => {
	test("denied consent, forged state and injected text show safe, clear errors", async ({ page }) => {
		await page.addInitScript(() => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v".repeat(64), state: "s1", redirectUri: `${location.origin}/callback`, createdAt: Date.now() }));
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

	test("a valid callback exchanges the code with PKCE and signs in", async ({ page, baseURL }) => {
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
			localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v".repeat(64), state: "good-state", redirectUri: `${location.origin}/callback`, createdAt: Date.now() }));
		}, CLIENT_ID);
		await page.goto("/callback?code=the-code&state=good-state");
		await expect(page).toHaveURL(`${baseURL}/`);
		expect(tokenBodies[0].get("code_verifier")).toBe("v".repeat(64));
		expect(tokenBodies[0].get("code")).toBe("the-code");
		// Refreshing the callback URL can't replay the code.
		await page.goto("/callback?code=the-code&state=good-state");
		await expect(page.getByText(/invalid or has expired/i)).toBeVisible();
	});
});

test.describe("a wrong Client ID", () => {
	const RIGHT_ID = "fedcba9876543210fedcba9876543210";
	// By role and exact name: "Change Client ID" on the landing page is a label match too.
	const clientIdField = (page: Page) => page.getByRole("textbox", { name: "Client ID", exact: true });

	/** Signed out with the (wrong) mock Client ID saved, and Spotify's sign-in pages faked. */
	async function signedOutWithWrongId(page: Page) {
		await page.route(/^https:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
		const authorized: URL[] = [];
		// What Spotify does with a Client ID it doesn't know: an error page of its own, no redirect.
		await page.route("https://accounts.spotify.com/authorize**", (route) => {
			authorized.push(new URL(route.request().url()));
			return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Error</title><p>INVALID_CLIENT: Invalid client</p>" });
		});
		await page.addInitScript((clientId) => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { clientId, motion: "reduced" }, version: 2 }));
		}, CLIENT_ID);
		return authorized;
	}

	test("back from Spotify's error page, the landing page leads to the saved ID, and the new one is used", async ({ page }) => {
		const authorized = await signedOutWithWrongId(page);
		await page.goto("/");
		await expect(page.getByText("0123…cdef")).toBeVisible();
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page.getByText("INVALID_CLIENT: Invalid client")).toBeVisible();
		expect(authorized[0].searchParams.get("client_id")).toBe(CLIENT_ID);

		await page.goBack();
		const hint = page.getByRole("status").filter({ hasText: "Sign-in didn't finish" });
		await expect(hint).toBeVisible();
		await expect(hint).toContainText("Invalid redirect URI");
		await noSeriousA11y(page, "landing after a failed sign-in");
		await hint.getByRole("button", { name: "Check your Client ID" }).click();
		await expect(page).toHaveURL(/\/setup$/);
		const field = clientIdField(page);
		await expect(field).toHaveValue(CLIENT_ID);
		await expect(field).toBeFocused();
		// Selected, so pasting the right one replaces it.
		await page.keyboard.insertText(RIGHT_ID);
		await expect(field).toHaveValue(RIGHT_ID);
		await page.getByRole("button", { name: "Save and sign in" }).click();
		await expect.poll(() => authorized.length).toBe(2);
		expect(authorized[1].searchParams.get("client_id")).toBe(RIGHT_ID);
	});

	test("the landing page's Change link edits the ID; Clear and Back leave none saved", async ({ page }) => {
		await signedOutWithWrongId(page);
		await page.goto("/");
		await page.getByRole("link", { name: "Change Client ID" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Connect to Spotify" })).toBeVisible();
		await expect(clientIdField(page)).toHaveValue(CLIENT_ID);
		await page.getByRole("button", { name: "Clear saved ID" }).click();
		await expect(clientIdField(page)).toHaveValue("");
		await expect(clientIdField(page)).toBeFocused();
		await page.getByRole("link", { name: "Back" }).click();
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible();
		await expect(page.getByRole("link", { name: "Change Client ID" })).toHaveCount(0);
		// With no ID, Connect leads to the set-up guide.
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page).toHaveURL(/\/setup$/);
	});

	test("desktop: waiting for the browser, Wrong Client ID? stops waiting; a failed sign-in offers to check it", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await signedOutWithWrongId(page);
		const opened = async () =>
			(await desktop.calls()).filter((c) => c.cmd === "plugin:opener|open_url").map((c) => new URL((c.args as { url: string }).url));
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		const waiting = page.getByRole("status").filter({ hasText: "Finish signing in" });
		await expect(waiting).toContainText("0123…cdef");
		await waiting.getByRole("button", { name: "Wrong Client ID?" }).click();
		await expect(page).toHaveURL(/\/setup$/);
		await expect(clientIdField(page)).toBeFocused();
		expect((await desktop.calls()).map((c) => c.cmd)).toContain("oauth_cancel");

		await page.keyboard.insertText(RIGHT_ID);
		await page.getByRole("button", { name: "Save and sign in" }).click();
		await expect.poll(async () => (await opened()).length).toBe(2);
		const second = (await opened())[1];
		expect(second.searchParams.get("client_id")).toBe(RIGHT_ID);
		// Spotify sends people back with an error (here: they cancelled at its consent screen).
		await desktop.emit("oauth-callback", { url: `http://127.0.0.1:43821/callback?error=access_denied&state=${second.searchParams.get("state")}` });
		const alert = page.getByRole("alert").filter({ hasText: "sign-in was cancelled" });
		await expect(alert).toContainText("http://127.0.0.1:43821/callback");
		await alert.getByRole("button", { name: "Check your Client ID" }).click();
		await expect(clientIdField(page)).toBeFocused();
		await expect(clientIdField(page)).toHaveValue(RIGHT_ID);
		expect(await desktop.unknown()).toEqual([]);
	});

	test("desktop: Cancel stops waiting quietly and puts focus back on Connect Spotify", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await signedOutWithWrongId(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await page.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByRole("button", { name: "Connect Spotify" }).first()).toBeFocused();
		await expect(page.getByRole("alert")).toHaveCount(0);
		await expect(page.getByText("Sign-in didn't finish")).toHaveCount(0);
		expect((await desktop.calls()).map((c) => c.cmd)).toContain("oauth_cancel");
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
		await page.route(/\/assets\/Insights-.*\.js$/, (route) => route.abort());
		await enterDemo(page);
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
