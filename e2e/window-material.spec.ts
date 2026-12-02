import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop, type FakeDesktop } from "./fake-desktop";
import { desktopOnlyUnlessAllSizes, seedDemo, trackErrors } from "./helpers";

/**
 * The Windows material behind the see-through desktop window (visuals/windowMaterial.ts), through
 * the fake desktop bridge: every `window_set_material` request the app sends while the window
 * loses and regains focus, is dragged, maximised, made full screen, moved to another monitor,
 * minimised and restored. The material is sent once and never switched by any of that; after
 * each settles it is re-asserted once (the shell then checks what Windows draws). Only the page
 * turns solid in full screen.
 */

desktopOnlyUnlessAllSizes();

/** How long the app waits for a burst of window events to stop, plus room for the IPC. */
const SETTLED_MS = 600;

const SIZE = { width: 1366, height: 768 };

/** `count` events, one per frame, like a drag or an edge being pulled. */
async function burst(page: Page, event: string, payload: unknown, count: number) {
	await page.evaluate(
		async ([e, p, n]) => {
			const emit = (window as unknown as { __tauriEmit: (e: string, p: unknown) => number }).__tauriEmit;
			for (let i = 0; i < (n as number); i++) {
				emit(e as string, p);
				await new Promise((r) => setTimeout(r, 16));
			}
		},
		[event, payload, count] as const,
	);
}

/** No new request arrives in a settle's time. */
async function stays(desktop: FakeDesktop, page: Page, expected: string[]) {
	await page.waitForTimeout(SETTLED_MS);
	expect(await desktop.materials()).toEqual(expected);
}

async function open(page: Page, settings: Record<string, unknown>) {
	const desktop = await fakeDesktop(page);
	await seedDemo(page, { transparency: true, transparencyLevel: 60, ...settings });
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	return desktop;
}

test.describe("window material", () => {
	test("Acrylic is set once and stays through focus changes, drags, maximising, full screen, another monitor and minimising", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await open(page, { desktopEffect: "acrylic" });
		const html = page.locator("html");
		await expect.poll(() => desktop.materials()).toEqual(["acrylic"]);
		const seen = ["acrylic"];
		const reasserted = async () => {
			seen.push("reassert acrylic");
			await expect.poll(() => desktop.materials()).toEqual(seen);
			await stays(desktop, page, seen);
		};

		// Another app or monitor takes focus: nothing changes (no blur stand-in, no flat colour).
		await desktop.emit("tauri://blur", null);
		await stays(desktop, page, seen);
		await expect(html).toHaveAttribute("data-transparent", "true");
		await desktop.emit("tauri://focus", null);
		await reasserted();

		// Clicking back and forth quickly: one re-assert once focus rests.
		await page.evaluate(async () => {
			const emit = (window as unknown as { __tauriEmit: (e: string, p: unknown) => number }).__tauriEmit;
			for (let i = 0; i < 10; i++) {
				emit(i % 2 ? "tauri://focus" : "tauri://blur", null);
				await new Promise((r) => setTimeout(r, 20));
			}
		});
		await reasserted();

		// A drag: nothing while it moves, one re-assert after.
		await burst(page, "tauri://move", { x: 40, y: 40 }, 40);
		expect(await desktop.materials()).toEqual(seen);
		await reasserted();

		// Maximise from the title bar, then restore.
		await page.getByRole("button", { name: "Maximise" }).click();
		await burst(page, "tauri://resize", SIZE, 8);
		await reasserted();
		await expect(page.getByRole("button", { name: "Restore" })).toBeVisible();
		await page.getByRole("button", { name: "Restore" }).click();
		await burst(page, "tauri://resize", SIZE, 8);
		await reasserted();

		// F11 while another monitor has focus: the page turns solid, the material is left alone
		// (clearing and re-applying it is what flashed), and it's re-asserted once settled.
		await desktop.emit("tauri://blur", null);
		await page.keyboard.press("F11");
		await expect(html).toHaveAttribute("data-transparent", "false");
		await burst(page, "tauri://resize", SIZE, 4);
		await reasserted();
		// Other windows being dragged around meanwhile send this window nothing.
		await stays(desktop, page, seen);
		await page.keyboard.press("F11");
		await expect(html).toHaveAttribute("data-transparent", "true");
		await burst(page, "tauri://resize", SIZE, 4);
		await reasserted();
		await desktop.emit("tauri://focus", null);
		await reasserted();

		// Dragged to a monitor with another scale.
		await burst(page, "tauri://move", { x: 2000, y: 40 }, 20);
		await desktop.emit("tauri://scale-change", { scaleFactor: 1.5, size: SIZE });
		await burst(page, "tauri://resize", SIZE, 3);
		await reasserted();

		// Minimised: nothing; restored: one re-assert.
		await page.getByRole("button", { name: "Minimise" }).click();
		await burst(page, "tauri://resize", { width: 0, height: 0 }, 2);
		await desktop.emit("tauri://blur", null);
		await stays(desktop, page, seen);
		await desktop.setWindow({ minimized: false });
		await burst(page, "tauri://resize", SIZE, 2);
		await desktop.emit("tauri://focus", null);
		await reasserted();

		expect((await desktop.calls()).filter((c) => c.cmd.startsWith("plugin:window|set_effects"))).toEqual([]);
		expect(await desktop.unknown()).toEqual([]);
		expect(errors).toEqual([]);
	});

	test("the full-screen player keeps the material, with a solid page, and gives it back when it closes", async ({
		page,
	}) => {
		const desktop = await open(page, { desktopEffect: "mica" });
		const html = page.locator("html");
		await expect.poll(() => desktop.materials()).toEqual(["mica"]);
		// What the page looked like each time the window was asked to change full screen.
		await page.evaluate(() => {
			const w = window as unknown as {
				__TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => unknown };
				__pageAtFullscreen: string[];
			};
			const internals = w.__TAURI_INTERNALS__;
			const invoke = internals.invoke.bind(internals);
			w.__pageAtFullscreen = [];
			internals.invoke = (cmd, args) => {
				if (cmd === "plugin:window|set_fullscreen")
					w.__pageAtFullscreen.push(
						`${(args as { value: boolean }).value ? "enter" : "leave"}: ${document.documentElement.dataset.transparent}`,
					);
				return invoke(cmd, args);
			};
		});
		const pageAtFullscreen = () =>
			page.evaluate(() => (window as unknown as { __pageAtFullscreen: string[] }).__pageAtFullscreen);
		await page.locator("body").press("f");
		await expect(page.getByRole("dialog", { name: "Full-screen player" })).toBeVisible();
		await expect(html).toHaveAttribute("data-transparent", "false");
		// Solid before the window grows, not a few frames after (it's asked to grow once that's painted).
		await expect.poll(pageAtFullscreen).toEqual(["enter: false"]);
		await desktop.emit("tauri://blur", null);
		await burst(page, "tauri://resize", SIZE, 4);
		await expect.poll(() => desktop.materials()).toEqual(["mica", "reassert mica"]);
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog", { name: "Full-screen player" })).toHaveCount(0);
		await expect(html).toHaveAttribute("data-transparent", "true");
		// See-through again only once the window has left full screen.
		expect(await pageAtFullscreen()).toEqual(["enter: false", "leave: false"]);
		await burst(page, "tauri://resize", SIZE, 4);
		await expect.poll(() => desktop.materials()).toEqual(["mica", "reassert mica", "reassert mica"]);
		await stays(desktop, page, ["mica", "reassert mica", "reassert mica"]);
	});

	test("choosing a material sends it once; Clear, performance mode and see-through off remove it", async ({ page }) => {
		const desktop = await open(page, { desktopEffect: "none" });
		await expect.poll(() => desktop.materials()).toEqual(["none"]);
		await page.goto("/settings");
		const material = page.getByRole("radiogroup", { name: "Window material" });
		await material.getByRole("radio", { name: "Acrylic" }).click();
		await expect.poll(() => desktop.materials()).toEqual(["none", "acrylic"]);
		await material.getByRole("radio", { name: "Mica" }).click();
		await expect.poll(() => desktop.materials()).toEqual(["none", "acrylic", "mica"]);
		await page.getByRole("switch", { name: "Performance mode" }).click();
		await expect.poll(() => desktop.materials()).toEqual(["none", "acrylic", "mica", "none"]);
		await page.getByRole("switch", { name: "Performance mode" }).click();
		await expect.poll(() => desktop.materials()).toEqual(["none", "acrylic", "mica", "none", "mica"]);
		await material.getByRole("radio", { name: "Clear" }).click();
		await expect.poll(() => desktop.materials()).toEqual(["none", "acrylic", "mica", "none", "mica", "none"]);
		// Nothing to re-assert without a material.
		await desktop.emit("tauri://focus", null);
		await burst(page, "tauri://move", { x: 0, y: 0 }, 5);
		await stays(desktop, page, ["none", "acrylic", "mica", "none", "mica", "none"]);
		await material.getByRole("radio", { name: "Acrylic" }).click();
		await expect
			.poll(() => desktop.materials())
			.toEqual(["none", "acrylic", "mica", "none", "mica", "none", "acrylic"]);
		await page.getByRole("switch", { name: "Transparent background" }).click();
		await expect.poll(async () => (await desktop.materials()).at(-1)).toBe("none");
		await expect(page.locator("html")).toHaveAttribute("data-transparent", "false");
	});

	test("the material's light or dark tint follows the app's theme, and System follows Windows", async ({ page }) => {
		const desktop = await open(page, { desktopEffect: "acrylic", theme: "midnight" });
		const themes = async () =>
			(await desktop.calls())
				.filter((c) => c.cmd === "plugin:window|set_theme")
				.map((c) => (c.args as { value: unknown }).value);
		await expect.poll(themes).toEqual(["dark"]);
		await page.goto("/settings");
		const theme = page.getByRole("radiogroup", { name: "Theme" });
		await theme.getByRole("radio", { name: /^Light/ }).click();
		await expect.poll(async () => (await themes()).at(-1)).toBe("light");
		await theme.getByRole("radio", { name: /^High contrast/ }).click();
		await expect.poll(async () => (await themes()).at(-1)).toBe("dark");
		// Midnight after High contrast: still dark, so nothing to send.
		const sent = (await themes()).length;
		await theme.getByRole("radio", { name: /^Midnight/ }).click();
		await page.waitForTimeout(300);
		expect(await themes()).toHaveLength(sent);
		await theme.getByRole("radio", { name: /^Match system/ }).click();
		await expect.poll(async () => (await themes()).at(-1)).toBeNull();
		expect(await desktop.unknown()).toEqual([]);
	});
});
