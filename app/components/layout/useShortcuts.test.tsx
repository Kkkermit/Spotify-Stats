import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import { useShortcuts } from "./useShortcuts";

function Shell() {
	useShortcuts(() => undefined);
	return (
		<>
			<a href="/top">Top</a>
			<details>
				<summary>Technical details</summary>
				<p>Stack</p>
			</details>
			<div role="switch" aria-checked="false" tabIndex={0}>
				Lyrics
			</div>
			<button type="button">Pin</button>
		</>
	);
}

describe("Space", () => {
	const togglePlay = vi.fn(async () => undefined);
	beforeEach(() => {
		usePlayer.setState({ togglePlay });
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
	});
	afterEach(() => togglePlay.mockClear());

	it("plays or pauses from anywhere that Space does nothing else", () => {
		fireEvent.keyDown(document.body, { key: " " });
		fireEvent.keyDown(screen.getByRole("link", { name: "Top" }), { key: " " });
		expect(togglePlay).toHaveBeenCalledTimes(2);
	});

	it("is left to the control in focus when Space presses or toggles it", () => {
		for (const control of [screen.getByText("Technical details"), screen.getByRole("switch"), screen.getByRole("button", { name: "Pin" })]) {
			const event = fireEvent.keyDown(control, { key: " " });
			// Not taken over: the browser's own action (opening the details, pressing the button) goes ahead.
			expect(event).toBe(true);
		}
		expect(togglePlay).not.toHaveBeenCalled();
	});
});
