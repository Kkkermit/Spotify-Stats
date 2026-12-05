/**
 * The desktop app after Windows restarts or the installer updates it. Both end the app abruptly,
 * and the WebView can lose what it hadn't saved to disk yet, or all of its storage: these tests
 * play each loss on the fake desktop (`fake-desktop.ts`, whose saved-state file lives in the
 * test, outside the page) and check that the next start still has the sign-in, the settings and
 * the history, from the copy the shell keeps (`app/lib/keptState.ts`, `src-tauri/src/app_state.rs`).
 */
import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop, type FakeDesktop } from "./fake-desktop";
import { trackErrors } from "./helpers";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";

const OVERVIEW = { level: 1, name: /good (morning|afternoon|evening)|up late/i } as const;

/** The shell's copy holds `key`, and `match` says what it should hold. */
async function savedHas(desktop: FakeDesktop, key: string, match: (value: string | null | undefined) => boolean) {
	await expect.poll(() => match(desktop.savedState.get(key)), { message: `saved ${key}` }).toBe(true);
}

/**
 * Start the app again with what the WebView's storage holds after `lose` did its damage, done
 * while the app is gone (a page of the same origin that runs no app code), as Windows would.
 */
async function restartAfter(page: Page, lose: (() => void) | string) {
	await page.route("**/__statsify-closed", (route) =>
		route.fulfill({ contentType: "text/html", body: "<!doctype html><title>closed</title>" }),
	);
	const at = new URL(page.url());
	await page.goto("/__statsify-closed");
	await page.evaluate(lose);
	await page.goto(at.pathname + at.search);
}

/**
 * The WebView lost its latest writes: what `change` does, and the note of the last save the app
 * made to its copy (`ss.kept`), which went with them.
 */
function lostLatestWrites(change: () => void) {
	return `(${change.toString()})(); localStorage.setItem("ss.kept", String(Math.max(0, Number(localStorage.getItem("ss.kept")) - 1)));`;
}

test.describe("restarts and updates on the desktop", () => {
	test("a WebView that lost all its storage starts signed in, with the settings and the history", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { settings: { theme: "oled", lyricsOffsetMs: 300 } });
		await page.goto("/");
		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		// The first start of this version copies what the WebView holds.
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-0")));
		await savedHas(desktop, "ss.settings", (v) => Boolean(v?.includes('"theme":"oled"')));

		await restartAfter(page, () => localStorage.clear());

		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "oled");
		// The account's history is read from the database again.
		await expect
			.poll(async () => (await desktop.calls()).filter((c) => c.cmd === "history_load").at(-1)?.args)
			.toEqual({ owner: "me" });
		await page.goto("/settings");
		await expect(page.getByRole("textbox", { name: "Spotify Client ID" })).toHaveValue(CLIENT_ID);
		expect(
			await page.evaluate(() => JSON.parse(localStorage.getItem("ss.settings") ?? "{}").state?.lyricsOffsetMs),
		).toBe(300);
		expect(await desktop.unknown()).toEqual([]);
		expect(errors).toEqual([]);
	});

	test("a refresh token the WebView never saved doesn't sign out: the copy has it", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		// Spotify replaces the refresh token at every refresh and refuses the old one.
		const log = await mockSpotify(page, { expired: true, refresh: "rotating" });
		await page.goto("/");
		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		expect(log.tokenRequests.map((r) => r.get("refresh_token"))).toEqual(["refresh-0"]);
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-2")));

		// Windows ended the app before the WebView wrote the new tokens: its storage has the spent ones.
		await restartAfter(
			page,
			lostLatestWrites(() =>
				localStorage.setItem(
					"ss.auth",
					JSON.stringify({
						accessToken: "access-0",
						refreshToken: "refresh-0",
						expiresAt: Date.now() - 1000,
						scope: "",
					}),
				),
			),
		);

		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
		expect(log.tokenRequests.map((r) => r.get("refresh_token"))).toEqual(["refresh-0"]);
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ss.auth") ?? "{}").refreshToken)).toBe(
			"refresh-2",
		);
	});

	test("a copy that answers late still beats a spent refresh token", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page, { expired: true, refresh: "rotating" });
		await page.goto("/");
		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-2")));

		// A slow disk at boot: the copy answers after the app is already on screen, running on the
		// spent token the WebView kept. Its refresh waits for the copy instead of signing out.
		await desktop.setFault("state_load", { delayMs: 5_000, times: 1 });
		await restartAfter(
			page,
			lostLatestWrites(() =>
				localStorage.setItem(
					"ss.auth",
					JSON.stringify({
						accessToken: "access-0",
						refreshToken: "refresh-0",
						expiresAt: Date.now() - 1000,
						scope: "",
					}),
				),
			),
		);

		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible({ timeout: 15_000 });
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
		expect(log.tokenRequests.map((r) => r.get("refresh_token"))).toEqual(["refresh-0"]);
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-2")));
		expect(errors).toEqual([]);
	});

	test("a sign-out the WebView never saved stays signed out", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await page.goto("/settings");
		await page.getByRole("button", { name: "Sign out", exact: true }).click();
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		await savedHas(desktop, "ss.auth", (v) => v === null);

		await restartAfter(
			page,
			lostLatestWrites(() =>
				localStorage.setItem(
					"ss.auth",
					JSON.stringify({
						accessToken: "access-0",
						refreshToken: "refresh-0",
						expiresAt: Date.now() + 3_600_000,
						scope: "",
					}),
				),
			),
		);

		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
		// The Client ID is still there, ready to sign in with.
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ss.settings") ?? "{}").state?.clientId)).toBe(
			CLIENT_ID,
		);
	});

	test("starting before the network is up opens the history kept on this device", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await page.goto("/");
		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		// Spotify said who is signed in: the sign-in remembers it.
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes('"account":"me"')));
		// And the plays Spotify listed as recently played are in the history database.
		await expect.poll(() => desktop.history.plays("me")?.length ?? 0).toBeGreaterThan(0);
		const saved = desktop.history.plays("me")!.length;

		// The PC has just started: Spotify can't be reached yet.
		await page.route("https://api.spotify.com/**", (route) => route.abort("internetdisconnected"));
		await page.goto("/streams");

		await expect
			.poll(async () => (await desktop.calls()).filter((c) => c.cmd === "history_load").at(-1)?.args)
			.toEqual({ owner: "me" });
		// The history opened, with the plays the first start saved: no "can't reach Spotify" in its place.
		await expect(page.getByText(`${saved} plays, newest first`)).toBeVisible();
		await expect(page.getByRole("button", { name: /try again/i })).toHaveCount(0);
	});

	test("switching to an older version and back keeps what the older version changed", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { settings: { theme: "oled" } });
		await page.goto("/");
		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		// This version has saved everything, and noted it.
		await expect
			.poll(() => page.evaluate(() => Number(localStorage.getItem("ss.kept"))))
			.toBe(desktop.savedGeneration());
		expect(desktop.savedGeneration()).toBeGreaterThan(0);

		// An older Statsify, which keeps no copy, ran meanwhile: it refreshed the sign-in and
		// changed the theme in the WebView alone.
		await restartAfter(page, () => {
			const auth = JSON.parse(localStorage.getItem("ss.auth") ?? "{}");
			localStorage.setItem("ss.auth", JSON.stringify({ ...auth, refreshToken: "refresh-from-the-older-version" }));
			const settings = JSON.parse(localStorage.getItem("ss.settings") ?? "{}");
			localStorage.setItem(
				"ss.settings",
				JSON.stringify({ ...settings, state: { ...settings.state, theme: "forest" } }),
			);
		});

		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ss.auth") ?? "{}").refreshToken)).toBe(
			"refresh-from-the-older-version",
		);
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-from-the-older-version")));
		await savedHas(desktop, "ss.settings", (v) => Boolean(v?.includes('"theme":"forest"')));
	});

	test("playlist folders come back too", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await page.goto("/library");
		await page.getByRole("button", { name: "New folder" }).click();
		const dialog = page.getByRole("dialog", { name: "New folder" });
		await dialog.getByRole("textbox").fill("Road trip");
		await dialog.getByRole("button", { name: "Create" }).click();
		const folder = page.locator("#main").getByRole("link", { name: /Road trip/ });
		await expect(folder).toBeVisible();
		await savedHas(desktop, "ss.playlist-shelf", (v) => Boolean(v?.includes("Road trip")));

		await restartAfter(page, () => localStorage.clear());

		await expect(folder).toBeVisible();
	});
});
