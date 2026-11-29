import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAnnouncer } from "../../lib/notify";
import { useRouteFocus } from "./useRouteFocus";

function Shell() {
	const ref = useRef<HTMLElement>(null);
	useRouteFocus(ref);
	return (
		<>
			<nav>
				<Link to="/plain">Plain page</Link>
				<Link to="/search">Search page</Link>
				<input aria-label="Search everything" />
				<input type="range" aria-label="Volume" />
			</nav>
			<main ref={ref}>
				<Routes>
					<Route path="/" element={<h1>Home</h1>} />
					<Route path="/plain" element={<Heading text="Plain" />} />
					<Route path="/search" element={<SearchLike />} />
				</Routes>
			</main>
		</>
	);
}

function Heading({ text }: { text: string }) {
	return (
		<h1 tabIndex={-1} data-page-heading>
			{text}
		</h1>
	);
}

/** Like the Search page: it focuses its own field as it opens. */
function SearchLike() {
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => input.current?.focus(), []);
	return (
		<>
			<Heading text="Search" />
			<input ref={input} aria-label="Query" />
		</>
	);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useRouteFocus", () => {
	it("moves focus to the new page's heading after navigating", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		fireEvent.click(screen.getByRole("link", { name: "Plain page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("heading", { name: "Plain" })).toHaveFocus();
	});

	it("leaves focus in a text field the page focused itself", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		fireEvent.click(screen.getByRole("link", { name: "Search page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("textbox", { name: "Query" })).toHaveFocus();
	});

	it("leaves focus in the top bar's search when it was opened while the page loaded", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		fireEvent.click(screen.getByRole("link", { name: "Plain page" }));
		// Pressing / (or clicking into search) before the page settles: typing goes there.
		screen.getByRole("textbox", { name: "Search everything" }).focus();
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("textbox", { name: "Search everything" })).toHaveFocus();
	});

	it("still moves focus to the heading from a slider outside the page", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		screen.getByRole("slider", { name: "Volume" }).focus();
		fireEvent.click(screen.getByRole("link", { name: "Plain page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("heading", { name: "Plain" })).toHaveFocus();
	});

	it("announces the page only when focus doesn't move to its heading, so it's never said twice", () => {
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
		document.title = "Plain · Statsify";
		act(() => useAnnouncer.setState({ message: "" }));
		fireEvent.click(screen.getByRole("link", { name: "Plain page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(screen.getByRole("heading", { name: "Plain" })).toHaveFocus();
		expect(useAnnouncer.getState().message).toBe("");

		document.title = "Search · Statsify";
		fireEvent.click(screen.getByRole("link", { name: "Search page" }));
		act(() => vi.advanceTimersByTime(200));
		expect(useAnnouncer.getState().message).toBe("Search");
	});
});
