import { expect, test, type Page } from "@playwright/test";
import { mockSpotify } from "./mock-spotify";

// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring here
test.beforeEach(({}, info) => {
	if (info.project.name !== "desktop" && !info.title.includes("[all sizes]")) test.skip();
});

/** The figures update just after the controls (a deferred render): wait for them to catch up. */
const settled = (page: Page) => expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

const tile = (page: Page, label: string) => page.getByRole("region", { name: "Totals" }).locator("div.card").filter({ hasText: label }).locator("p.text-3xl");

function trackErrors(page: Page) {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error" && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text());
	});
	return errors;
}

test.describe("streams (demo history)", () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	});

	test("every range shows totals and a chart with the right buckets [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await page.goto("/streams");
		await expect(page.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
		const range = page.getByRole("radiogroup", { name: "Time range" });
		await expect(range.getByRole("radio", { name: "1 week" })).toHaveAttribute("aria-checked", "true");

		const counts: Record<string, number> = {};
		for (const [label, rows, title] of [
			["24 hours", [24, 25], "Last 24 hours"],
			["1 week", [8, 8], "Last week"],
			["1 month", [29, 32], "Last month"],
			["6 months", [26, 28], "Last 6 months"],
			["1 year", [13, 13], "Last year"],
		] as const) {
			await range.getByRole("radio", { name: label }).click();
			await expect(page).toHaveURL(new RegExp(`range=${{ "24 hours": "24h", "1 week": "1w", "1 month": "1m", "6 months": "6m", "1 year": "1y" }[label]}`));
			await expect(page.getByRole("region", { name: `Streams · ${title}` })).toBeVisible();
			await settled(page);
			counts[label] = Number((await tile(page, "Streams").textContent())!.replace(/\D/g, ""));
			// The table view lists one row per bucket.
			await page.getByRole("region", { name: /^Streams · / }).getByRole("button", { name: "Table" }).click();
			const n = await page.getByRole("region", { name: /^Streams · / }).locator("tbody tr").count();
			expect(n, label).toBeGreaterThanOrEqual(rows[0]);
			expect(n, label).toBeLessThanOrEqual(rows[1]);
			await page.getByRole("region", { name: /^Streams · / }).getByRole("button", { name: "Chart" }).click();
		}
		// Longer windows never hold fewer streams.
		expect(counts["24 hours"]).toBeLessThanOrEqual(counts["1 week"]);
		expect(counts["1 week"]).toBeLessThanOrEqual(counts["1 month"]);
		expect(counts["1 month"]).toBeLessThanOrEqual(counts["6 months"]);
		expect(counts["6 months"]).toBeLessThanOrEqual(counts["1 year"]);
		expect(counts["1 year"]).toBeGreaterThan(100);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
		expect(errors).toEqual([]);
	});

	test("a custom date range, the play log and CSV export", async ({ page }) => {
		await page.goto("/streams?range=custom&from=2020-01-01&to=2020-01-01");
		// Long before the demo's history: an empty period, explained.
		await expect(page.getByRole("heading", { name: "No streams in this period" })).toBeVisible();

		const today = new Date();
		const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
		const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 20);
		await page.getByLabel("From").fill(iso(from));
		await page.getByLabel("to", { exact: true }).fill(iso(today));
		await expect(page).toHaveURL(new RegExp(`from=${iso(from)}&to=${iso(today)}`));
		// Wait for the page to show the new range itself (the address changes first).
		const title = await page.evaluate(
			([a, b]) => `Streams · ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(a))} – ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(b))}`,
			[from.getTime(), today.getTime()],
		);
		await expect(page.getByRole("region", { name: title })).toBeVisible();
		await settled(page);
		const total = Number((await page.getByText(/^[\d,]+ plays, newest first$/).textContent())!.replace(/\D/g, ""));
		expect(total).toBeGreaterThan(50);

		const log = page.getByRole("region", { name: "Every play" });
		await expect(log.getByRole("listitem")).toHaveCount(50);
		await log.getByRole("button", { name: /Show more/ }).click();
		await expect(log.getByRole("listitem")).toHaveCount(Math.min(total, 250));

		const [download] = await Promise.all([page.waitForEvent("download"), log.getByRole("button", { name: "Export CSV" }).click()]);
		expect(download.suggestedFilename()).toBe(`streams-${iso(from)}-to-${iso(today)}.csv`);
		const csv = await (await download.createReadStream()).toArray();
		const lines = Buffer.concat(csv).toString("utf8").trim().split("\n");
		expect(lines[0]).toBe("played_at,track,artist,album,ms_played,spotify_uri,skipped,shuffle,platform,country");
		expect(lines.length - 1).toBe(total);
	});

	test("bad dates in the address fall back to a sensible range", async ({ page }) => {
		const errors = trackErrors(page);
		await page.goto("/streams?range=nonsense&from=2025-02-30&to=x");
		await expect(page.getByRole("radio", { name: "1 week" })).toHaveAttribute("aria-checked", "true");
		await page.goto("/streams?range=custom&from=2025-02-30");
		await expect(page.getByRole("region", { name: "Totals" })).toBeVisible();
		expect(errors).toEqual([]);
	});
});

test.describe("streams (signed in)", () => {
	test("plays are saved when the app opens, survive a reload and aren't counted twice", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page);
		await page.goto("/streams?range=24h");
		// The fake account's 50 most recent plays are all within the last three hours.
		await expect(tile(page, "Streams")).toHaveText("50");
		await expect(page.getByText(/New plays saved/)).toBeVisible();
		expect(log.requests.some((r) => r.path.startsWith("/me/player/recently-played"))).toBe(true);

		await page.reload();
		await expect(tile(page, "Streams")).toHaveText("50");
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect(page.getByText("You're up to date")).toBeVisible();
		await expect(tile(page, "Streams")).toHaveText("50");

		const recent = page.getByRole("region", { name: "Every play" }).getByRole("listitem").first();
		await expect(recent).toContainText("Track 1");
		expect(errors).toEqual([]);
	});

	test("a new account with nothing played explains how history fills up", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/streams");
		await expect(page.getByRole("heading", { name: "No listening history yet" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Import your Spotify history" })).toBeVisible();
	});
});
