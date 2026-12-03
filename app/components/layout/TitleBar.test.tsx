import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Platform from "../../lib/platform";
import { useFullscreen } from "../../visuals/fullscreen";
import { TitleBar } from "./TitleBar";

/** The desktop app on a Mac, or (mac: false) on Windows and Linux. */
const build = vi.hoisted(() => ({ mac: true }));
vi.mock("../../lib/platform", async (importOriginal) => ({
	...(await importOriginal<typeof Platform>()),
	IS_DESKTOP: true,
	get IS_MAC() {
		return build.mac;
	},
	windowControl: vi.fn(),
}));
const getCurrentWindow = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow }));

afterEach(() => {
	build.mac = true;
	getCurrentWindow.mockReset();
	useFullscreen.setState({ windowFullscreen: false });
});

const bar = () => screen.getByText("Statsify").closest("[data-tauri-drag-region]");

describe("TitleBar on a Mac", () => {
	it("leaves the window buttons to the system's traffic lights and drags by the whole bar, title included", () => {
		getCurrentWindow.mockReturnValue({ isMaximized: async () => false, onResized: async () => () => {} });
		render(<TitleBar />);
		expect(screen.queryAllByRole("button")).toEqual([]);
		expect(screen.getByText("Statsify")).toBeVisible();
		expect(bar()).toHaveAttribute("data-tauri-drag-region", "deep");
		// No Maximise button to label, so the window isn't asked whether it is maximised.
		expect(getCurrentWindow).not.toHaveBeenCalled();
	});

	it("isn't there in full screen, like any title bar", () => {
		useFullscreen.setState({ windowFullscreen: true });
		const { container } = render(<TitleBar />);
		expect(container).toBeEmptyDOMElement();
	});
});

describe("TitleBar on Windows and Linux", () => {
	it("keeps its own buttons, and drags by the bar itself", async () => {
		build.mac = false;
		getCurrentWindow.mockReturnValue({ isMaximized: async () => false, onResized: async () => () => {} });
		render(<TitleBar />);
		for (const name of ["Minimise", "Maximise", "Close"])
			expect(screen.getByRole("button", { name })).toBeInTheDocument();
		// Only the bar and its title drag, not the buttons in it (React writes a bare attribute as "true").
		expect(bar()).toHaveAttribute("data-tauri-drag-region", "true");
		await vi.waitFor(() => expect(getCurrentWindow).toHaveBeenCalled());
	});
});
