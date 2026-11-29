import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { enterDemo, signOut } from "../spotify/auth";
import Settings from "./Settings";

beforeEach(() => enterDemo());
afterEach(() => signOut());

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
});
