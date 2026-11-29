import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { enterDemo, signOut } from "../spotify/auth";
import Library from "./Library";

beforeEach(() => enterDemo());
afterEach(() => signOut());

describe("Library", () => {
	it("opens the tab named in the address", () => {
		renderWithProviders(<Library />, { route: "/library?tab=albums" });
		expect(screen.getByRole("radio", { name: "Albums" })).toHaveAttribute("aria-checked", "true");
	});

	it("falls back to playlists for an unknown tab, so the tabs stay reachable by keyboard", () => {
		renderWithProviders(<Library />, { route: "/library?tab=podcasts" });
		const playlists = screen.getByRole("radio", { name: "Playlists" });
		expect(playlists).toHaveAttribute("aria-checked", "true");
		expect(playlists).toHaveAttribute("tabindex", "0");
	});
});
