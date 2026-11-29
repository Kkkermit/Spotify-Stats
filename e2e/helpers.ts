/**
 * Helpers shared by the end-to-end specs: running a spec on the desktop project only, demo-mode
 * set-up, error tracking and the axe accessibility check.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Run this file's tests on the desktop project only, except tests whose title contains
 * "[all sizes]", which also run on tablet and phone. Call once at the top of a spec.
 */
export function desktopOnlyUnlessAllSizes(): void {
	// eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring here
	test.beforeEach(({}, info) => {
		if (info.project.name !== "desktop" && !info.title.includes("[all sizes]")) test.skip();
	});
}

/** Open `path` in demo mode, skipping the landing page. */
export async function enterDemo(page: Page, path = "/"): Promise<void> {
	await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	await page.goto(path);
}

/**
 * Demo mode with full motion and these settings. Seeded once per test (not on every load), so
 * choices made in the app survive reloads. Call before page.goto().
 */
export async function seedDemo(page: Page, settings: Record<string, unknown> = {}): Promise<void> {
	await page.addInitScript((s) => {
		if (sessionStorage.getItem("seeded")) return;
		sessionStorage.setItem("seeded", "1");
		localStorage.setItem("ss.demo", "true");
		localStorage.setItem("ss.settings", JSON.stringify({ state: { motion: "full", ...s }, version: 2 }));
	}, settings);
}

/** Collect uncaught errors and console errors (failed resource loads aside). Assert it stays empty. */
export function trackErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error" && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text());
	});
	return errors;
}

/** Let entrance animations finish, so contrast is measured at full opacity. */
export async function settleAnimations(page: Page): Promise<void> {
	await page.waitForFunction(() =>
		document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
	);
}

/** Wait until deferred work (anything marked aria-busy) has settled. */
export async function settled(page: Page): Promise<void> {
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

/** The WCAG levels the app conforms to: 2.0, 2.1 and 2.2, A and AA (2.2 adds target size). */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** No serious or critical WCAG 2.2 A/AA violations (axe). Embedded Spotify players are excluded. */
export async function noSeriousA11y(page: Page, label: string): Promise<void> {
	await settleAnimations(page);
	const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe").analyze();
	const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
	expect(
		serious.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ")} – ${v.help}`),
	).toEqual([]);
}
