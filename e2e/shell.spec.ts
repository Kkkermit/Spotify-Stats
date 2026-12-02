import { expect, test, type Locator, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { desktopOnlyUnlessAllSizes, seedDemo } from "./helpers";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";

/**
 * The app shell, the pages outside it and the shared overlays, laid out as people see them: sheets
 * and menus that fit short screens, names cut short in their rows, rows spaced alike, dialog
 * buttons that fit a small phone, title bar buttons whose ring and colours show.
 */

desktopOnlyUnlessAllSizes();

const box = async (locator: Locator) => {
	const b = await locator.boundingBox();
	if (!b) throw new Error("not on screen");
	return b;
};

/** The colour an element paints behind its content, as [r, g, b, a] (0-255), whatever notation the browser reports. */
const background = (locator: Locator) =>
	locator.evaluate((el) => {
		const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
		ctx.fillStyle = getComputedStyle(el).backgroundColor;
		ctx.fillRect(0, 0, 1, 1);
		return Array.from(ctx.getImageData(0, 0, 1, 1).data);
	});

test.describe("phone", () => {
	test("the More sheet fits a phone on its side: Close stays in reach and the list scrolls", async ({ page }) => {
		await page.setViewportSize({ width: 568, height: 320 });
		await seedDemo(page);
		await page.goto("/");
		await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More", exact: true }).click();
		const sheet = page.getByRole("dialog", { name: "More" });
		await expect(sheet).toBeVisible();
		await expect.poll(async () => (await box(sheet)).y).toBeGreaterThanOrEqual(0);
		await expect(sheet.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
		const settings = sheet.getByRole("link", { name: "Settings" });
		await settings.scrollIntoViewIfNeeded();
		await expect(settings).toBeInViewport({ ratio: 1 });
		await settings.click();
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
	});
});

test.describe("top bar", () => {
	test("on a window 384 px high (200 % zoom), the bars slim down and leave the page more room", async ({ page }) => {
		await page.setViewportSize({ width: 683, height: 384 });
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
		// The top bar and each tab are 48 px instead of 64.
		const [main, tab] = await Promise.all([
			box(page.locator("#main")),
			box(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" })),
		]);
		expect(main.y).toBeLessThanOrEqual(48);
		expect(tab.height).toBeLessThanOrEqual(48);
		// Every tab still shows its name.
		for (const name of ["Overview", "Top", "Library", "Search", "More"])
			await expect(page.getByRole("navigation", { name: "Main" }).getByText(name, { exact: true })).toBeInViewport({
				ratio: 1,
			});
	});

	for (const width of [1366, 2560]) {
		test(`its controls line up with the page's edges at ${width} px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await seedDemo(page);
			await page.goto("/settings");
			const heading = page.getByRole("heading", { level: 1, name: "Settings" });
			await expect(heading).toBeVisible();
			// The page's content edges: its heading on the left, a card of the right-hand column on the right.
			const [back, account, h, card] = await Promise.all([
				box(page.getByRole("button", { name: "Go back" })),
				box(page.getByRole("button", { name: "Account" })),
				box(heading),
				box(page.getByRole("region", { name: "Motion & performance" })),
			]);
			expect(Math.abs(back.x - h.x)).toBeLessThanOrEqual(1);
			expect(Math.abs(account.x + account.width - (card.x + card.width))).toBeLessThanOrEqual(1);
		});
	}
});

test.describe("sidebar", () => {
	test("a long pinned name is cut short on its own line, and only the current page is marked", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		// As long as a folder's name can be (60 characters).
		const name = "Chill mixes for late nights, long weekends and slow Sundays";
		await page.getByRole("main").getByRole("button", { name: "New folder" }).click();
		// The name field shows it has focus with a strong border, like every text field.
		const field = page.getByPlaceholder("Folder name");
		await expect(field).toBeFocused();
		expect(await field.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgb(255, 255, 255)");
		await field.fill(name);
		await page.getByRole("button", { name: "Create" }).click();
		await page
			.getByRole("link", { name: /^Chill mixes/ })
			.first()
			.click();
		await page.getByRole("button", { name: "Pin to sidebar" }).click();
		const pin = page.getByRole("list", { name: "Pinned" }).getByRole("link", { name });
		await expect(pin).toBeVisible();
		// One line inside its 44 px row: a wrapped name would spill over the rows around it.
		const label = await pin.evaluate((el) => {
			const text = Array.from(el.querySelectorAll("span"))
				.filter((s) => s.textContent === el.textContent)
				.at(-1)!;
			return { height: text.getBoundingClientRect().height, cut: text.scrollWidth > text.clientWidth };
		});
		expect(label.height).toBeLessThanOrEqual(24);
		expect(label.cut).toBe(true);
		expect((await box(pin)).height).toBeLessThanOrEqual(44);

		// The marker beside the current page grows in; the other pages have none.
		const nav = page.getByRole("navigation", { name: "Main" });
		const marker = (link: Locator) =>
			link.evaluate((el) => el.querySelector("span[aria-hidden]")!.getBoundingClientRect().height);
		await nav.getByRole("link", { name: "Library" }).click();
		await expect.poll(() => marker(nav.getByRole("link", { name: "Library" }))).toBe(20);
		expect(await marker(nav.getByRole("link", { name: "Overview" }))).toBe(0);
	});

	test("signed in, Sign out under your name is a 24 px target", async ({ page }) => {
		await mockSpotify(page);
		await page.goto("/");
		const signOut = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Sign out" });
		await expect(signOut).toBeVisible();
		expect((await box(signOut)).height).toBeGreaterThanOrEqual(24);
	});

	test("a playlist card's menu button stays dark over the artwork on Light, so its icon shows", async ({ page }) => {
		await seedDemo(page, { theme: "light" });
		await page.goto("/library");
		const card = page
			.locator(".card-interactive")
			.filter({ has: page.getByRole("link", { name: "Focus Flow", exact: true }) });
		await card.hover();
		const button = card.getByRole("button", { name: "More for Focus Flow" });
		await button.hover();
		await expect
			.poll(async () => {
				const [r, g, b, a] = await background(button);
				return a > 128 && r < 80 && g < 80 && b < 80;
			})
			.toBe(true);
		expect((await box(button)).width).toBe(32);
	});
});

test.describe("settings", () => {
	/** Per group: heading to first row, between rows, and last row to the card's edge (px). */
	const spacing = (page: Page) =>
		page.locator("#main").evaluate((main) => {
			// What a row shows: text, controls and boxes with a fill or border of their own.
			const content = (row: Element) => {
				let top = Infinity;
				let bottom = -Infinity;
				const visit = (el: Element) => {
					const r = el.getBoundingClientRect();
					if (!r.width || !r.height || el.closest(".sr-only")) return;
					const cs = getComputedStyle(el);
					const boxy =
						cs.backgroundColor !== "rgba(0, 0, 0, 0)" ||
						parseFloat(cs.borderTopWidth) > 0 ||
						["BUTTON", "INPUT"].includes(el.tagName);
					if (boxy || !el.children.length) {
						top = Math.min(top, r.top);
						bottom = Math.max(bottom, r.bottom);
					} else Array.from(el.children).forEach(visit);
				};
				Array.from(row.children).forEach(visit);
				return { top, bottom };
			};
			return Array.from(main.querySelectorAll("section[aria-labelledby]")).map((group) => {
				const rows = Array.from(group.querySelector(":scope > div")!.children).filter(
					(r) => r.getBoundingClientRect().height > 0,
				);
				const heading = (group.querySelector(":scope > p") ?? group.querySelector("h2"))!.getBoundingClientRect();
				const c = rows.map(content);
				return {
					first: Math.round(c[0].top - heading.bottom),
					between: c.slice(1).map((x, i) => Math.round(x.top - c[i].bottom)),
					end: Math.round(group.getBoundingClientRect().bottom - c[c.length - 1].bottom),
				};
			});
		});

	test("every row is spaced alike, in every group, with nothing left under the last", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		const groups = await spacing(page);
		expect(groups.length).toBeGreaterThanOrEqual(7);
		const { first, end } = groups[0];
		const between = groups[0].between[0];
		for (const g of groups) {
			expect(g.first).toBe(first);
			expect(g.end).toBe(end);
			for (const gap of g.between) expect(gap).toBe(between);
		}
	});

	test("a custom colour's fields show whole values on a 320 px phone, show focus, and say when a hex is mistyped", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 320, height: 700 });
		await seedDemo(page, { accent: "custom", accentColor: "#ffff66" });
		await page.goto("/settings");
		const red = page.getByRole("spinbutton", { name: "Red" });
		await red.scrollIntoViewIfNeeded();
		for (const name of ["Red", "Green", "Blue"]) {
			const field = page.getByRole("spinbutton", { name });
			// "255" whole, not "25".
			expect(await field.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		}
		// Keyboard focus shows: the field's border turns the text colour (white on Midnight).
		await page.getByRole("textbox", { name: "Hex" }).focus();
		await page.keyboard.press("Tab");
		await expect(red).toBeFocused();
		expect(await red.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgb(255, 255, 255)");

		const hex = page.getByRole("textbox", { name: "Hex" });
		await hex.fill("#12zz");
		await expect(hex).toHaveAttribute("aria-invalid", "true");
		await expect(hex).toHaveAccessibleDescription(/six of 0–9 and A–F/);
		await hex.fill("#3366ff");
		await expect(hex).not.toHaveAttribute("aria-invalid");
	});

	test("the Client ID's error sits under the field, and Save and sign in is as tall as the field [all sizes]", async ({
		page,
	}) => {
		await page.addInitScript(() =>
			localStorage.setItem("ss.settings", JSON.stringify({ state: { motion: "reduced" }, version: 2 })),
		);
		await page.goto("/setup");
		const field = page.getByRole("textbox", { name: "Client ID", exact: true });
		await field.fill("not-a-client-id");
		const submit = page.getByRole("button", { name: "Save and sign in" });
		await submit.click();
		const error = page.getByText("That doesn't look right.");
		await expect(error).toBeVisible();
		const [f, e, s] = await Promise.all([box(field), box(error), box(submit)]);
		expect(e.y).toBeGreaterThanOrEqual(f.y + f.height);
		if (s.y > f.y + f.height) expect(e.y).toBeLessThan(s.y);
		else expect(Math.abs(s.height - f.height)).toBeLessThanOrEqual(1);
	});
});

test.describe("dialogs", () => {
	test("a dialog's buttons fit a 320 px phone", async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await mockSpotify(page);
		await page.goto("/settings");
		await page.getByRole("button", { name: "Sign out and erase data" }).click();
		const dialog = page.getByRole("dialog", { name: "Sign out and erase local data?" });
		await expect(dialog).toBeVisible();
		const d = await box(dialog);
		for (const name of ["Cancel", "Erase and sign out"]) {
			const b = await box(dialog.getByRole("button", { name }));
			expect(b.x).toBeGreaterThanOrEqual(d.x);
			expect(b.x + b.width).toBeLessThanOrEqual(d.x + d.width);
		}
		expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
	});
});

test.describe("menus", () => {
	test("a song's menu that fits neither above nor below its button scrolls, and never covers the button", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1366, height: 480 });
		await seedDemo(page);
		await page.goto("/top/tracks");
		const buttons = page.getByRole("button", { name: /^More options for / });
		await expect(buttons.first()).toBeVisible();
		// The row nearest the middle of the window: the least room on either side.
		const middle = await buttons.evaluateAll((els) => {
			const centre = (el: Element) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
			return els.reduce(
				(best, el, i) =>
					Math.abs(centre(el) - innerHeight / 2) < Math.abs(centre(els[best]) - innerHeight / 2) ? i : best,
				0,
			);
		});
		const button = buttons.nth(middle);
		await button.click();
		const menu = page.getByRole("menu");
		await expect(menu).toBeVisible();
		await expect(menu).toBeInViewport({ ratio: 1 });
		const [m, b] = await Promise.all([box(menu), box(button)]);
		expect(m.y >= b.y + b.height || m.y + m.height <= b.y).toBe(true);
		// Every item can be reached from the keyboard, the last one scrolled into view.
		await page.keyboard.press("End");
		const last = menu.getByRole("menuitem").last();
		await expect(last).toBeFocused();
		await expect(last).toBeInViewport({ ratio: 1 });
	});
});

test.describe("right-click menu", () => {
	test("it stays on a short screen, and opens over a dialog", async ({ page }) => {
		await page.setViewportSize({ width: 844, height: 390 });
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
		// Near the bottom edge, on the player bar but not on a slider (fields keep the browser's menu).
		const player = await box(page.getByRole("region", { name: "Player" }));
		await page.mouse.click(player.x + 4, player.y + player.height - 4, { button: "right" });
		const menu = page.getByRole("menu", { name: "Menu" });
		await expect(menu).toBeVisible();
		await expect(menu).toBeInViewport({ ratio: 1 });
		await page.keyboard.press("Escape");

		await page.locator("body").press("?");
		const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		await expect(dialog).toBeVisible();
		await dialog.getByText("Play / pause").click({ button: "right" });
		await expect(menu).toBeVisible();
		await expect(menu.getByRole("menuitem", { name: "Back" })).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(menu).toBeHidden();
		await expect(dialog).toBeVisible();
	});
});

test.describe("toasts", () => {
	test("a toast's icon and close button line up with its title", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		await page.getByRole("button", { name: "Clear cache" }).click();
		const toast = page.locator("[data-toast]").filter({ hasText: "Cache cleared" });
		await expect(toast).toBeVisible();
		// Measured in one go: the toast slides in, and everything in it moves together.
		const offsets = () =>
			toast.evaluate((el) => {
				const middle = (e: Element) => {
					const r = e.getBoundingClientRect();
					return r.top + r.height / 2;
				};
				const title = middle(el.querySelector("p")!);
				const icon = middle(el.querySelector("svg")!);
				const close = middle(el.querySelector('button[aria-label="Dismiss notification"]')!);
				return [icon - title, close - title].map((d) => Math.round(Math.abs(d)));
			});
		await expect.poll(offsets).toEqual([0, 0]);
	});
});

test.describe("signing in", () => {
	test("the sign-in hint's Dismiss button sits in its corner", async ({ page }) => {
		await page.addInitScript((clientId) => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { clientId, motion: "reduced" }, version: 2 }));
			localStorage.setItem(
				"ss.auth.pending",
				JSON.stringify({
					verifier: "v".repeat(64),
					state: "s1",
					redirectUri: `${location.origin}/callback`,
					createdAt: Date.now(),
				}),
			);
		}, CLIENT_ID);
		await page.goto("/");
		const hint = page.getByRole("status").filter({ hasText: "Sign-in didn't finish" });
		await expect(hint).toBeVisible();
		const [h, d] = await Promise.all([box(hint), box(hint.getByRole("button", { name: "Dismiss" }))]);
		expect(h.x + h.width - (d.x + d.width)).toBeLessThanOrEqual(12);
		expect(d.y - h.y).toBeLessThanOrEqual(12);
	});

	test("desktop: the wait takes the focus from Connect Spotify and shows Cancel", async ({ page }) => {
		await fakeDesktop(page);
		await page.addInitScript((clientId) => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { clientId, motion: "reduced" }, version: 2 }));
		}, CLIENT_ID);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).focus();
		await page.keyboard.press("Enter");
		const waiting = page.getByRole("status").filter({ hasText: "Finish signing in" });
		await expect(waiting).toBeFocused();
		await expect(waiting.getByRole("button", { name: "Cancel" })).toBeInViewport({ ratio: 1 });
		// The next Tab goes on from there, not from the top of the page.
		await page.keyboard.press("Tab");
		await expect(waiting.getByRole("button", { name: "Wrong Client ID?" })).toBeFocused();
	});
});

test.describe("desktop title bar", () => {
	test("its focus rings show inside the window, and Close turns red under the pointer", async ({ page }) => {
		await fakeDesktop(page);
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
		for (const name of ["Minimise", "Maximise", "Close"]) {
			const button = page.getByRole("button", { name, exact: true });
			await button.focus();
			await page.keyboard.press("Shift+Tab");
			await page.keyboard.press("Tab");
			await expect(button).toBeFocused();
			// The ring's outer edge, from the button's box, its offset and its width.
			const ring = await button.evaluate((el) => {
				const r = el.getBoundingClientRect();
				const cs = getComputedStyle(el);
				const out = parseFloat(cs.outlineOffset) + parseFloat(cs.outlineWidth);
				return { top: r.top - out, right: r.right + out, style: cs.outlineStyle };
			});
			expect(ring.style).toBe("solid");
			expect(ring.top).toBeGreaterThanOrEqual(0);
			expect(ring.right).toBeLessThanOrEqual(page.viewportSize()!.width);
		}
		const close = page.getByRole("button", { name: "Close", exact: true });
		await close.hover();
		await expect.poll(async () => (await background(close)).slice(0, 3)).toEqual([196, 43, 28]);
	});
});
