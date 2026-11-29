import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { enterDemo, signOut } from "../spotify/auth";
import { getMyPlaylists } from "../spotify/endpoints";
import Playlist from "./Playlist";

beforeEach(() => enterDemo());
afterEach(() => signOut());

describe("Playlist", () => {
	it("starts each playlist afresh: a search in one doesn't filter the next", { timeout: 15_000 }, async () => {
		const [first, second] = await getMyPlaylists();
		const user = userEvent.setup();
		renderWithProviders(
			<>
				<Playlist />
				<Link to={`/playlist/${second.id}`}>Next playlist</Link>
			</>,
			{ route: `/playlist/${first.id}`, path: "/playlist/:id" },
		);
		expect(await screen.findByRole("heading", { level: 1, name: first.name })).toBeInTheDocument();
		await user.type(screen.getByRole("searchbox", { name: "Search this playlist" }), "zzzz");
		await user.click(screen.getByRole("button", { name: "Playlist stats" }));

		await user.click(screen.getByRole("link", { name: "Next playlist" }));
		expect(await screen.findByRole("heading", { level: 1, name: second.name })).toBeInTheDocument();
		expect(screen.getByRole("searchbox", { name: "Search this playlist" })).toHaveValue("");
		expect(screen.getByRole("button", { name: "Playlist stats" })).toHaveAttribute("aria-expanded", "false");
	});
});
