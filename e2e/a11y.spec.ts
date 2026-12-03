import { expect, test, type Page } from "@playwright/test";
import { noSeriousA11y, seedDemo, settled, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * WCAG 2.2 AA beyond the plain pages (app.spec.ts covers those): every theme with transparency and
 * extreme accent colours, open dialogs, menus, sheets and the full-screen player, and the
 * keyboard and pointer behaviour axe can't see (focus order and visibility, dragging alternatives,
 * single-key shortcuts, tooltips). Demo mode.
 */

const THEMES = ["midnight", "oled", "forest", "light", "contrast"] as const;

/** WCAG contrast ratio of two CSS colours (any format the browser parses), measured in the page. */
async function contrastOf(page: Page, a: string, b: string): Promise<number> {
	return page.evaluate(
		([x, y]) => {
			const canvas = document.createElement("canvas");
			canvas.width = canvas.height = 1;
			const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
			const lum = (color: string) => {
				ctx.clearRect(0, 0, 1, 1);
				ctx.fillStyle = color;
				ctx.fillRect(0, 0, 1, 1);
				const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)).map((v) => {
					const c = v / 255;
					return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
				});
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
			return (hi + 0.05) / (lo + 0.05);
		},
		[a, b],
	);
}

test.describe("every theme, see-through or not, with any accent", () => {
	// The accents the token engine has to work hardest for: Mono (near white, with a rule of its
	// own), pure yellow and black. See-through is checked at 90 %, the most see-through the
	// surfaces get; levels between that and opaque fall between the two.
	const looks: { name: string; settings: Record<string, unknown> }[] = [
		{ name: "opaque", settings: {} },
		{ name: "90 % see-through, Mono", settings: { transparency: true, transparencyLevel: 90, accent: "white" } },
		{ name: "custom yellow", settings: { accent: "custom", accentColor: "#ffff00" } },
		{ name: "custom black", settings: { accent: "custom", accentColor: "#000000" } },
	];
	// One test per theme and look, so they run side by side.
	for (const theme of THEMES) {
		for (const look of looks) {
			test(`${theme}, ${look.name}: pages pass axe and the focus ring stands out`, async ({ page }) => {
				const errors = trackErrors(page);
				await page.addInitScript(
					([t, s]) => {
						localStorage.setItem("ss.demo", "true");
						localStorage.setItem(
							"ss.settings",
							JSON.stringify({ state: { theme: t, motion: "reduced", ...s }, version: 2 }),
						);
					},
					[theme, look.settings] as const,
				);
				for (const path of ["/", "/insights", "/settings"]) {
					await page.goto(path);
					await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
					await page.waitForLoadState("networkidle");
					await settled(page);
					// See-through, the page itself is transparent and the browser paints its own canvas
					// colour behind it (dark for a dark theme). axe would assume white instead, so give
					// the page that same colour explicitly.
					if (look.settings.transparency)
						await page.addStyleTag({ content: "html { background-color: Canvas !important; }" });
					await noSeriousA11y(page, `${theme} ${look.name} ${path}`);
				}

				// Still on Settings: the focus ring stands out from the page and the card around it,
				// whatever the accent (WCAG 1.4.11).
				const radio = page.getByRole("radiogroup", { name: "Theme" }).locator('[aria-checked="true"]');
				await radio.focus();
				// Off and back on with the keyboard, so the ring shows (:focus-visible).
				await page.keyboard.press("Tab");
				await page.keyboard.press("Shift+Tab");
				await expect(radio).toBeFocused();
				const { ring, style, backgrounds } = await radio.evaluate((el) => {
					const root = getComputedStyle(document.documentElement);
					return {
						ring: getComputedStyle(el).outlineColor,
						style: getComputedStyle(el).outlineStyle,
						backgrounds: [root.getPropertyValue("--bg"), root.getPropertyValue("--surface-1")],
					};
				});
				expect(style).toBe("solid");
				for (const bg of backgrounds)
					expect(await contrastOf(page, ring, bg), `${theme} ${look.name} focus ring on ${bg}`).toBeGreaterThanOrEqual(
						3,
					);
				expect(errors).toEqual([]);
			});
		}
	}
});

test.describe("overlays", () => {
	test("a toast from inside a dialog shows on top of it, is in it for screen readers, and can be dismissed there", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.keyboard.press("Control+Shift+L");
		const dialog = page.getByRole("dialog", { name: "Developer log" });
		// In a browser this answers with a toast: use the browser's own tools.
		await dialog.getByRole("button", { name: "Developer tools" }).click();
		const toast = dialog.locator("[data-toast]").filter({ hasText: "Use your browser's developer tools" });
		await expect(toast).toBeVisible();
		await expect.poll(() => toast.evaluate((el) => {
			const r = el.getBoundingClientRect();
			return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
		})).toBe(true);
		await toast.getByRole("button", { name: "Dismiss notification" }).click();
		await expect(toast).toHaveCount(0);
		await expect(dialog).toBeVisible();
	});

	for (const theme of ["midnight", "light"] as const) {
		test(`${theme}: dialogs, menus, sheets and the full-screen player pass axe`, async ({ page }) => {
			test.setTimeout(120_000);
			const errors = trackErrors(page);
			await seedDemo(page, { theme, motion: "reduced" });
			await page.goto("/top/tracks");
			await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
			await settled(page);

			await page
				.getByRole("button", { name: /^More options for/ })
				.first()
				.click();
			await expect(page.getByRole("menu")).toBeVisible();
			await noSeriousA11y(page, "track menu");
			await page.keyboard.press("Escape");

			await page.getByRole("button", { name: "Account" }).click();
			await expect(page.getByRole("menu", { name: "Account" })).toBeVisible();
			await noSeriousA11y(page, "account menu");
			await page.keyboard.press("Escape");

			await page.mouse.click(700, 420, { button: "right" });
			await expect(page.getByRole("menu", { name: "Menu" })).toBeVisible();
			await noSeriousA11y(page, "right-click menu");
			await page.keyboard.press("Escape");

			await page.keyboard.press("Control+Shift+L");
			await expect(page.getByRole("dialog", { name: "Developer log" })).toBeVisible();
			await noSeriousA11y(page, "developer log");
			await page.keyboard.press("Control+Shift+L");
			await expect(page.getByRole("dialog", { name: "Developer log" })).toBeHidden();

			await page.locator("body").press("?");
			await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
			await noSeriousA11y(page, "shortcuts dialog");
			await page.keyboard.press("Escape");

			await page
				.getByRole("region", { name: "Player" })
				.getByRole("button", { name: /Change device|Connect to a device/ })
				.click();
			await expect(page.getByRole("dialog", { name: "Connect to a device" })).toBeVisible();
			await noSeriousA11y(page, "devices dialog");
			await page.keyboard.press("Escape");

			const song = page
				.locator("#main")
				.getByRole("button", { name: /^Play / })
				.first();
			await page
				.getByRole("button", { name: /^More options for/ })
				.first()
				.click();
			await page.getByRole("menuitem", { name: "Your listening stats" }).click();
			await expect(page.getByRole("dialog")).toBeVisible();
			await settled(page);
			await noSeriousA11y(page, "song sheet");
			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toBeHidden();

			await page
				.getByRole("button", { name: /^More options for/ })
				.first()
				.click();
			await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
			await expect(page.getByRole("complementary", { name: /preview/i })).toBeVisible();
			await noSeriousA11y(page, "preview dock");
			await page.keyboard.press("Escape");

			await page
				.getByRole("button", { name: /^More options for/ })
				.first()
				.click();
			await page.getByRole("menuitem", { name: "Copy link" }).click();
			await expect(page.getByText(/Link copied|Couldn't copy/)).toBeVisible();
			await noSeriousA11y(page, "toast");

			await song.hover();
			await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Full-screen player" }).click();
			for (const [key, name] of [
				["c", "Full-screen player"],
				["l", "Full-screen lyrics"],
				["b", "Full-screen player and lyrics"],
			] as const) {
				await page.keyboard.press(key);
				await expect(page.getByRole("dialog", { name })).toBeVisible();
				await noSeriousA11y(page, name);
			}
			await page.keyboard.press("Escape");

			await page.goto("/library");
			await page.getByRole("button", { name: "New folder" }).click();
			await expect(page.getByRole("dialog")).toBeVisible();
			await noSeriousA11y(page, "folder dialog");
			await page.keyboard.press("Escape");

			await page.goto("/settings");
			await page.getByRole("radio", { name: "Custom colour" }).click();
			await expect(page.getByRole("slider", { name: "Hue" })).toBeVisible();
			await noSeriousA11y(page, "custom accent");
			expect(errors).toEqual([]);
		});
	}

	test("the phone's More sheet and mini player pass axe [all sizes]", async ({ page, isMobile }) => {
		test.skip(!isMobile, "The More sheet is the phone's navigation");
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		const more = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More" });
		await more.click();
		const sheet = page.getByRole("dialog", { name: "More" });
		await expect(sheet).toBeVisible();
		await noSeriousA11y(page, "More sheet");
		await page.keyboard.press("Escape");
		await expect(sheet).toBeHidden();
		await expect(more).toBeFocused();
	});
});

test.describe("keyboard", () => {
	test("Tab out of a menu goes on to the next control, not off the page", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/top/tracks");
		const button = page.getByRole("button", { name: /^More options for/ }).first();
		await button.focus();
		await page.keyboard.press("Enter");
		await expect(page.getByRole("menu")).toBeVisible();
		await page.keyboard.press("Tab");
		await expect(page.getByRole("menu")).toBeHidden();
		const after = await page.evaluate(
			() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName,
		);
		expect(after).not.toBe("BODY");
		// Shift+Tab comes straight back to the menu's button.
		await page.keyboard.press("Shift+Tab");
		await expect(button).toBeFocused();
	});

	test("focus is always visible: cards, menu items and text fields", async ({ page }) => {
		await seedDemo(page, { theme: "light" });
		await page.goto("/library");
		const card = page
			.locator(".card-interactive")
			.filter({ has: page.getByRole("link", { name: "Focus Flow", exact: true }) });
		await page.getByRole("link", { name: "Focus Flow", exact: true }).focus();
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Tab");
		const ring = await card.evaluate((el) => ({
			style: getComputedStyle(el).outlineStyle,
			width: parseFloat(getComputedStyle(el).outlineWidth),
			color: getComputedStyle(el).outlineColor,
		}));
		expect(ring.style).toBe("solid");
		expect(ring.width).toBeGreaterThanOrEqual(2);
		expect(await contrastOf(page, ring.color, "#ffffff")).toBeGreaterThanOrEqual(3);

		await page.getByRole("button", { name: "Account" }).focus();
		await page.keyboard.press("Enter");
		const item = page.getByRole("menu", { name: "Account" }).getByRole("menuitem").first();
		await expect(item).toBeFocused();
		expect(await item.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
		await page.keyboard.press("Escape");

		await page.locator("#global-search").focus();
		const field = await page
			.locator("#global-search")
			.evaluate((el) => getComputedStyle(el.closest("label")!).borderColor);
		expect(await contrastOf(page, field, "#f3f5f1")).toBeGreaterThanOrEqual(3);
	});

	test("an artist link cut off by a narrow row slides into view when focused [all sizes]", async ({
		page,
		isMobile,
	}) => {
		test.skip(!isMobile, "Rows are only this narrow on phones");
		await seedDemo(page);
		await page.goto("/top/tracks");
		// The songs, not the loading rows shaped like them.
		await expect(page.locator('#main [role="row"] a[href^="/artist/"]').first()).toBeVisible();
		// A link whose end (or all of it) is past the "…" of its truncated line.
		const found = await page.evaluate(() => {
			const links = Array.from(document.querySelectorAll<HTMLElement>('#main [role="row"] a[href^="/artist/"]'));
			const hidden = links.find((a) => {
				const line = a.closest<HTMLElement>(".truncate")!;
				return a.getBoundingClientRect().right > line.getBoundingClientRect().right + 1;
			});
			hidden?.setAttribute("data-cut-off", "");
			return Boolean(hidden);
		});
		expect(found).toBe(true);
		const link = page.locator("[data-cut-off]");
		await link.focus();
		const seen = await link.evaluate((a) => {
			const line = a.closest<HTMLElement>(".truncate")!;
			const r = a.getBoundingClientRect();
			const box = line.getBoundingClientRect();
			return {
				inside: r.left >= box.left - 1 && r.right <= box.right + 1,
				overflow: getComputedStyle(line).textOverflow,
			};
		});
		expect(seen).toEqual({ inside: true, overflow: "clip" });
		// Leaving it puts the line back as it was.
		await page.keyboard.press("Tab");
		expect(await link.evaluate((a) => a.closest<HTMLElement>(".truncate")!.scrollLeft)).toBe(0);

		// On the narrowest phone the name is wider than its line: focus shows where it starts.
		await page.setViewportSize({ width: 320, height: 640 });
		await link.focus();
		const start = await link.evaluate((a) => {
			const r = a.getBoundingClientRect();
			const box = a.closest<HTMLElement>(".truncate")!.getBoundingClientRect();
			return { wider: r.width > box.width, startShows: Math.abs(r.left - box.left) <= 1 };
		});
		expect(start).toEqual({ wider: true, startShows: true });
	});

	test("a playlist that can't load still has its one h1: the error", async ({ page }) => {
		await mockSpotify(page, { fail: { "/playlists/": 500 } });
		await page.goto("/playlist/broken");
		const alert = page.getByRole("alert").filter({ hasText: /spotify had a problem/i });
		await expect(alert).toBeVisible({ timeout: 20_000 });
		await expect(alert.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
		await noSeriousA11y(page, "playlist error");
	});

	test("a wrong Client ID in Settings is explained next to the field", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const field = page.getByLabel("Spotify Client ID");
		await field.fill("nope");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(field).toBeFocused();
		await expect(field).toHaveAttribute("aria-invalid", "true");
		await expect(field).toHaveAccessibleDescription(/doesn't look right/);
		await field.fill("0123456789abcdef0123456789abcdef");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(field).not.toHaveAttribute("aria-invalid", "true");
	});

	test("the theme picker is one tab stop that arrow keys move through", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const group = page.getByRole("radiogroup", { name: "Theme" });
		await expect(group.locator('[tabindex="0"]')).toHaveCount(1);
		await group.getByRole("radio", { name: /^Midnight/ }).focus();
		await page.keyboard.press("ArrowRight");
		await expect(group.getByRole("radio", { name: /^OLED/ })).toBeFocused();
		await expect(group.getByRole("radio", { name: /^OLED/ })).toHaveAttribute("aria-checked", "true");
		await expect(page.locator("html")).toHaveAttribute("data-theme", "oled");
	});

	test("single-key shortcuts can be turned off; Shift and Ctrl ones keep working", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const toggle = page.getByRole("switch", { name: "Single-key shortcuts" });
		await expect(toggle).toHaveAttribute("aria-checked", "true");
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-checked", "false");
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

		for (const key of ["?", "g", "t", "f", "["]) await page.locator("body").press(key);
		await expect(page).toHaveURL(/\/settings$/);
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await page.locator("body").press("Control+k");
		await expect(page.locator("#global-search")).toBeFocused();

		// Back on, they work again.
		await toggle.click();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.locator("body").press("?");
		await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
	});
});

test.describe("pointer", () => {
	test("pins move up and down from their menu, without dragging (WCAG 2.5.7)", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		for (const name of ["Late Night Drive", "Focus Flow", "Gym Rotation"]) {
			const card = page.locator(".card-interactive").filter({ has: page.getByRole("link", { name, exact: true }) });
			await card.hover();
			await card.getByRole("button", { name: `More for ${name}` }).click();
			await page.getByRole("menuitem", { name: "Pin to sidebar" }).click();
		}
		const pinned = page.getByRole("list", { name: "Pinned" });
		const pins = pinned.locator(":scope > li");
		await expect(pins).toHaveText(["Late Night Drive", "Focus Flow", "Gym Rotation"]);

		const options = pinned.getByRole("button", { name: "Options for Late Night Drive" });
		await options.click();
		await expect(page.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
		await page.getByRole("menuitem", { name: "Move down" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Late Night Drive", "Gym Rotation"]);
		// Focus stays with the pin's menu button, ready for another move.
		await expect(options).toBeFocused();
		await options.click();
		await page.getByRole("menuitem", { name: "Move down" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Gym Rotation", "Late Night Drive"]);
		await options.click();
		await expect(page.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
		await page.getByRole("menuitem", { name: "Move up" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Late Night Drive", "Gym Rotation"]);

		// Unpinning from the menu leaves focus on the pin that takes its place.
		await options.click();
		await page.getByRole("menuitem", { name: "Unpin" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Gym Rotation"]);
		await expect(pinned.getByRole("link", { name: "Gym Rotation" })).toBeFocused();
	});

	test("a pinned folder is the current page only while it is open", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		await page.getByRole("button", { name: "New folder" }).click();
		await page.getByPlaceholder("Folder name").fill("Chill mixes");
		await page.getByRole("button", { name: "Create" }).click();
		await page.getByRole("link", { name: /^Chill mixes/ }).click();
		await page.getByRole("button", { name: "Pin to sidebar" }).click();
		const pin = page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Chill mixes" });
		await expect(pin).toHaveAttribute("aria-current", "page");
		await page.goto("/library?tab=liked");
		await expect(pin).not.toHaveAttribute("aria-current", "page");
	});

	test("a tooltip stays while the pointer rests on it, and Esc closes it (WCAG 1.4.13)", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Keyboard shortcuts" }).hover();
		// It only repeats the button's name, so screen readers don't hear it (it's still on screen).
		const tip = page.getByRole("tooltip", { includeHidden: true });
		await expect(tip).toBeVisible();
		await expect(tip).toHaveAttribute("aria-hidden", "true");
		const box = (await tip.boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
		await page.waitForTimeout(500);
		await expect(tip).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(tip).toHaveCount(0);
		// Dismissed means dismissed: moving within the button doesn't bring it back.
		const button = (await page.getByRole("button", { name: "Keyboard shortcuts" }).boundingBox())!;
		await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2, { steps: 3 });
		await page.mouse.move(button.x + button.width / 2 + 2, button.y + button.height / 2 + 2, { steps: 3 });
		await page.waitForTimeout(600);
		await expect(tip).toHaveCount(0);
	});

	test("tooltips say a toggle's state and its shortcut, and advertise single keys only while they work", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		const player = page.getByRole("region", { name: "Player" });
		const tip = page.getByRole("tooltip", { includeHidden: true });
		const shuffle = player.getByRole("button", { name: "Shuffle" });
		await shuffle.hover();
		await expect(tip).toHaveText("Shuffle: offS");
		await expect(tip.locator("kbd")).toHaveText(["S"]);
		await expect(shuffle).toHaveAttribute("aria-keyshortcuts", "S");
		await player.getByRole("button", { name: "Previous" }).hover();
		await expect(tip.locator("kbd")).toHaveText(["Shift", "←"]);
		// The sidebar's links show their "g" sequence.
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Insights" }).hover();
		await expect(tip).toHaveText("InsightsGthenI");

		await page.goto("/settings");
		await page.getByRole("switch", { name: "Single-key shortcuts" }).click();
		await shuffle.hover();
		await expect(tip).toHaveText("Shuffle: off");
		await expect(tip.locator("kbd")).toHaveCount(0);
		// Nor to screen readers.
		await expect(shuffle).not.toHaveAttribute("aria-keyshortcuts");
		await player.getByRole("button", { name: "Previous" }).hover();
		await expect(tip.locator("kbd")).toHaveText(["Shift", "←"]);
		// Its label shows and its shortcut is off: the link has nothing to add, so no tip.
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Insights" }).hover();
		await page.waitForTimeout(600);
		await expect(tip).toHaveCount(0);
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Search" }).hover();
		await expect(tip.locator("kbd")).toHaveText(["Ctrl", "K"]);
	});

	test("a tooltip that adds to a control's name describes it while it shows", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		const table = page.getByRole("button", { name: "Table" }).first();
		await table.hover();
		const tip = page.getByRole("tooltip");
		await expect(tip).toHaveText("Show as table");
		await expect(table).toHaveAccessibleDescription("Show as table");
		await page.mouse.move(0, 0);
		await expect(tip).toHaveCount(0);
		await expect(table).not.toHaveAttribute("aria-describedby");
	});

	test("in a dialog, tips show on top of it, its close button stays round, and a drag out of a field keeps it open", async ({ page }) => {
		// Full motion: the dialog pops in, and a tip shown meanwhile must still land beside its button.
		await seedDemo(page);
		await page.goto("/library");
		await page.getByRole("button", { name: "New folder" }).first().click();
		const dialog = page.getByRole("dialog", { name: "New folder" });
		const close = dialog.getByRole("button", { name: "Close" });
		await close.hover();
		const tip = page.getByRole("tooltip", { includeHidden: true });
		await expect(tip).toHaveText("CloseEsc");
		// Painted above the dialog (a modal dialog covers anything drawn outside it), right above the button.
		await expect.poll(() => tip.evaluate((el) => {
			const r = el.getBoundingClientRect();
			return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
		})).toBe(true);
		const [t, c] = [(await tip.boundingBox())!, (await close.boundingBox())!];
		expect(t.y + t.height).toBeLessThanOrEqual(c.y);
		expect(t.y + t.height).toBeGreaterThan(c.y - 16);
		expect(c.width).toBe(c.height);

		// Selecting the name by dragging past the dialog's edge ends on the backdrop: no close.
		const field = dialog.getByRole("textbox", { name: "Folder name" });
		await field.fill("Road trip");
		const f = (await field.boundingBox())!;
		await page.mouse.move(f.x + f.width - 4, f.y + f.height / 2);
		await page.mouse.down();
		await page.mouse.move(4, f.y + f.height / 2, { steps: 8 });
		await page.mouse.up();
		await expect(dialog).toBeVisible();
		await expect(field).toHaveValue("Road trip");
		// A plain click on the backdrop still closes it.
		await page.mouse.click(4, 4);
		await expect(dialog).toBeHidden();
	});

	test("tooltips stay readable in every theme, see-through or not", async ({ page }) => {
		const tip = page.getByRole("tooltip", { includeHidden: true });
		for (const theme of THEMES) {
			for (const transparency of [false, true]) {
				await page.addInitScript(
					([t, see]) => {
						localStorage.setItem("ss.demo", "true");
						localStorage.setItem("ss.settings", JSON.stringify({ state: { theme: t, motion: "reduced", transparency: see, transparencyLevel: 90 }, version: 2 }));
					},
					[theme, transparency] as const,
				);
				await page.goto("/");
				await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Shuffle" }).hover();
				await expect(tip).toBeVisible();
				const colours = await tip.evaluate((el) => ({
					bg: getComputedStyle(el).backgroundColor,
					text: getComputedStyle(el).color,
					state: getComputedStyle(el.querySelector("span span")!).color,
					key: getComputedStyle(el.querySelector("kbd")!).color,
				}));
				// Opaque whatever the transparency, so nothing behind it can lower its contrast.
				expect(colours.bg, `${theme} tooltip background`).toMatch(/^rgb\(/);
				for (const part of ["text", "state", "key"] as const)
					expect(await contrastOf(page, colours[part], colours.bg), `${theme}${transparency ? " see-through" : ""} tooltip ${part}`).toBeGreaterThanOrEqual(4.5);
			}
		}
	});

	test("on touch screens a tap never leaves a tooltip behind [all sizes]", async ({ page, isMobile }, info) => {
		test.skip(!isMobile && info.project.name !== "tablet", "Needs a touch screen");
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		const play = page.getByRole("region", { name: "Player" }).getByRole("button", { name: /^(Play|Pause)$/ }).first();
		await play.tap();
		await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Lyrics" }).first().tap();
		await page.waitForTimeout(800);
		await expect(page.getByRole("tooltip", { includeHidden: true })).toHaveCount(0);
	});
});

test.describe("below the fold", () => {
	test("ranking rows: each name holds all the words its row shows, and the whole row shows focus [all sizes]", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		// axe judges only what is on screen: a tall window puts the whole list there.
		await page.setViewportSize({ width: page.viewportSize()!.width, height: 3000 });
		await page.goto("/streams");
		const list = page.getByRole("list", { name: /^Your songs/ });
		await expect(list).toBeVisible();
		await settled(page);
		await noSeriousA11y(page, "streams rankings");

		const row = list.getByRole("listitem").first();
		const open = row.getByRole("button", { name: /\. Show details$/ });
		await expect(open).toHaveAccessibleName(/: \d+ streams?, .+, first listened .+, last listened .+\. Show details$/);
		await open.focus();
		expect(await open.evaluate((b) => b.matches(":focus-visible"))).toBe(true);
		expect(await row.evaluate((li) => getComputedStyle(li.firstElementChild!).outlineStyle)).toBe("solid");
		// The figures are part of the row: a click on them opens the details too.
		const box = (await row.boundingBox())!;
		await page.mouse.click(box.x + box.width - 12, box.y + box.height / 2);
		await expect(page.getByRole("dialog")).toBeVisible();
	});
});
