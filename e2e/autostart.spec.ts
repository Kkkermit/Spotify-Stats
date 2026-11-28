import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mockSpotify, type Scenario } from "./mock-spotify";
import { allDevices, fakeConnect, fakeDesktop, PHONE, THIS_PC, type ConnectOptions, type FakeConnect, type FakeDesktop, type LaunchBehaviour } from "./fake-desktop";

/**
 * "Start Spotify hidden automatically" in the desktop app, end to end: the web build runs with
 * a fake Tauri bridge (fake-desktop.ts) so IS_DESKTOP is true, and a fake Spotify Connect where
 * this PC's Spotify only comes online a few seconds after `spotify_launch_hidden` was called.
 * Runs on the desktop project unless the title says [all sizes].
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

interface SetupOptions {
	launch?: LaunchBehaviour;
	launchDelayMs?: number;
	connect?: ConnectOptions;
	scenario?: Scenario;
	path?: string;
	/** Install a fake clock (time still flows) so long waits can be fast-forwarded. */
	clock?: boolean;
	/** false: the plain web build (no Tauri bridge). */
	desktop?: boolean;
}

interface Ctx {
	errors: string[];
	/** null in the web build (`desktop: false`). */
	desktop: FakeDesktop;
	connect: FakeConnect;
}

async function setup(page: Page, o: SetupOptions = {}): Promise<Ctx> {
	const errors = trackErrors(page);
	if (o.clock) await page.clock.install();
	const desktop = o.desktop === false ? null : await fakeDesktop(page, { launch: o.launch, launchDelayMs: o.launchDelayMs });
	await mockSpotify(page, { devices: allDevices(), ...o.scenario });
	const connect = await fakeConnect(page, desktop, o.connect);
	await page.goto(o.path ?? "/");
	await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
	return { errors, desktop: desktop!, connect };
}

const player = (page: Page) => page.getByRole("region", { name: "Player" });
const playButton = (page: Page) => player(page).getByRole("button", { name: "Play", exact: true });
const pauseButton = (page: Page) => player(page).getByRole("button", { name: "Pause", exact: true });
const launchingStatus = (page: Page) => player(page).getByRole("status").filter({ hasText: "Starting Spotify in the background" });
const banner = (page: Page) => player(page).getByRole("alert");
const devicesButton = (page: Page) => player(page).getByRole("button", { name: /^(Devices|Connect to a device|Playing on .+\. Change device)$/ });
const devicesDialog = (page: Page) => page.getByRole("dialog", { name: "Connect to a device" });
const startButton = (page: Page) => devicesDialog(page).getByRole("button", { name: "Start Spotify in the background" });

async function expectClean(ctx: Ctx) {
	expect(ctx.errors).toEqual([]);
	if (ctx.desktop) expect(await ctx.desktop.unknown()).toEqual([]);
}

async function openedUrls(desktop: FakeDesktop) {
	return (await desktop.calls()).filter((c) => c.cmd === "plugin:opener|open_url").map((c) => (c.args as { url: string }).url);
}

const firstTransferAt = (connect: FakeConnect) => connect.requests.find((r) => r.method === "PUT" && r.path === "/me/player")?.at ?? null;

test.describe("Play with nothing to play on", () => {
	test("starts Spotify hidden, waits for it, moves playback there and plays [all sizes]", async ({ page }) => {
		const ctx = await setup(page);
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect(launchingStatus(page)).toHaveText("Starting Spotify in the background… It stays hidden in the tray.");
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		expect(overflow, "page overflow while starting").toBeLessThanOrEqual(1);

		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		await expect(launchingStatus(page)).toHaveCount(0);
		await expect(banner(page)).toHaveCount(0);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		// The original Play failed (no device), then it was retried on this PC.
		const plays = ctx.connect.plays();
		expect(plays.map((p) => p.status)).toEqual([404, "mock"]);
		expect(plays[1].params.device_id).toBe(THIS_PC.id);
		// It waited for the device (online ~3 s after the launch), polling about once a second.
		const launchedAt = ctx.desktop.launches[0].at;
		const transferAt = firstTransferAt(ctx.connect)!;
		expect(transferAt - launchedAt).toBeGreaterThanOrEqual(2_900);
		expect(plays[1].at).toBeGreaterThanOrEqual(transferAt);
		const polls = ctx.connect.requests.filter((r) => r.path === "/me/player/devices" && r.at >= launchedAt && r.at <= transferAt).length;
		expect(polls).toBeGreaterThanOrEqual(3);
		expect(polls).toBeLessThanOrEqual(6);
		await expect(player(page).getByText("Track 1", { exact: true }).filter({ visible: true })).toBeVisible();

		// Nothing else starts Spotify again afterwards, and pausing works on the new device.
		await pauseButton(page).click();
		await expect(playButton(page)).toBeVisible();
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible();
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers().length).toBe(1);
		await expectClean(ctx);
	});

	test("when Spotify is already running on this PC, plays there without starting it", async ({ page }) => {
		const ctx = await setup(page, { connect: { online: [THIS_PC] } });
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible();
		expect(ctx.desktop.launches).toEqual([]);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		await expect(launchingStatus(page)).toHaveCount(0);
		await expectClean(ctx);
	});

	test("the Space key does the same", async ({ page }) => {
		const ctx = await setup(page);
		await page.keyboard.press("Space");
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		expect(ctx.connect.plays().at(-1)?.params.device_id).toBe(THIS_PC.id);
		await expectClean(ctx);
	});

	test("a song's play button does the same and plays that song", async ({ page }) => {
		const ctx = await setup(page, { path: "/top/tracks" });
		await page.getByRole("button", { name: "Play Track 2", exact: true }).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		const play = ctx.connect.plays().at(-1)!;
		expect(play.params.device_id).toBe(THIS_PC.id);
		expect((play.body as { offset: { uri: string } }).offset.uri).toBe("spotify:track:track1");
		expect((play.body as { uris: string[] }).uris).toContain("spotify:track:track1");
		await expect(player(page).getByText("Track 2", { exact: true }).filter({ visible: true })).toBeVisible();
		await expectClean(ctx);
	});

	test("mashing Play five times starts Spotify once", async ({ page }) => {
		const ctx = await setup(page);
		for (let i = 0; i < 5; i++) await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		await page.waitForTimeout(1_500);
		expect(ctx.desktop.launches.length).toBe(1);
		await expect(pauseButton(page)).toBeVisible();
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});

	test("mashing Play five times moves playback and plays once", async ({ page }) => {
		// Every queued press replays its own transfer + play once Spotify is online.
		const ctx = await setup(page);
		for (let i = 0; i < 5; i++) await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		await page.waitForTimeout(1_500);
		expect({ transfers: ctx.connect.transfers().length, plays: ctx.connect.plays().filter((p) => p.status !== 404).length }).toEqual({ transfers: 1, plays: 1 });
	});

	test("a slow launch command keeps the status up until Spotify is online", async ({ page }) => {
		const ctx = await setup(page, { launch: "slow", launchDelayMs: 2_000 });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		await expectClean(ctx);
	});

	test("the tray's play/pause starts Spotify too, and then pauses it", async ({ page }) => {
		const ctx = await setup(page);
		await expect.poll(async () => (await ctx.desktop.calls()).some((c) => c.cmd === "plugin:event|listen" && (c.args as { event: string }).event === "tray-action")).toBe(true);
		expect(await ctx.desktop.emit("tray-action", "play-pause")).toBe(1);
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		await ctx.desktop.emit("tray-action", "play-pause");
		await expect(playButton(page)).toBeVisible();
		expect(ctx.connect.requests.some((r) => r.method === "PUT" && r.path === "/me/player/pause" && r.status === "mock")).toBe(true);
		// The tray tooltip follows the song.
		await expect.poll(async () => (await ctx.desktop.calls()).filter((c) => c.cmd === "set_tray_tooltip").map((c) => (c.args as { text: string }).text)).toContain("Track 1 · Artist 1");
		await expectClean(ctx);
	});

	test("keeps waiting while you move between pages", async ({ page }) => {
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: 4_000 } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		const nav = page.getByRole("navigation", { name: "Main" });
		for (const name of ["Top charts", "Library", "Settings", "Overview"]) {
			await nav.getByRole("link", { name, exact: true }).click();
			await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
		}
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		await expectClean(ctx);
	});

	test("signing out while it waits stops waiting and doesn't take over Spotify", async ({ page }) => {
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: 2_500 } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await page.getByRole("button", { name: "Sign out" }).first().click();
		await expect(player(page)).toHaveCount(0);
		await page.waitForTimeout(4_000);
		expect(ctx.connect.transfers()).toEqual([]);
		expect(ctx.connect.plays().filter((p) => p.status !== 404)).toEqual([]);
		expect(ctx.desktop.launches.length).toBe(1);
		await expectClean(ctx);
	});

	test("after signing out and back in during the wait, Play still works", async ({ page }) => {
		// The first session's wait is shared with the new session's Play and reports
		// "cancelled", so Play silently does nothing (no playback, no banner).
		// The first device poll after the launch takes 8 s, so session 1's wait is still running
		// when session 2 presses Play; this PC comes online 7 s after the launch.
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: 7_000, slowDevicesAfterLaunch: { ms: 8_000, count: 1 } } });
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		await expect.poll(() => ctx.connect.requests.filter((r) => r.path === "/me/player/devices").length).toBe(2);
		await page.getByRole("button", { name: "Sign out" }).first().click();
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		const authorize = await expect
			.poll(async () => (await openedUrls(ctx.desktop)).find((u) => u.startsWith("https://accounts.spotify.com/authorize")) ?? "")
			.not.toBe("")
			.then(async () => (await openedUrls(ctx.desktop)).find((u) => u.startsWith("https://accounts.spotify.com/authorize"))!);
		const state = new URL(authorize).searchParams.get("state");
		await ctx.desktop.emit("oauth-callback", { url: `http://127.0.0.1:43821/callback?code=again&state=${state}` });
		await expect(playButton(page)).toBeVisible();
		await playButton(page).click();
		// This PC has been online for a while now; Play should end up playing there.
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
	});

	test("if Spotify quits soon after starting, Play starts it again", async ({ page }) => {
		// The 30 s cooldown also applies after Spotify came online and went away again, so Play
		// waits 25 s for an app that isn't running and then says it "hasn't come online".
		const ctx = await setup(page);
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		ctx.connect.setOnline(THIS_PC, false);
		await expect(playButton(page)).toBeVisible({ timeout: 10_000 });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect.poll(() => ctx.desktop.launches.length, { timeout: 5_000 }).toBe(2);
	});
});

test.describe("when Spotify can't be started", () => {
	test("not installed: explains, offers Get Spotify and another device, and transfers nothing [all sizes]", async ({ page }) => {
		const ctx = await setup(page, { launch: "not_installed" });
		await playButton(page).click();
		const alert = banner(page);
		await expect(alert).toContainText("Spotify isn't installed on this PC, so there's nothing to play on.");
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([]);
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		expect(overflow, "page overflow with the banner").toBeLessThanOrEqual(1);
		await noSeriousA11y(page, "not installed banner");

		await alert.getByRole("button", { name: "Get Spotify" }).click();
		await expect.poll(() => openedUrls(ctx.desktop)).toEqual(["https://www.spotify.com/download/"]);
		await alert.getByRole("button", { name: "Choose another device" }).click();
		await expect(devicesDialog(page)).toBeVisible();
		await expect(devicesDialog(page).getByText(/no devices found/i)).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(devicesDialog(page)).toBeHidden();

		// Dismiss, then try again: a failed start isn't held back by the 30 s cooldown.
		await alert.getByRole("button", { name: "Dismiss" }).click();
		await expect(banner(page)).toHaveCount(0);
		await playButton(page).click();
		await expect(banner(page)).toContainText("Spotify isn't installed");
		expect(ctx.desktop.launches.length).toBe(2);
		expect(ctx.connect.transfers()).toEqual([]);
		await expectClean(ctx);
	});

	test("another launch error shows the no-device banner and transfers nothing", async ({ page }) => {
		const ctx = await setup(page, { launch: "error" });
		await playButton(page).click();
		const alert = banner(page);
		await expect(alert).toContainText("No active Spotify device.");
		await expect(alert.getByRole("button", { name: "Open Spotify" })).toBeVisible();
		await expect(alert.getByRole("button", { name: "Choose a device" })).toBeVisible();
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([]);
		await expectClean(ctx);
	});

	test("never comes online: after the wait, says so and offers Open Spotify / Choose a device", async ({ page }) => {
		const ctx = await setup(page, { clock: true, connect: { pcOnlineAfterMs: null } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		// Still waiting well before the 25 s timeout.
		await page.clock.fastForward(10_000);
		await expect(launchingStatus(page)).toBeVisible();
		await page.clock.fastForward(16_000);
		const alert = banner(page);
		await expect(alert).toContainText("Spotify started but hasn't come online. If it's asking you to sign in, open it once.");
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.connect.transfers()).toEqual([]);
		await noSeriousA11y(page, "hasn't come online banner");

		await alert.getByRole("button", { name: "Choose a device" }).click();
		await expect(devicesDialog(page)).toBeVisible();
		await page.keyboard.press("Escape");
		await alert.getByRole("button", { name: "Open Spotify" }).click();
		await expect.poll(() => openedUrls(ctx.desktop)).toEqual(["spotify:"]);
		// Opening Spotify brings it online: it is picked up without another launch.
		ctx.connect.setOnline(THIS_PC, true);
		await expect.poll(() => ctx.connect.transfers(), { timeout: 15_000 }).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		expect(ctx.desktop.launches.length).toBe(1);
		await expectClean(ctx);
	});

	test("Play again within 30 s waits again without a second launch; later it launches again", async ({ page }) => {
		const ctx = await setup(page, { clock: true, connect: { pcOnlineAfterMs: null } });
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		await page.clock.fastForward(26_000);
		await expect(banner(page)).toContainText("hasn't come online");
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		expect(ctx.desktop.launches.length).toBe(1);
		await page.clock.fastForward(26_000);
		await expect(banner(page)).toContainText("hasn't come online");
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(2);
		await expectClean(ctx);
	});

	test("the wait gives up after 25 s even if a devices request hangs", async ({ page }) => {
		// autostart.ts only checks the deadline between polls; a request that never answers
		// keeps "Starting Spotify…" up (and every Play press waiting on it) indefinitely.
		const ctx = await setup(page, { clock: true, connect: { pcOnlineAfterMs: null, slowDevicesAfterLaunch: { ms: 120_000, count: 1 } } });
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		// The first poll after the launch is now in flight and doesn't answer for two minutes.
		await expect.poll(() => ctx.connect.requests.filter((r) => r.path === "/me/player/devices").length).toBe(2);
		await page.clock.fastForward(30_000);
		await expect(launchingStatus(page)).toHaveCount(0, { timeout: 5_000 });
		await expect(banner(page)).toContainText("hasn't come online");
	});
});

test.describe("a phone is online but no computer", () => {
	test("Spotify is still started on this PC and plays there", async ({ page }) => {
		const ctx = await setup(page, { connect: { online: [PHONE] } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		expect(ctx.connect.plays().at(-1)?.params.device_id).toBe(THIS_PC.id);
		await expectClean(ctx);
	});

	test("if Spotify isn't installed, it falls back to the phone without a banner", async ({ page }) => {
		const ctx = await setup(page, { launch: "not_installed", connect: { online: [PHONE] } });
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible();
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [PHONE.id], play: false }]);
		expect(ctx.connect.plays().at(-1)?.params.device_id).toBe(PHONE.id);
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});

	test("if Spotify never comes online, it falls back to the phone after the wait", async ({ page }) => {
		const ctx = await setup(page, { clock: true, connect: { online: [PHONE], pcOnlineAfterMs: null } });
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([]);
		await page.clock.fastForward(26_000);
		await expect(pauseButton(page)).toBeVisible();
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [PHONE.id], play: false }]);
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});
});

test.describe("devices dialog", () => {
	test("Start Spotify in the background launches, moves playback without playing, and closes [all sizes]", async ({ page }) => {
		const ctx = await setup(page);
		await devicesButton(page).click();
		const dialog = devicesDialog(page);
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText("No devices found. Start Spotify on this PC in the background, or open it on your phone or speaker and refresh.")).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Play in this browser" })).toHaveCount(0);
		await startButton(page).click();
		const busy = dialog.getByRole("button", { name: "Starting Spotify…" });
		await expect(busy).toBeDisabled();
		await noSeriousA11y(page, "devices dialog while starting");
		await expect(dialog).toBeHidden({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		expect(ctx.connect.plays()).toEqual([]);
		await expect(playButton(page)).toBeVisible();
		await expect(launchingStatus(page)).toHaveCount(0);
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});

	test("while Play is starting Spotify, the dialog's button shows it's busy and shares the launch", async ({ page }) => {
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: 3_000 } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await devicesButton(page).click();
		await expect(devicesDialog(page).getByRole("button", { name: "Starting Spotify…" })).toBeDisabled();
		await expect(pauseButton(page)).toBeAttached({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		await expectClean(ctx);
	});

	test("if Spotify isn't installed, the dialog itself says so", async ({ page }) => {
		// The banner is set behind the modal dialog; the dialog shows nothing and stays open.
		await setup(page, { launch: "not_installed" });
		await devicesButton(page).click();
		await startButton(page).click();
		await expect(startButton(page)).toBeEnabled();
		await expect(devicesDialog(page).getByText(/isn't installed/i)).toBeVisible({ timeout: 3_000 });
	});

	test("with Spotify already online on this PC, the button doesn't start it a second time", async ({ page }) => {
		// Starting Spotify.exe again while it runs can bring its window to the front on Windows.
		const ctx = await setup(page, { connect: { online: [THIS_PC] } });
		await devicesButton(page).click();
		const pc = devicesDialog(page).getByRole("button", { name: new RegExp(THIS_PC.name) });
		await expect(pc).toBeVisible();
		// Either button gets music onto this PC; neither should start Spotify again.
		if (await startButton(page).isVisible()) await startButton(page).click();
		else await pc.click();
		await expect(devicesDialog(page)).toBeHidden({ timeout: 10_000 });
		expect(ctx.connect.transfers().map((t) => t.device_ids[0])).toEqual([THIS_PC.id]);
		expect(ctx.desktop.launches).toEqual([]);
	});
});

test.describe("setting", () => {
	test("is in Settings → Stats & playback, on by default, and turning it off brings back the old banner", async ({ page }) => {
		const ctx = await setup(page, { path: "/settings" });
		const toggle = page.getByRole("switch", { name: "Start Spotify in the background" });
		await expect(toggle).toHaveAttribute("aria-checked", "true");
		await expect(toggle).toHaveAccessibleDescription(
			"When you press Play and nothing is playing on this PC, Statsify starts the Spotify app hidden in the tray and plays there. You never need to open Spotify's window. Spotify must be installed and signed in.",
		);
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-checked", "false");
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ss.settings") ?? "{}").state?.startSpotifyHidden)).toBe(false);

		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview", exact: true }).click();
		await playButton(page).click();
		const alert = banner(page);
		await expect(alert).toContainText("No active Spotify device.");
		await expect(alert.getByRole("button", { name: "Open Spotify" })).toBeVisible();
		await expect(alert.getByRole("button", { name: "Choose a device" })).toBeVisible();
		await expect(launchingStatus(page)).toHaveCount(0);
		await alert.getByRole("button", { name: "Choose a device" }).click();
		await expect(devicesDialog(page)).toBeVisible();
		await expect(startButton(page)).toHaveCount(0);
		await expect(devicesDialog(page).getByRole("button", { name: "Open the Spotify app" })).toBeVisible();
		await page.keyboard.press("Escape");

		// Turned back on (and kept across a reload), Play starts Spotify again.
		await page.goto("/settings");
		await expect(toggle).toHaveAttribute("aria-checked", "false");
		await toggle.click();
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview", exact: true }).click();
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		await expectClean(ctx);
	});

	test("off: Play never starts Spotify", async ({ page }) => {
		const ctx = await setup(page, { scenario: { settings: { startSpotifyHidden: false } } });
		await playButton(page).click();
		await expect(banner(page)).toContainText("No active Spotify device.");
		await page.waitForTimeout(1_500);
		expect(ctx.desktop.launches).toEqual([]);
		expect(ctx.connect.transfers()).toEqual([]);
		await expectClean(ctx);
	});

	test("off: the empty devices dialog doesn't point to a button it doesn't show", async ({ page }) => {
		await setup(page, { scenario: { settings: { startSpotifyHidden: false } } });
		await devicesButton(page).click();
		await expect(startButton(page)).toHaveCount(0);
		await expect(devicesDialog(page).getByText(/no devices found/i)).not.toContainText("in the background");
	});
});

test.describe("web build (no desktop bridge)", () => {
	test("never starts Spotify; the dialog offers Play in this browser instead [all sizes]", async ({ page }) => {
		const ctx = await setup(page, { desktop: false });
		// A bridge that shows up after start-up must not be used either (IS_DESKTOP is read once).
		await page.evaluate(() => {
			const w = window as unknown as Record<string, unknown>;
			const calls: string[] = [];
			w.__lateCalls = calls;
			w.__TAURI_INTERNALS__ = {
				invoke: (cmd: string) => {
					calls.push(cmd);
					return Promise.reject(new Error("no"));
				},
				transformCallback: () => 0,
				metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
			};
		});
		await playButton(page).click();
		const alert = banner(page);
		await expect(alert).toContainText("No active Spotify device.");
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.connect.transfers()).toEqual([]);

		await alert.getByRole("button", { name: "Choose a device" }).click();
		const dialog = devicesDialog(page);
		await expect(dialog.getByText("No devices found. Open Spotify on your PC, phone or speaker, then refresh.")).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Play in this browser" })).toBeVisible();
		await expect(startButton(page)).toHaveCount(0);
		await page.keyboard.press("Escape");
		expect(await page.evaluate(() => (window as unknown as { __lateCalls: string[] }).__lateCalls)).toEqual([]);

		await page.goto("/settings");
		await expect(page.getByRole("switch", { name: "Resume songs where they stopped" })).toBeVisible();
		await expect(page.getByRole("switch", { name: "Start Spotify in the background" })).toHaveCount(0);
		expect(ctx.errors).toEqual([]);
	});
});

test.describe("accessibility", () => {
	test("the starting status is a polite status, announced, and passes axe [all sizes]", async ({ page }) => {
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: null } });
		await playButton(page).click();
		const status = launchingStatus(page);
		await expect(status).toBeVisible();
		await expect(page.locator('[aria-live="polite"][aria-atomic="true"]')).toHaveText("Starting Spotify in the background");
		await noSeriousA11y(page, "starting status");
		// It's a status, not an alert (the banners, checked with axe above, are alerts).
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});
});
