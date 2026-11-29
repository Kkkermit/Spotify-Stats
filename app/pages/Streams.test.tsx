import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { generateDemoDataset } from "../history/demo";
import { useHistory } from "../history/store";
import Streams from "./Streams";

afterEach(() => useHistory.getState().reset());

describe("Streams", () => {
	it("offers the import as a single link when there is no history yet", () => {
		useHistory.setState({ owner: "demo", status: "ready", dataset: null, storageError: null });
		renderWithProviders(<Streams />, { route: "/streams" });
		expect(screen.getByRole("heading", { name: "No listening history yet" })).toBeInTheDocument();
		const link = screen.getByRole("link", { name: "Import your Spotify history" });
		expect(link).toHaveAttribute("href", "/import");
		// A button inside a link is two nested controls: one Tab stop, but two roles for screen readers.
		expect(link.querySelector("button")).toBeNull();
		expect(screen.queryByRole("button", { name: "Import your Spotify history" })).toBeNull();
	});

	it("pages through every play, and starts over when the range changes", { timeout: 15_000 }, async () => {
		const user = userEvent.setup();
		useHistory.setState({ owner: "demo", status: "ready", dataset: generateDemoDataset(), storageError: null });
		renderWithProviders(<Streams />, { route: "/streams?range=all" });
		const log = () => screen.getByRole("region", { name: "Every play" });
		const rows = () => within(log()).getAllByRole("listitem").length;
		expect(rows()).toBe(50);

		await user.click(within(log()).getByRole("button", { name: /^Show more/ }));
		expect(rows()).toBe(250);

		await user.click(screen.getByRole("radio", { name: "1 year" }));
		expect(rows()).toBe(50);
	});
});
