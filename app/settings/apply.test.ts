import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Platform from "../lib/platform";
import { useApplySettings } from "./apply";
import { useSettings } from "./store";

/** Whether the webview takes a zoom: the desktop app does, the browser doesn't. */
const webview = vi.hoisted(() => ({ zooms: true }));
vi.mock("../lib/platform", async (importOriginal) => ({
	...(await importOriginal<typeof Platform>()),
	setWebviewZoom: async () => webview.zooms,
	setWindowTheme: async () => undefined,
}));

afterEach(() => {
	webview.zooms = true;
	useSettings.getState().set("uiScale", 1);
	document.documentElement.removeAttribute("style");
});

const root = () => document.documentElement.style;

describe("interface size", () => {
	it("tells the page how far the desktop webview is zoomed (--ui-zoom), for what lines up with the window's own controls", async () => {
		useSettings.getState().set("uiScale", 1.5);
		const { rerender } = renderHook(() => useApplySettings());
		await vi.waitFor(() => expect(root().getPropertyValue("--ui-zoom")).toBe("1.5"));
		expect(root().fontSize).toBe("");
		useSettings.getState().set("uiScale", 0.75);
		rerender();
		await vi.waitFor(() => expect(root().getPropertyValue("--ui-zoom")).toBe("0.75"));
	});

	it("in the browser, scales the text instead and leaves --ui-zoom at 1 (nothing is zoomed)", async () => {
		webview.zooms = false;
		useSettings.getState().set("uiScale", 1.25);
		renderHook(() => useApplySettings());
		await vi.waitFor(() => expect(root().fontSize).toBe("125%"));
		expect(root().getPropertyValue("--ui-zoom")).toBe("1");
	});
});
