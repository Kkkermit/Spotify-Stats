import { fireEvent, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterDemo, signOut } from "../../spotify/auth";
import { getMyPlaylists, getPlaylistItems } from "../../spotify/endpoints";
import type { Track } from "../../spotify/types";
import { renderWithProviders } from "../testUtils";
import { ScrollContext } from "./scroll";
import { TrackList } from "./TrackList";

beforeEach(() => enterDemo());
afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
});

/** Like the app: the scroll pane is there before any page with a list opens in it. */
function Pane({ tracks }: { tracks: Track[] }) {
	const ref = useRef<HTMLElement>(null);
	const [open, setOpen] = useState(false);
	return (
		<ScrollContext.Provider value={ref}>
			<button type="button" onClick={() => setOpen(true)}>
				Open page
			</button>
			<main ref={ref}>
				<div data-testid="page">{open ? <TrackList label="Tracks" tracks={tracks} onPlay={() => undefined} /> : null}</div>
			</main>
		</ScrollContext.Provider>
	);
}

describe("<TrackList />", () => {
	it("virtualises long lists and re-measures where they start when the page above them changes", async () => {
		const observed: Element[] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe(el: Element) {
					observed.push(el);
				}
				unobserve() {}
				disconnect() {}
			},
		);
		const playlists = await getMyPlaylists();
		const big = playlists.reduce((a, b) => ((a.trackCount ?? 0) > (b.trackCount ?? 0) ? a : b));
		const tracks = (await getPlaylistItems(big.id)).map((i) => i.track);
		expect(tracks.length).toBeGreaterThan(80);

		renderWithProviders(<Pane tracks={tracks} />);
		fireEvent.click(screen.getByRole("button", { name: "Open page" }));
		expect(screen.getByRole("table", { name: "Tracks" })).toHaveAttribute("aria-rowcount", String(tracks.length));
		expect(observed).toContain(screen.getByTestId("page"));
	});
});
