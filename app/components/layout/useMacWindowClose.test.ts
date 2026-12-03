import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Env from "../../lib/env";
import { useSettings } from "../../settings/store";
import { leaveWindowFullscreen } from "../../visuals/fullscreen";
import { useMacWindowClose } from "./useMacWindowClose";

/** The desktop app on a Mac, or (mac: false) on Windows and Linux. */
const build = vi.hoisted(() => ({ mac: true }));
vi.mock("../../lib/env", async (importOriginal) => ({
	...(await importOriginal<typeof Env>()),
	IS_DESKTOP: true,
	get IS_MAC() {
		return build.mac;
	},
}));

/**
 * The window as @tauri-apps/api drives it: a close request runs the listener, then destroys the
 * window unless the listener prevented that (window.js, onCloseRequested). Like tao on macOS, it
 * reports itself out of full screen as soon as it's asked; the resize at the end of the animation
 * is sent with `resize()`.
 */
const win = vi.hoisted(() => {
	const done: string[] = [];
	let listener: ((event: { preventDefault: () => void }) => unknown) | undefined;
	let resized: (() => void) | undefined;
	let fullscreen = false;
	return {
		done,
		listening: () => Boolean(listener),
		setFullscreen: (on: boolean) => (fullscreen = on),
		resize: () => resized?.(),
		async requestClose() {
			let prevented = false;
			await listener?.({ preventDefault: () => (prevented = true) });
			if (!prevented) done.push("destroy");
		},
		api: {
			async onCloseRequested(handler: typeof listener) {
				listener = handler;
				return () => {
					done.push("unlisten");
					listener = undefined;
				};
			},
			async onResized(handler: () => void) {
				resized = handler;
				return () => (resized = undefined);
			},
			async hide() {
				done.push("hide");
			},
			async setFullscreen(on: boolean) {
				fullscreen = on;
				done.push(`fullscreen ${on}`);
			},
			async isFullscreen() {
				return fullscreen;
			},
		},
		reset() {
			done.length = 0;
			listener = undefined;
			resized = undefined;
			fullscreen = false;
		},
	};
});
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

// Testing Library unmounts after this file's afterEach, which stops the listener: start afresh.
beforeEach(() => win.reset());
afterEach(() => {
	build.mac = true;
	useSettings.getState().set("closeToTray", false);
});

async function listening() {
	const hook = renderHook(() => useMacWindowClose());
	await vi.waitFor(() => expect(win.listening()).toBe(true));
	return hook;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("useMacWindowClose", () => {
	it("hides the window instead of closing it while the app keeps running in the menu bar", async () => {
		useSettings.getState().set("closeToTray", true);
		await listening();
		await win.requestClose();
		await vi.waitFor(() => expect(win.done).toEqual(["hide"]));
	});

	it("lets the window close (and the app quit) when it doesn't", async () => {
		await listening();
		await win.requestClose();
		expect(win.done).toEqual(["destroy"]);
	});

	it("reads the setting when the window closes, not when it started listening", async () => {
		await listening();
		useSettings.getState().set("closeToTray", true);
		await win.requestClose();
		await vi.waitFor(() => expect(win.done).toEqual(["hide"]));
	});

	it("in full screen, leaves it and hides the window once it is out, whatever is pressed meanwhile", async () => {
		useSettings.getState().set("closeToTray", true);
		win.setFullscreen(true);
		await listening();
		await win.requestClose();
		await vi.waitFor(() => expect(win.done).toEqual(["fullscreen false"]));
		// Pressed again while the window is still on its way out: nothing more, and not closed.
		await win.requestClose();
		await wait(500);
		expect(win.done).toEqual(["fullscreen false"]);
		// The resize at the end of the way out, then a quiet moment: now it hides, once.
		win.resize();
		await vi.waitFor(() => expect(win.done).toEqual(["fullscreen false", "hide"]));
		await wait(100);
		expect(win.done).toEqual(["fullscreen false", "hide"]);
	});

	it("stops listening when the app unmounts", async () => {
		const { unmount } = await listening();
		unmount();
		expect(win.done).toEqual(["unlisten"]);
	});

	it("leaves Windows and Linux alone: their title bar has its own Close", async () => {
		build.mac = false;
		renderHook(() => useMacWindowClose());
		await wait(20);
		expect(win.listening()).toBe(false);
	});
});

describe("leaveWindowFullscreen", () => {
	it("is done at once when the window isn't full screen", async () => {
		await leaveWindowFullscreen();
		expect(win.done).toEqual([]);
	});

	it("waits for a resize that finds the window out of full screen, then for the resizes to stop", async () => {
		win.setFullscreen(true);
		let finished = false;
		const leaving = leaveWindowFullscreen({ quietMs: 60, timeoutMs: 5_000 }).then(() => (finished = true));
		await vi.waitFor(() => expect(win.done).toEqual(["fullscreen false"]));
		await wait(100);
		expect(finished).toBe(false);
		// The animation sends a few: the quiet moment starts again after each.
		win.resize();
		await wait(40);
		win.resize();
		await wait(40);
		expect(finished).toBe(false);
		await leaving;
		expect(finished).toBe(true);
	});

	it("gives up waiting after the time limit", async () => {
		win.setFullscreen(true);
		const started = Date.now();
		await leaveWindowFullscreen({ quietMs: 60, timeoutMs: 150 });
		expect(win.done).toEqual(["fullscreen false"]);
		expect(Date.now() - started).toBeGreaterThanOrEqual(140);
	});
});
