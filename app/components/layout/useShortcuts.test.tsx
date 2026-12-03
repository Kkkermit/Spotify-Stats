import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Platform from "../../lib/platform";
import { usePlayer } from "../../player/store";
import { useFullscreen } from "../../visuals/fullscreen";
import { useShortcuts } from "./useShortcuts";

/** The browser (the default), or the desktop app on Windows and Linux, or on a Mac. */
const build = vi.hoisted(() => ({ desktop: false, mac: false }));
vi.mock("../../lib/platform", async (importOriginal) => ({
	...(await importOriginal<typeof Platform>()),
	get IS_DESKTOP() {
		return build.desktop;
	},
	get IS_MAC() {
		return build.mac;
	},
}));

function Shell() {
	useShortcuts(() => undefined);
	return (
		<>
			<a href="/top">Top</a>
			<details>
				<summary>Technical details</summary>
				<p>Stack</p>
			</details>
			<div role="switch" aria-checked="false" tabIndex={0}>
				Lyrics
			</div>
			<button type="button">Pin</button>
		</>
	);
}

describe("Space", () => {
	const togglePlay = vi.fn(async () => undefined);
	beforeEach(() => {
		usePlayer.setState({ togglePlay });
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
	});
	afterEach(() => togglePlay.mockClear());

	it("plays or pauses from anywhere that Space does nothing else", () => {
		fireEvent.keyDown(document.body, { key: " " });
		fireEvent.keyDown(screen.getByRole("link", { name: "Top" }), { key: " " });
		expect(togglePlay).toHaveBeenCalledTimes(2);
	});

	it("is left to the control in focus when Space presses or toggles it", () => {
		for (const control of [screen.getByText("Technical details"), screen.getByRole("switch"), screen.getByRole("button", { name: "Pin" })]) {
			const event = fireEvent.keyDown(control, { key: " " });
			// Not taken over: the browser's own action (opening the details, pressing the button) goes ahead.
			expect(event).toBe(true);
		}
		expect(togglePlay).not.toHaveBeenCalled();
	});
});

describe("Esc in a full-screen window", () => {
	beforeEach(() => {
		build.desktop = true;
		useFullscreen.setState({ windowFullscreen: true, view: null });
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
	});
	afterEach(() => {
		build.desktop = false;
		build.mac = false;
		useFullscreen.setState({ windowFullscreen: false });
	});

	it("leaves full screen on Windows and Linux, like a browser", async () => {
		fireEvent.keyDown(document.body, { key: "Escape" });
		await vi.waitFor(() => expect(useFullscreen.getState().windowFullscreen).toBe(false));
	});

	it("is left alone on a Mac, where full screen is the system's (the green button, ⌃⌘F)", async () => {
		build.mac = true;
		const event = fireEvent.keyDown(document.body, { key: "Escape" });
		expect(event).toBe(true);
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(useFullscreen.getState().windowFullscreen).toBe(true);
	});
});
