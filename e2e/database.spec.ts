/**
 * The listening-history database when it misbehaves, on the fake desktop: slow, failing, hanging
 * or answering garbage, and the page reloading part-way through a save. The database is kept in
 * the test (`fake-history.ts`), so it outlasts reloads like the real file, and every test checks
 * the one rule that matters: no play is ever lost. The history afterwards is the history before
 * plus the plays that were added, and what the app shows is what the database holds.
 */
import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop, type FakeDesktop } from "./fake-desktop";
import type { PlayRow } from "./fake-history";
import { trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

const HOUR = 3_600_000;
const T0 = Date.UTC(2024, 0, 1);
const FLAG_ESTIMATED = 16;

/** `n` plays saved before the test, one an hour from New Year's Day 2024. */
function saved(n: number): PlayRow[] {
	return Array.from({ length: n }, (_, i): PlayRow => [
		T0 + i * HOUR,
		200_000,
		`Saved song ${i % 40}`,
		`Saved artist ${i % 9}`,
		"Saved album",
		`spotify:track:saved${i % 40}`,
		32,
		"windows",
		"GB",
		null,
		200_000,
	]);
}

/** An Extended streaming history file with `n` plays, one a minute from `from`. */
function exportFile(n: number, from = Date.UTC(2019, 0, 1), name = "Streaming_History_Audio_2019.json") {
	const plays = Array.from({ length: n }, (_, i) => ({
		ts: new Date(from + i * 60_000).toISOString(),
		ms_played: 150_000,
		master_metadata_track_name: `Imported song ${i % 300}`,
		master_metadata_album_artist_name: `Imported artist ${i % 50}`,
		master_metadata_album_album_name: "Imported album",
		spotify_track_uri: `spotify:track:imported${i % 300}`,
		platform: "Windows 10",
		conn_country: "SE",
		reason_end: "trackdone",
		skipped: null,
		shuffle: false,
		offline: false,
	}));
	return { name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(plays)) };
}

const key = (r: PlayRow) =>
	[Math.trunc(r[0]), Math.trunc(r[1]), r[5] ?? "", r[2], r[3], r[4], r[6], r[7] ?? "", r[8] ?? ""].join("|");

/** What `after` holds beyond `before`; fails if a play of `before` is missing from `after`. */
function added(before: PlayRow[], after: PlayRow[]): PlayRow[] {
	const left = new Map<string, number>();
	for (const r of after) left.set(key(r), (left.get(key(r)) ?? 0) + 1);
	const lost = before.filter((r) => {
		const n = left.get(key(r)) ?? 0;
		if (n === 0) return true;
		left.set(key(r), n - 1);
		return false;
	});
	expect(lost.map(key), "plays lost").toEqual([]);
	const seen = new Map<string, number>();
	for (const r of before) seen.set(key(r), (seen.get(key(r)) ?? 0) + 1);
	return after.filter((r) => {
		const n = seen.get(key(r)) ?? 0;
		if (n === 0) return true;
		seen.set(key(r), n - 1);
		return false;
	});
}

/** Plays the app saved from Spotify's "recently played" (an estimated length, in the last hours). */
const synced = (r: PlayRow) => (r[6] & FLAG_ESTIMATED) !== 0 && r[0] > Date.now() - 12 * HOUR;
const imported = (r: PlayRow) => r[2].startsWith("Imported song");

/** The database's plays for the test account. */
const stored = (desktop: FakeDesktop) => desktop.history.plays("me") ?? [];

const commands = async (desktop: FakeDesktop, cmd: string) =>
	(await desktop.calls()).filter((c) => c.cmd === cmd).length;

/** Texts that say there is no history, or nudge to import one: never right while it is still opening. */
const NO_HISTORY = [
	/No listening history yet/,
	/Unlock the full picture/,
	/Want lifetime minutes\?/,
	/All time comes from your listening history/,
	/So far these are only the plays/,
];

async function expectNoClaimOfNoHistory(page: Page) {
	for (const text of NO_HISTORY) await expect(page.getByText(text)).toHaveCount(0);
}

/** The app shows the history the database holds: its play count on the Import page, in both places. */
async function expectShowsStored(page: Page, desktop: FakeDesktop) {
	await page.getByRole("link", { name: "Import history" }).first().click();
	const plays = stored(desktop).length.toLocaleString("en-US");
	await expect(
		page
			.getByRole("definition")
			.filter({ hasText: new RegExp(`^${plays}$`) })
			.first(),
	).toBeVisible();
	await expect(page.getByText(/^Saved on this PC in/)).toContainText(`· ${plays} plays ·`);
}

test.describe("the history database on the desktop", () => {
	test("opening slowly: pages say it is loading, never that there is none, and nothing is saved until it opens", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const before = saved(300);
		const desktop = await fakeDesktop(page, {
			history: { me: before },
			faults: { history_load: { delayMs: 12_000, times: 1 } },
		});
		await mockSpotify(page);
		await page.goto("/streams");
		const loading = page.getByRole("status", { name: "Loading your history" });
		await expect(loading).toBeVisible();
		const until = Date.now() + 8_000;
		const nav = page.getByRole("navigation", { name: /main/i });
		for (const name of ["Insights", "Overview", "Top charts", "Streams"]) {
			await nav.getByRole("link", { name, exact: true }).click();
			if (name === "Top charts") await page.getByRole("radio", { name: "All time" }).click();
			await expectNoClaimOfNoHistory(page);
		}
		while (Date.now() < until) {
			await expectNoClaimOfNoHistory(page);
			await page.waitForTimeout(500);
		}
		// Spotify's recently played was fetched meanwhile, but nothing was written over the
		// history that hadn't been read.
		expect(await commands(desktop, "history_apply")).toBe(0);
		await expect(loading).toHaveCount(0, { timeout: 10_000 });
		await expect.poll(() => added(before, stored(desktop)).length).toBeGreaterThan(0);
		expect(added(before, stored(desktop)).every(synced)).toBe(true);
		await expectShowsStored(page, desktop);
		expect(errors).toEqual([]);
	});

	for (const [why, refusal] of [
		["in use by another program", "The history database is in use by another program (database is locked)."],
		[
			"from a newer Statsify",
			"This history file is from a newer version of Statsify (schema 4). Update Statsify to use it.",
		],
	]) {
		test(`failing to open (${why}): every history page says so, nothing is saved, and Try again opens it`, async ({
			page,
		}) => {
			const before = saved(120);
			const desktop = await fakeDesktop(page, {
				history: { me: before },
				faults: { history_load: { error: refusal, times: 1 } },
			});
			await mockSpotify(page);
			await page.goto("/streams");
			const unavailable = page.getByRole("alert").filter({ hasText: "couldn't be opened" });
			await expect(unavailable).toContainText(refusal);
			await expectNoClaimOfNoHistory(page);
			const nav = page.getByRole("navigation", { name: /main/i });
			for (const name of ["Insights", "Top charts", "Overview"]) {
				await nav.getByRole("link", { name, exact: true }).click();
				if (name === "Top charts") await page.getByRole("radio", { name: "All time" }).click();
				if (name !== "Overview") await expect(unavailable).toBeVisible();
				await expectNoClaimOfNoHistory(page);
			}
			await nav.getByRole("link", { name: "Streams", exact: true }).click();
			expect(await commands(desktop, "history_apply")).toBe(0);
			await page.getByRole("button", { name: "Try again" }).click();
			await expect(unavailable).toHaveCount(0);
			await page.getByRole("button", { name: "Save new plays now" }).click();
			await expect.poll(() => added(before, stored(desktop)).length).toBeGreaterThan(0);
			expect(added(before, stored(desktop)).every(synced)).toBe(true);
			await expectShowsStored(page, desktop);
		});
	}

	test("a save that went through although its answer was lost is not made twice", async ({ page }) => {
		const before = saved(60);
		const desktop = await fakeDesktop(page, { history: { me: before } });
		desktop.history.lostAnswers = 1;
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByText(/^Couldn't save new plays: The history task failed/)).toBeVisible();
		expect(added(before, stored(desktop))).toHaveLength(50);
		// The app takes the save for failed and makes it again: the database says it holds another
		// history than the one the change was made on, so the app reads it again first.
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect(page.getByText("You're up to date")).toBeVisible();
		expect(added(before, stored(desktop))).toHaveLength(50);
		await expectShowsStored(page, desktop);
	});

	test("never answering: the rest of the app works, history pages say what is happening, and nothing is saved", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const before = saved(50);
		const desktop = await fakeDesktop(page, { history: { me: before }, faults: { history_load: { hang: true } } });
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByRole("status", { name: "Loading your history" })).toBeVisible();
		await expect(page.getByText(/taking longer than usual/i)).toBeVisible({ timeout: 20_000 });
		await expectNoClaimOfNoHistory(page);
		const nav = page.getByRole("navigation", { name: /main/i });
		await nav.getByRole("link", { name: "Library", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await nav.getByRole("link", { name: "Top charts", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: /Your top tracks/ })).toBeVisible();
		expect(await commands(desktop, "history_apply")).toBe(0);
		expect(stored(desktop)).toEqual(before);
		expect(errors).toEqual([]);
	});

	test("answering garbage: the history isn't taken for empty or overwritten, and opens once the answer is right", async ({
		page,
	}) => {
		const before = saved(80);
		const desktop = await fakeDesktop(page, { history: { me: before } });
		desktop.history.setCorrupt("me", true);
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByRole("alert").filter({ hasText: "couldn't be opened" })).toContainText("incomplete history");
		await expectNoClaimOfNoHistory(page);
		// The start-up save of recently played was refused before it reached the database.
		await page.waitForTimeout(1_000);
		expect(await commands(desktop, "history_apply")).toBe(0);
		desktop.history.setCorrupt("me", false);
		await page.getByRole("button", { name: "Try again" }).click();
		await expect(page.getByRole("alert").filter({ hasText: "couldn't be opened" })).toHaveCount(0);
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect.poll(() => added(before, stored(desktop)).length).toBeGreaterThan(0);
		await expectShowsStored(page, desktop);
	});

	test("a save of new plays that fails is made by the next one, once", async ({ page }) => {
		const before = saved(60);
		const desktop = await fakeDesktop(page, {
			history: { me: before },
			faults: { history_apply: { error: "The disk is full (database or disk is full).", times: 1 } },
		});
		await mockSpotify(page);
		await page.goto("/streams");
		await expect.poll(() => commands(desktop, "history_apply")).toBe(1);
		expect(stored(desktop)).toEqual(before);
		// The database refused it, not Spotify: the page says which.
		await expect(page.getByText(/^Couldn't save new plays: The disk is full/)).toBeVisible();
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect.poll(() => added(before, stored(desktop)).length).toBe(50);
		expect(added(before, stored(desktop)).every(synced)).toBe(true);
		await expectShowsStored(page, desktop);
	});

	test("a slow save of new plays: asked again meanwhile, the plays are saved once", async ({ page }) => {
		const before = saved(60);
		const desktop = await fakeDesktop(page, {
			history: { me: before },
			faults: { history_apply: { delayMs: 6_000, times: 1 } },
		});
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByRole("status").filter({ hasText: "Saving new plays…" })).toBeVisible();
		await page
			.getByRole("navigation", { name: /main/i })
			.getByRole("link", { name: "Import history", exact: true })
			.click();
		await expect(page.getByRole("button", { name: "Save new plays now" })).toBeDisabled();
		await expect.poll(() => added(before, stored(desktop)).length, { timeout: 15_000 }).toBe(50);
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect(page.getByText("You're up to date")).toBeVisible();
		expect(added(before, stored(desktop)).length).toBe(50);
		await expectShowsStored(page, desktop);
	});

	test("an import whose save fails changes nothing, and importing again works", async ({ page }) => {
		const before = saved(40);
		const desktop = await fakeDesktop(page, { history: { me: before } });
		await mockSpotify(page);
		await page.goto("/import");
		await expect.poll(() => added(before, stored(desktop)).length).toBe(50);
		const withSynced = stored(desktop);
		await desktop.setFault("history_apply", {
			error: "The history database file can't be written to (attempt to write a readonly database).",
			times: 1,
		});
		await page.locator('input[type="file"]').setInputFiles(exportFile(500));
		await expect(page.getByRole("alert")).toContainText("can't be written to");
		expect(stored(desktop)).toEqual(withSynced);
		await page.locator('input[type="file"]').setInputFiles(exportFile(500));
		await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
		const fresh = added(withSynced, stored(desktop));
		expect(fresh).toHaveLength(500);
		expect(fresh.every(imported)).toBe(true);
		await expectShowsStored(page, desktop);
	});

	test("a slow import save finishes, and the plays synced meanwhile are kept too", async ({ page }) => {
		const before = saved(40);
		const desktop = await fakeDesktop(page, { history: { me: before } });
		await mockSpotify(page);
		await page.goto("/import");
		await expect.poll(() => added(before, stored(desktop)).length).toBe(50);
		await desktop.setFault("history_apply", { delayMs: 6_000, times: 1 });
		await page.locator('input[type="file"]').setInputFiles(exportFile(500));
		await expect(page.getByText("Reading your history…")).toBeVisible();
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible({ timeout: 15_000 });
		const fresh = added(before, stored(desktop));
		expect(fresh.filter(imported)).toHaveLength(500);
		expect(fresh.filter((r) => !imported(r)).every(synced)).toBe(true);
		await expectShowsStored(page, desktop);
	});

	test("reloading while new plays are being saved: the history is the one before or after, whole", async ({ page }) => {
		const before = saved(60);
		const desktop = await fakeDesktop(page, {
			history: { me: before },
			faults: { history_apply: { delayMs: 4_000, times: 1 } },
		});
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByRole("status").filter({ hasText: "Saving new plays…" })).toBeVisible();
		await page.reload();
		await expect.poll(() => added(before, stored(desktop)).length).toBe(50);
		expect(added(before, stored(desktop)).every(synced)).toBe(true);
		await expectShowsStored(page, desktop);
	});

	test("reloading part-way through saving a large import in parts leaves the history as it was, and importing again saves all of it", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		// A first import into an account with no history yet (and nothing recently played to save
		// first): the whole history is written, in parts.
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { empty: true });
		await page.goto("/import");
		// The second part is on its way when the page goes.
		await desktop.setFault("history_stage", { delayMs: 3_000 });
		const big = exportFile(120_000);
		await page.locator('input[type="file"]').setInputFiles(big);
		await expect.poll(() => commands(desktop, "history_stage"), { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
		await page.reload();
		await expect(page.getByRole("heading", { level: 1, name: "Import your listening history" })).toBeVisible();
		await page.waitForTimeout(4_000);
		expect(desktop.history.plays("me")).toBeNull();
		await desktop.setFault("history_stage", null);
		await page.locator('input[type="file"]').setInputFiles(big);
		await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible({ timeout: 60_000 });
		expect(stored(desktop)).toHaveLength(120_000);
		expect(stored(desktop).every(imported)).toBe(true);
		await expectShowsStored(page, desktop);
	});
});
