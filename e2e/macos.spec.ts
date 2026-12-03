import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { noSeriousA11y, seedDemo, trackErrors } from "./helpers";

/**
 * The macOS desktop app, through the fake desktop playing a Mac (`os: "macos"`): the window keeps
 * the system's frame (src-tauri/tauri.macos.conf.json), so the title bar has no buttons of its own
 * and leaves its top-left corner to the traffic lights; full screen is the system's (the green
 * button, ⌃⌘F from the app menu); the red button follows "Keep running in the menu bar". How the
 * real frame looks (corners, shadow, where the lights sit) needs a Mac.
 */

/** Where macOS draws the traffic lights, with room around them: 12 px in, three 14 px buttons 6 px apart. */
const LIGHTS = { width: 80, height: 36 };

async function openMac(page: Page, settings: Record<string, unknown> = {}, path = "/") {
	const desktop = await fakeDesktop(page, { os: "macos" });
	await seedDemo(page, settings);
	await page.goto(path);
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	return desktop;
}

/** The window's own title bar (the only drag region that takes its whole subtree). */
const macBar = (page: Page) => page.locator('[data-tauri-drag-region="deep"]');

/** Whatever could take a click or focus under the traffic lights, from the top of the stack down. */
const controlsUnderLights = (page: Page) =>
	page.evaluate(({ width, height }) => {
		const interactive =
			'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="switch"], [role="menuitem"]';
		const found = new Set<string>();
		for (let x = 0; x < width; x += 4) {
			for (let y = 0; y < height; y += 4) {
				for (const el of document.elementsFromPoint(x, y)) {
					if (el.matches(interactive)) found.add(el.getAttribute("aria-label") ?? el.textContent?.trim() ?? el.tagName);
				}
			}
		}
		return [...found];
	}, LIGHTS);

type Desktop = Awaited<ReturnType<typeof fakeDesktop>>;

/** Window commands the page sent, in order. */
const windowCalls = async (desktop: Desktop, names: string[]) =>
	(await desktop.calls()).map((c) => c.cmd).filter((cmd) => names.some((n) => cmd === `plugin:window|${n}`));

/** macOS takes the window in or out of full screen itself (the green button, ⌃⌘F), then reports its new size. */
async function nativeFullscreen(desktop: Desktop, on: boolean) {
	await desktop.setWindow({ fullscreen: on });
	await desktop.emit("tauri://resize", { width: 1366, height: 768 });
}

/** Signed out, with these settings: the landing page. */
async function openSignedOut(page: Page, settings: Record<string, unknown>) {
	const desktop = await fakeDesktop(page, { os: "macos" });
	await page.addInitScript((s) => {
		if (sessionStorage.getItem("seeded")) return;
		sessionStorage.setItem("seeded", "1");
		localStorage.setItem("ss.settings", JSON.stringify({ state: { motion: "reduced", ...s }, version: 2 }));
	}, settings);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	return desktop;
}

test.describe("macOS window", () => {
	test("the traffic lights get the corner: no window buttons, nothing to click under them, the bar drags the window", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await openMac(page, { transparency: true, transparencyLevel: 60 });
		const bar = macBar(page);
		await expect(bar).toBeVisible();
		for (const name of ["Minimise", "Maximise", "Restore", "Close", "Close to tray"]) {
			await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
		}
		expect(await controlsUnderLights(page)).toEqual([]);
		// The bar, 36 px like the other systems' (the full-screen player starts below it), with the
		// title in its middle like a native one.
		const box = (await bar.boundingBox())!;
		expect(box).toMatchObject({ x: 0, y: 0, height: 36 });
		const title = (await bar.getByText("Statsify", { exact: true }).boundingBox())!;
		expect(Math.abs(title.x + title.width / 2 - box.width / 2)).toBeLessThanOrEqual(2);
		// Window materials are Windows': none are asked for, see-through or not (Windows asks at once).
		await page.waitForTimeout(300);
		expect(await desktop.materials()).toEqual([]);
		// See-through, the browser paints its own canvas colour behind the page, where axe would
		// assume white: give the page that colour (as a11y.spec.ts does).
		await page.addStyleTag({ content: "html { background-color: Canvas !important; }" });
		await noSeriousA11y(page, "macOS title bar");
		expect(await desktop.unknown()).toEqual([]);
		expect(errors).toEqual([]);
	});

	test("the bar fits a 380 px window with its title clear of the lights", async ({ page }) => {
		await page.setViewportSize({ width: 380, height: 640 });
		await openMac(page);
		const bar = macBar(page);
		await expect(bar).toBeVisible();
		expect((await bar.boundingBox())?.height).toBe(36);
		const title = bar.getByText("Statsify", { exact: true });
		expect((await title.boundingBox())!.x).toBeGreaterThanOrEqual(LIGHTS.width);
		// The whole word, not cut short.
		expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		expect(await controlsUnderLights(page)).toEqual([]);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(380);
	});

	test("the lights' bar keeps its size on screen at any interface size, and ⌘ changes the size", async ({ page }) => {
		const desktop = await openMac(page);
		const bar = macBar(page);
		await expect(bar).toBeVisible();
		// ⌘− five times: 75 %. The WebView then draws a CSS pixel at 0.75 pt (the fake draws it at 1),
		// so the bar is 48 px and its sides 107 px: 36 pt and 80 pt on screen, around lights that
		// don't zoom.
		await page.locator("body").click({ position: { x: 600, y: 300 } });
		for (let i = 0; i < 5; i++) await page.keyboard.press("Meta+Minus");
		await expect.poll(async () => (await bar.boundingBox())?.height).toBeCloseTo(36 / 0.75, 1);
		const title = bar.getByText("Statsify", { exact: true });
		expect((await title.boundingBox())!.x).toBeGreaterThanOrEqual(LIGHTS.width / 0.75 - 1);
		expect(await bar.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))).toBeCloseTo(80 / 0.75, 1);
		const zooms = async () =>
			(await desktop.calls())
				.filter((c) => c.cmd === "plugin:webview|set_webview_zoom")
				.map((c) => (c.args as { value: number }).value);
		await expect.poll(async () => (await zooms()).at(-1)).toBeCloseTo(0.75);

		// The full-screen player starts right below it.
		await page.locator("body").press("f");
		await expect
			.poll(() => desktop.calls().then((c) => c.some((x) => x.cmd === "plugin:window|set_fullscreen")))
			.toBe(true);
		await page
			.getByRole("dialog", { name: "Full-screen player" })
			.getByRole("button", { name: "Show the window frame" })
			.click();
		await expect(bar).toBeVisible();
		await expect
			.poll(async () => (await page.getByRole("dialog", { name: "Full-screen player" }).boundingBox())?.y)
			.toBeCloseTo(36 / 0.75, 1);
		await page.keyboard.press("Escape");

		// ⌘0: back to 100 %.
		await page.keyboard.press("Meta+0");
		await expect.poll(async () => (await bar.boundingBox())?.height).toBe(36);
		expect((await zooms()).at(-1)).toBe(1);
	});

	test("full screen is the system's: ⌃⌘F reaches the app menu, the bar goes while the window fills the screen, and Esc leaves it be", async ({
		page,
	}) => {
		const desktop = await openMac(page);
		const fullScreen = page.getByRole("button", { name: "Full screen", exact: true });
		await expect(fullScreen).toHaveAttribute("aria-keyshortcuts", "Control+Meta+F");

		// The page lets ⌃⌘F through untouched, so the app menu's Toggle Full Screen gets it.
		await page.evaluate(() => {
			const w = window as unknown as { fullscreenKey?: boolean };
			window.addEventListener("keydown", (e) => {
				if (e.ctrlKey && e.metaKey && e.key.toLowerCase() === "f") w.fullscreenKey = e.defaultPrevented;
			});
		});
		await page.keyboard.press("Control+Meta+F");
		expect(await page.evaluate(() => (window as unknown as { fullscreenKey?: boolean }).fullscreenKey)).toBe(false);
		expect(await windowCalls(desktop, ["set_fullscreen"])).toEqual([]);

		// macOS fills the screen (here, the fake) and the window reports its new size.
		await nativeFullscreen(desktop, true);
		await expect(macBar(page)).toHaveCount(0);
		await expect(fullScreen).toHaveAttribute("aria-pressed", "true");
		// Esc is for what's on screen, as in other Mac apps: the window stays full screen, while the
		// full-screen player still closes with it.
		await page.locator("body").press("Escape");
		await page.waitForTimeout(300);
		expect(await windowCalls(desktop, ["set_fullscreen"])).toEqual([]);
		await expect(macBar(page)).toHaveCount(0);
		await page.locator("body").press("f");
		const player = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(player).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(player).toHaveCount(0);
		expect(await windowCalls(desktop, ["set_fullscreen"])).toEqual([]);

		await nativeFullscreen(desktop, false);
		await expect(macBar(page)).toBeVisible();
		await expect(fullScreen).toHaveAttribute("aria-pressed", "false");

		// The shortcuts list says the same.
		await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
		const row = page
			.getByRole("dialog", { name: "Keyboard shortcuts" })
			.getByText("Full-screen window (desktop app)")
			.locator("..");
		await expect(row.getByRole("definition")).toHaveText("⌃⌘F");
	});

	test("the Ctrl shortcuts are ⌘ shortcuts, and say so", async ({ page }) => {
		await openMac(page);
		const search = page
			.getByRole("searchbox")
			.or(page.getByRole("textbox", { name: /Search/ }))
			.first();
		await expect(search).toHaveAttribute("aria-keyshortcuts", "/ Meta+K");
		await page.locator("body").press("Meta+K");
		await expect(search).toBeFocused();
		await search.blur();

		await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
		const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		const keysFor = (what: string | RegExp) => dialog.getByText(what).locator("..").getByRole("definition");
		await expect(keysFor("Search")).toHaveText("/ or ⌘K");
		await expect(keysFor(/^Bigger or smaller interface/)).toHaveText("⌘+ / −");
		await expect(dialog.getByText(/⌘ 0 resets/)).toBeVisible();
		await expect(dialog).not.toContainText("Ctrl");
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();

		// The right-click menu: ⌘ in place of Ctrl, and no keys the Mac's WebView doesn't have.
		await page.mouse.click(700, 400, { button: "right" });
		const menu = page.getByRole("menu");
		await expect(menu.getByRole("menuitem", { name: /Developer log/ })).toContainText("⇧⌘L");
		await expect(menu).not.toContainText("Ctrl");
		await expect(menu).not.toContainText("Alt");
		await page.keyboard.press("Escape");

		await page.goto("/settings");
		await expect(page.getByText("⌘+ and ⌘− work anywhere; ⌘0 resets.")).toBeVisible();
		await expect(page.getByRole("switch", { name: "Single-key shortcuts" })).toHaveAccessibleDescription(
			/⌘K and Esc keep working/,
		);
	});

	test("full screen is followed outside the app too: the landing and set-up pages", async ({ page }) => {
		const desktop = await openSignedOut(page, { transparency: true, transparencyLevel: 60 });
		const html = page.locator("html");
		await expect(macBar(page)).toBeVisible();
		await expect(html).toHaveAttribute("data-transparent", "true");
		await nativeFullscreen(desktop, true);
		await expect(macBar(page)).toHaveCount(0);
		await expect(html).toHaveAttribute("data-transparent", "false");

		// On to set-up while full screen, and out of full screen there.
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page).toHaveURL(/\/setup$/);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(macBar(page)).toHaveCount(0);
		await nativeFullscreen(desktop, false);
		await expect(macBar(page)).toBeVisible();
		await expect(html).toHaveAttribute("data-transparent", "true");
	});

	test("the red button hides the window while the app keeps running in the menu bar, and closes it otherwise", async ({
		page,
	}) => {
		// Signed out too: the landing page answers it.
		const desktop = await openSignedOut(page, { closeToTray: true });
		const closes = () => windowCalls(desktop, ["set_fullscreen", "hide", "destroy", "close"]);
		await expect.poll(() => desktop.emit("tauri://close-requested", null)).toBeGreaterThan(0);
		await expect.poll(closes).toEqual(["plugin:window|hide"]);

		// Full screen: one press leaves it and hides the window once it is out (the resize at the end
		// of the way out, then a quiet moment), not while macOS is still animating; pressing again
		// meanwhile changes nothing.
		await nativeFullscreen(desktop, true);
		await expect(macBar(page)).toHaveCount(0);
		await desktop.emit("tauri://close-requested", null);
		await expect.poll(closes).toEqual(["plugin:window|hide", "plugin:window|set_fullscreen"]);
		await desktop.emit("tauri://close-requested", null);
		await page.waitForTimeout(600);
		expect(await closes()).toEqual(["plugin:window|hide", "plugin:window|set_fullscreen"]);
		await desktop.emit("tauri://resize", { width: 1366, height: 768 });
		await expect.poll(closes).toEqual(["plugin:window|hide", "plugin:window|set_fullscreen", "plugin:window|hide"]);
		await expect(macBar(page)).toBeVisible();

		// Settings calls it the menu bar here; with it off, the window closes (and the app quits).
		await page.getByRole("button", { name: "Try the demo" }).click();
		await page.goto("/settings");
		const keep = page.getByRole("switch", { name: "Keep running in the menu bar" });
		await expect(keep).toBeChecked();
		await expect(keep).toHaveAccessibleDescription(/the Dock icon or the menu bar icon brings it back/);
		await expect(page.getByRole("switch", { name: "Keep running in the tray" })).toHaveCount(0);
		await keep.click();
		await expect(keep).not.toBeChecked();
		// (The page was loaded afresh, and its record of commands with it.)
		await expect.poll(() => desktop.emit("tauri://close-requested", null)).toBeGreaterThan(0);
		await expect.poll(() => windowCalls(desktop, ["hide", "destroy", "close"])).toEqual(["plugin:window|destroy"]);
		expect(await desktop.unknown()).toEqual([]);
	});
});
