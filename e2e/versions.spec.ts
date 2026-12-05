/**
 * Updating from each earlier release, and switching to an older one and back, as a person sees it:
 * the storage each release left (written the way it wrote it, read from the tags; see
 * app/lib/releases.testdata.ts for the full account) opens signed in, with the settings, folders
 * and pins, on the web and on the desktop, whose saved copy (`keptState.ts`) then holds it all.
 */
import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { trackErrors } from "./helpers";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";

const OVERVIEW = { level: 1, name: /good (morning|afternoon|evening)|up late/i } as const;
const RELEASES = ["v1.0.0", "v1.2.2"] as const;
type Release = (typeof RELEASES)[number];

/** What the release kept in localStorage, as it wrote it (v1.1.0 added `login` and `clientId` to the sign-in). */
function releaseStorage(release: Release, now: number): Record<string, string> {
	const tokens = { accessToken: "access-0", refreshToken: "refresh-0", expiresAt: now + 3_600_000, scope: "" };
	const persisted = (state: unknown, version: number) => JSON.stringify({ state, version });
	return {
		"ss.settings": persisted(
			{
				theme: "forest",
				accent: "custom",
				accentColor: "#ff8800",
				transparency: false,
				transparencyLevel: 35,
				blur: true,
				ambient: true,
				albumBackground: "off",
				motion: "reduced",
				performance: false,
				desktopEffect: "none",
				closeToTray: true,
				defaultRange: "long_term",
				previewVolume: 0.6,
				clientId: CLIENT_ID,
				sidebarCollapsed: false,
				lyrics: true,
				lyricsOffsetMs: 300,
				uiScale: 1,
				resumeSongs: true,
				startSpotifyHidden: false,
				singleKeyShortcuts: true,
			},
			2,
		),
		"ss.auth": JSON.stringify(
			release === "v1.0.0" ? tokens : { ...tokens, login: "AbCdEfGhIjKlMnOp", clientId: CLIENT_ID },
		),
		"ss.playlist-shelf": persisted(
			{
				byAccount: {
					"user:me": {
						pins: [
							{ kind: "playlist", id: "playlist0" },
							{ kind: "folder", id: "f1" },
						],
						folders: [{ id: "f1", name: "Road trip", playlists: ["playlist1"] }],
						labels: { playlist0: { name: "Playlist 1" } },
					},
				},
			},
			1,
		),
		"ss.lyrics-offsets": persisted({ byTrack: { track0: { ms: 300, at: now } } }, 1),
		"ss.playlist-sort": persisted({ byId: { playlist0: { sort: "title", desc: true, at: now } } }, 1),
		"ss.streams-rankings": persisted({ kind: "artist", sort: "ms" }, 0),
		"ss.fullscreenView": "both",
		"ss.sidebar-open-folders": JSON.stringify(["f1"]),
	};
}

/** Put what `release` left in the WebView's storage, once (after the mock's own sign-in). */
async function seedRelease(page: Page, release: Release) {
	await page.addInitScript(
		(values) => {
			if (sessionStorage.getItem("release-seeded")) return;
			sessionStorage.setItem("release-seeded", "1");
			for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
		},
		releaseStorage(release, Date.now()),
	);
}

const storageOf = (page: Page) =>
	page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));

/** What a person sees of the release's storage: signed in, the theme, the pins and folder, the Client ID. */
async function seesEverything(page: Page) {
	await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
	// The folder is still open (remembered), showing its playlist, named once the library has loaded.
	await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link")).toHaveText([
		"Playlist 1",
		"Road trip",
		/^Playlist( 2)?$/,
	]);
	await page.goto("/settings");
	await expect(page.getByRole("textbox", { name: "Spotify Client ID" })).toHaveValue(CLIENT_ID);
	await expect(page.getByText(/session expired/i)).toHaveCount(0);
}

test.describe("updating from an earlier release", () => {
	for (const release of RELEASES) {
		test(`${release} on the web: signed in, with everything, and nothing rewritten`, async ({ page }) => {
			const errors = trackErrors(page);
			await mockSpotify(page);
			await seedRelease(page, release);
			await page.goto("/");
			const before = await storageOf(page);
			await seesEverything(page);
			const after = await storageOf(page);
			// The app may add its own caches and notes, and the account to the sign-in (which older
			// releases ignore), but what the release kept reads as it was.
			const { account, ...auth } = JSON.parse(after["ss.auth"] ?? "{}");
			expect(account).toBe("me");
			expect(auth).toEqual(JSON.parse(before["ss.auth"] ?? "{}"));
			for (const key of [
				"ss.settings",
				"ss.playlist-shelf",
				"ss.lyrics-offsets",
				"ss.playlist-sort",
				"ss.streams-rankings",
			]) {
				expect(JSON.parse(after[key] ?? "null"), key).toEqual(JSON.parse(before[key] ?? "null"));
			}
			expect(errors).toEqual([]);
		});

		test(`${release} on the desktop: the same, and the saved copy holds it all`, async ({ page }) => {
			const errors = trackErrors(page);
			const desktop = await fakeDesktop(page);
			await mockSpotify(page);
			await seedRelease(page, release);
			await page.goto("/");
			await seesEverything(page);
			const stored = await storageOf(page);
			for (const key of [
				"ss.settings",
				"ss.playlist-shelf",
				"ss.lyrics-offsets",
				"ss.playlist-sort",
				"ss.streams-rankings",
				"ss.fullscreenView",
				"ss.sidebar-open-folders",
			]) {
				await expect.poll(() => desktop.savedState.get(key), { message: key }).toBe(stored[key]);
			}
			// The sign-in, with the account Spotify said it is.
			await expect.poll(() => JSON.parse(desktop.savedState.get("ss.auth") ?? "{}").account).toBe("me");
			expect(await desktop.unknown()).toEqual([]);
			expect(errors).toEqual([]);
		});
	}
});

test.describe("switching to an older release and back", () => {
	test("on the desktop, what v1.0.0 changed meanwhile is what this version opens with", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page);
		await seedRelease(page, "v1.2.2");
		await page.goto("/");
		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		await expect
			.poll(() => page.evaluate(() => Number(localStorage.getItem("ss.kept"))))
			.toBe(desktop.savedGeneration());

		// v1.0.0 ran in the same WebView: it refreshed the sign-in with the fields it knows (no
		// login, Client ID or account), unpinned the folder, made another and switched to Light.
		await page.route("**/__older-release", (route) =>
			route.fulfill({ contentType: "text/html", body: "<!doctype html><title>v1.0.0</title>" }),
		);
		await page.goto("/__older-release");
		await page.evaluate(() => {
			localStorage.setItem(
				"ss.auth",
				JSON.stringify({
					accessToken: "access-v1",
					refreshToken: "refresh-v1",
					expiresAt: Date.now() + 3_600_000,
					scope: "",
				}),
			);
			const settings = JSON.parse(localStorage.getItem("ss.settings") ?? "{}");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { ...settings.state, theme: "light" }, version: 2 }));
			const shelf = JSON.parse(localStorage.getItem("ss.playlist-shelf") ?? "{}");
			const mine = shelf.state.byAccount["user:me"];
			mine.pins = mine.pins.filter((p: { kind: string }) => p.kind !== "folder");
			mine.folders.push({ id: "f2", name: "From the older release", playlists: [] });
			localStorage.setItem("ss.playlist-shelf", JSON.stringify(shelf));
		});

		await page.goto("/library");
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link")).toHaveText(["Playlist 1"]);
		await expect(page.locator("#main").getByRole("link", { name: /From the older release/ })).toBeVisible();
		await expect(page.locator("#main").getByRole("link", { name: /Road trip/ })).toBeVisible();
		await expect.poll(() => desktop.savedState.get("ss.auth") ?? "").toContain("refresh-v1");
		// Spotify was asked with the older release's token: nobody was signed out.
		expect(log.requests.filter((r) => r.path === "/me").at(-1)?.auth).toBe("Bearer access-v1");
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
	});
});
