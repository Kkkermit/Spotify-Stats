import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { entityRows, sortEntities } from "../../analytics/entities";
import type { Dataset } from "../../history/dataset";
import { generateDemoDataset } from "../../history/demo";
import { useHistory } from "../../history/store";
import { enterDemo, signOut } from "../../spotify/auth";
import { renderWithProviders } from "../testUtils";
import { EntitySheet } from "./EntitySheet";
import { openEntity, useEntitySheet } from "./sheetStore";

let ds: Dataset;
beforeEach(() => {
	enterDemo();
	ds = generateDemoDataset();
	useHistory.setState({ owner: "demo", status: "ready", dataset: ds, storageError: null });
});
afterEach(() => {
	useEntitySheet.getState().close();
	useHistory.getState().reset();
	signOut();
});

describe("<EntitySheet />", () => {
	it("moves focus to the new title when you open a song from inside the sheet, and again on Back", async () => {
		const user = userEvent.setup();
		const artist = sortEntities(entityRows(ds, "artist"), "streams")[0];
		renderWithProviders(<EntitySheet />);
		act(() => openEntity({ ref: artist.ref }));

		expect(await screen.findByRole("heading", { level: 2, name: artist.name })).toBeInTheDocument();
		const firstSong = within(screen.getByRole("list", { name: "Top songs" })).getAllByRole("button")[0];
		await user.click(firstSong);

		const songTitle = screen.getByRole("heading", { level: 2 });
		expect(songTitle).not.toHaveTextContent(artist.name);
		expect(songTitle).toHaveFocus();

		await user.click(screen.getByRole("button", { name: "Back" }));
		expect(screen.getByRole("heading", { level: 2, name: artist.name })).toHaveFocus();
	});

	it("leaves focus to the dialog when it first opens", async () => {
		const artist = sortEntities(entityRows(ds, "artist"), "streams")[0];
		renderWithProviders(<EntitySheet />);
		act(() => openEntity({ ref: artist.ref }));
		expect(await screen.findByRole("heading", { level: 2, name: artist.name })).not.toHaveFocus();
	});
});
