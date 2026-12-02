import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { desktopOnlyUnlessAllSizes, trackErrors } from "./helpers";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";

/**
 * Attacks from outside the app: another site framing it, secrets in what people share from the
 * developer log, more Spotify permissions than it uses, double submits, and local storage that
 * another program (or a hand edit) has filled with hostile values.
 */

desktopOnlyUnlessAllSizes();

/** Nothing reaches the real internet; the tests route what they expect. Call before other routes. */
async function offline(page: Page) {
	await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
}

/** Signed out, with a Client ID, so "Connect Spotify" starts a sign-in. */
async function withClientId(page: Page) {
	await page.addInitScript(
		(clientId) =>
			localStorage.setItem("ss.settings", JSON.stringify({ state: { clientId, motion: "reduced" }, version: 2 })),
		CLIENT_ID,
	);
}

test.describe("clickjacking", () => {
	test("inside another site's frame the app doesn't start, so nothing there can be clicked for you", async ({
		page,
		baseURL,
	}) => {
		const log = await mockSpotify(page);
		// Another origin on this machine (Chrome won't let a page it can't place on the local
		// network frame a local one, so the attacker's page is really served).
		const evil = createServer((_req, res) => {
			res.setHeader("Content-Type", "text/html");
			res.end(
				`<!doctype html><title>Win a prize</title><p>Click the button!</p><iframe src="${baseURL}/streams" width="1000" height="600"></iframe>`,
			);
		});
		await new Promise<void>((resolve) => evil.listen(0, "127.0.0.1", resolve));
		try {
			await page.goto(`http://127.0.0.1:${(evil.address() as AddressInfo).port}/`);
			const frame = page.frameLocator("iframe");
			await expect(frame.getByRole("heading", { level: 1, name: "Statsify only runs in its own tab" })).toBeVisible();
			await expect(frame.getByRole("link", { name: "Open Statsify" })).toHaveAttribute("target", "_blank");
			await expect(frame.getByRole("navigation")).toHaveCount(0);
			await page.waitForTimeout(1_000);
			// The signed-in session in the frame never started: not one call to Spotify.
			expect(log.requests).toEqual([]);
		} finally {
			evil.close();
		}
	});
});

test.describe("sign-in", () => {
	test("asks Spotify only for the permissions Statsify uses, with PKCE and no secret", async ({ page }) => {
		await offline(page);
		let authorize: URL | null = null;
		await page.route("https://accounts.spotify.com/authorize**", (route) => {
			authorize = new URL(route.request().url());
			return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Spotify</title>" });
		});
		await withClientId(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).first().click();
		await expect.poll(() => authorize?.searchParams.get("scope") ?? "").not.toBe("");
		const url = authorize as unknown as URL;
		const scopes = url.searchParams.get("scope")!.split(" ");
		for (const unused of ["user-read-playback-position", "user-follow-modify", "ugc-image-upload"])
			expect(scopes).not.toContain(unused);
		for (const used of [
			// Saving instant playlists, and adding a song to your private, collaborative and public playlists.
			"playlist-modify-private",
			"playlist-modify-public",
			// Liking songs.
			"user-library-modify",
			"user-top-read",
			"user-read-recently-played",
			"user-modify-playback-state",
			// Spotify's Web Playback SDK refuses a token without both.
			"streaming",
			"user-read-email",
		])
			expect(scopes).toContain(used);
		expect(url.searchParams.get("code_challenge_method")).toBe("S256");
		expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(url.searchParams.get("state")).toMatch(/^[A-Za-z0-9]{32}$/);
		expect([...url.searchParams.keys()].sort()).toEqual([
			"client_id",
			"code_challenge",
			"code_challenge_method",
			"redirect_uri",
			"response_type",
			"scope",
			"state",
		]);
	});

	test("the desktop app doesn't ask for in-browser playback, which it can't do", async ({ page }) => {
		await offline(page);
		const desktop = await fakeDesktop(page);
		await withClientId(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).first().click();
		const opened = async () =>
			((await desktop.calls()).find((c) => c.cmd === "plugin:opener|open_url")?.args as { url?: string } | undefined)
				?.url ?? "";
		await expect.poll(opened).toMatch(/^https:\/\/accounts\.spotify\.com\/authorize\?/);
		const scopes = new URL(await opened()).searchParams.get("scope")!.split(" ");
		expect(scopes).not.toContain("streaming");
		expect(scopes).not.toContain("user-read-email");
		expect(scopes).toContain("user-modify-playback-state");
		expect(await desktop.unknown()).toEqual([]);
	});

	test("the developer log's system info never shows a sign-in code or state, even on a failed sign-in", async ({
		page,
	}) => {
		await offline(page);
		await withClientId(page);
		await page.goto("/callback?code=AQDsecretCode123&state=secretState456");
		await expect(page.getByRole("heading", { name: /sign-in didn't finish/i })).toBeVisible();
		await page.keyboard.press("Control+Shift+L");
		const dialog = page.getByRole("dialog", { name: "Developer log" });
		await dialog.getByRole("radio", { name: "System" }).click();
		await expect(dialog.getByText("Route", { exact: true })).toBeVisible();
		const shown = await dialog.innerText();
		expect(shown).toContain("/callback?code=•••&state=•••");
		expect(shown).not.toMatch(/AQDsecretCode123|secretState456/);
		await dialog.getByRole("radio", { name: /^All/ }).click();
		expect(await dialog.innerText()).not.toMatch(/AQDsecretCode123|secretState456/);
	});
});

test.describe("developer log", () => {
	test("the system info people paste into bug reports names no one: not the account, not a device", async ({ page }) => {
		await mockSpotify(page, { devices: [{ id: "d1", name: "Sam Example's MacBook Pro", type: "Computer", is_active: true }] });
		await page.goto("/now-playing");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(page.getByText("Sam Example's MacBook Pro").first()).toBeAttached();
		await page.keyboard.press("Control+Shift+L");
		const dialog = page.getByRole("dialog", { name: "Developer log" });
		await dialog.getByRole("radio", { name: "System" }).click();
		await expect(dialog.getByText(/^(playing|paused) · .+ · on a computer$/)).toBeVisible();
		expect(await dialog.innerText()).not.toMatch(/Sam Example|Test User/);
	});
});

test.describe("instant playlists", () => {
	test("a double click saves one new private playlist, and nothing else in the library is touched", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, { scope: "user-top-read playlist-modify-private", hostile: true });
		await page.goto("/streams?range=24h");
		const group = page.getByRole("group", { name: "Top songs as a playlist" });
		await expect(group).toBeVisible({ timeout: 20_000 });
		await group.getByRole("button", { name: /^Save to Spotify/ }).dblclick();
		await expect(page.getByText(/^Saved “Top songs · .+” to your Spotify$/)).toBeVisible();
		await page.waitForTimeout(500);
		expect(log.created).toHaveLength(1);
		// Fixed name and description: no song, artist or playlist names from Spotify end up in them.
		expect(log.created[0]).toMatchObject({
			description: "Made with Statsify from your listening history.",
			public: false,
		});
		expect(log.created[0].name).toMatch(/^Top songs · [\w ,·–-]+$/);
		const writes = log.requests.filter((r) => r.method !== "GET" && !r.path.startsWith("/me/player"));
		expect(writes.map((r) => `${r.method} ${r.path}`)).toEqual([
			"POST /me/playlists",
			`POST /playlists/${log.created[0].id}/items`,
		]);
		expect(errors).toEqual([]);
	});
});

test.describe("tampered local storage", () => {
	test("hostile saved values can't crash pages, pollute objects or break pin moves", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { settings: { defaultRange: "all_time" } });
		await page.addInitScript(() => {
			if (sessionStorage.getItem("tampered")) return;
			sessionStorage.setItem("tampered", "1");
			// Written raw: JSON.stringify would drop "__proto__" keys.
			localStorage.setItem(
				"ss.art",
				'{"v":1,"tracks":null,"artists":{"__proto__":{"img":"x"}},"names":{"__proto__":"x","constructor":7}}',
			);
			localStorage.setItem(
				"ss.lyrics-offsets",
				'{"state":{"byTrack":{"__proto__":{"ms":900,"at":1},"constructor":{"ms":"lots"}}},"version":1}',
			);
			localStorage.setItem(
				"ss.playlist-shelf",
				'{"state":{"byAccount":{"__proto__":{"pins":[]},"user:me":{"pins":[{"kind":"playlist","id":"x\\"]y"},{"kind":"playlist","id":"playlist1"}],"folders":[],"labels":{"x\\"]y":{"name":"Quoted pin"},"playlist1":{"name":"Plain pin","image":"javascript:alert(1)"},"__proto__":{"name":"p"}}}}},"version":1}',
			);
			localStorage.setItem(
				"ss.resume",
				`{"state":{"songs":{"__proto__":{"ms":1,"at":${Date.now()}}},"last":{"uri":"spotify:track:track1","contextUri":{"x":1},"positionMs":"far","durationMs":2,"at":${Date.now()},"name":{"x":1}}},"version":0}`,
			);
			localStorage.setItem(
				"ss.accentVars",
				JSON.stringify({
					theme: "midnight",
					vars: { "--accent": "red;}body{display:none", "--accent-x": "url(https://evil.example/x)", color: "#ffffff" },
				}),
			);
			localStorage.setItem("ss.sidebar-open-folders", '{"length":5}');
			const auth = JSON.parse(localStorage.getItem("ss.auth") ?? "{}");
			localStorage.setItem("ss.auth", JSON.stringify({ ...auth, scope: 42 }));
		});
		for (const [path, heading] of [
			["/", /good (morning|afternoon|evening)|up late/i],
			["/top/artists", /your top artists/i],
			["/top/tracks", /your top tracks/i],
			["/insights", /insights/i],
			["/streams", /^streams$/i],
			["/lyrics", /.+/],
		] as const) {
			await page.goto(path);
			await expect(page.getByRole("heading", { level: 1, name: heading }).first(), path).toBeVisible();
		}
		await page.waitForTimeout(1_000);
		expect(
			await page.evaluate(() => ["img", "ms", "at", "pins", "name", "x"].filter((k) => k in Object.prototype)),
		).toEqual([]);
		expect(await page.evaluate(() => document.documentElement.style.cssText)).not.toMatch(/display|evil|url\(/);

		// A pin id with quotes in it moves like any other, and keeps the focus.
		const pinned = page.getByRole("list", { name: "Pinned" });
		const quoted = pinned.getByRole("link", { name: "Quoted pin" });
		await quoted.focus();
		await page.keyboard.press("Alt+ArrowDown");
		await expect(pinned.getByRole("link")).toHaveText(["Plain pin", "Quoted pin"]);
		await expect(quoted).toBeFocused();
		await expect(pinned.locator('img[src^="javascript:"]')).toHaveCount(0);

		// Saving a playlist reads the stored scope: a number there mustn't break it.
		await page.goto("/streams?range=24h");
		await page
			.getByRole("group", { name: "Top songs as a playlist" })
			.getByRole("button", { name: /^Save to Spotify/ })
			.click();
		await expect(page.getByText(/^Saved “Top songs · .+” to your Spotify$/)).toBeVisible();
		expect(errors).toEqual([]);
	});
});
