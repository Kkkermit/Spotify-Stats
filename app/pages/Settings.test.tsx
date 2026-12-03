import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import type * as Platform from "../lib/platform";
import { enterDemo, signOut } from "../spotify/auth";
import Settings from "./Settings";

/** Which build the page thinks it's in: the browser, or the desktop app with or without window materials. */
const build = vi.hoisted(() => ({ desktop: false, materials: false }));
vi.mock("../lib/platform", async (importOriginal) => {
	const actual = await importOriginal<typeof Platform>();
	return {
		...actual,
		get IS_DESKTOP() {
			return build.desktop;
		},
		windowMaterialsAvailable: () => build.materials,
	};
});

beforeEach(() => enterDemo());
afterEach(() => {
	signOut();
	build.desktop = false;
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
		const description = () => screen.getByRole("switch", { name: "Transparent background" }).closest("[class]")?.parentElement?.textContent ?? "";
		const { unmount } = renderWithProviders(<Settings />);
		expect(description()).toContain("soft glow from your current track's artwork");
		unmount();

		build.desktop = true;
		const mac = renderWithProviders(<Settings />);
		expect(description()).toContain("Let your desktop show through the window.");
		expect(description()).not.toMatch(/frosted|Windows/);
		mac.unmount();

		build.materials = true;
		renderWithProviders(<Settings />);
		expect(description()).toContain("window material below");
	});
});
