import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import type * as Platform from "../lib/platform";
import { enterDemo, signOut } from "../spotify/auth";
import Settings from "./Settings";

/** Which build the page thinks it's in: the browser, or the desktop app (on a Mac or not) with or without window materials. */
const build = vi.hoisted(() => ({ desktop: false, mac: false, materials: false }));
vi.mock("../lib/platform", async (importOriginal) => {
	const actual = await importOriginal<typeof Platform>();
	return {
		...actual,
		get IS_DESKTOP() {
			return build.desktop;
		},
		get IS_MAC() {
			return build.mac;
		},
		windowMaterialsAvailable: () => build.materials,
	};
});

beforeEach(() => enterDemo());
afterEach(() => {
	signOut();
	build.desktop = false;
	build.mac = false;
	build.materials = false;
});

describe("Settings", () => {
	it("names every group after its heading, including titles with spaces and symbols", async () => {
		renderWithProviders(<Settings />);
		for (const name of ["Appearance", "Motion & performance", "Stats & playback", "Lyrics", "Account", "Data & about"]) {
			expect(await screen.findByRole("region", { name })).toBeInTheDocument();
		}
	});

	it("keeps the slider controls reachable by their names", () => {
		renderWithProviders(<Settings />);
		expect(screen.getByRole("slider", { name: "Transparency level" })).toBeDisabled();
		expect(screen.getByRole("slider", { name: "Interface size" })).toBeInTheDocument();
		expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
	});

	it("describes the transparent background for the build it's in: materials only on Windows", () => {
		const toggle = () => screen.getByRole("switch", { name: "Transparent background" });
		const { unmount } = renderWithProviders(<Settings />);
		expect(toggle()).toHaveAccessibleDescription("Let a soft glow from your current track's artwork show through.");
		unmount();

		build.desktop = true;
		const mac = renderWithProviders(<Settings />);
		expect(toggle()).toHaveAccessibleDescription("Let your desktop show through the window.");
		expect(screen.queryByRole("radiogroup", { name: "Window material" })).not.toBeInTheDocument();
		mac.unmount();

		build.materials = true;
		renderWithProviders(<Settings />);
		expect(toggle()).toHaveAccessibleDescription(/window material below\.$/);
		expect(screen.getByRole("radiogroup", { name: "Window material" })).toBeInTheDocument();
	});

	it("calls the tray the menu bar on a Mac, where the Dock brings the window back too", () => {
		const { unmount } = renderWithProviders(<Settings />);
		expect(screen.queryByRole("switch", { name: /Keep running/ })).not.toBeInTheDocument();
		unmount();

		build.desktop = true;
		const windows = renderWithProviders(<Settings />);
		expect(screen.getByRole("switch", { name: "Keep running in the tray" })).toBeInTheDocument();
		windows.unmount();

		build.mac = true;
		renderWithProviders(<Settings />);
		expect(screen.getByRole("switch", { name: "Keep running in the menu bar" })).toHaveAccessibleDescription(/the Dock icon or the menu bar icon brings it back/);
		expect(screen.queryByRole("switch", { name: "Keep running in the tray" })).not.toBeInTheDocument();
	});
});
