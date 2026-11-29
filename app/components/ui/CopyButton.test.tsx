import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyButton } from "./CopyButton";

const writeText = vi.fn(() => Promise.resolve());

beforeEach(() => {
	vi.useFakeTimers();
	Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => vi.useRealTimers());

describe("<CopyButton />", () => {
	it("copies the value and says so for a moment", async () => {
		render(<CopyButton value="http://127.0.0.1:5173/callback" label="Copy" />);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Copy" }));
		});
		expect(writeText).toHaveBeenCalledWith("http://127.0.0.1:5173/callback");
		expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
		act(() => vi.advanceTimersByTime(1600));
		expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
	});

	it("cancels its timer when it goes away", async () => {
		const { unmount } = render(<CopyButton value="x" label="Copy link" />);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
		});
		unmount();
		expect(vi.getTimerCount()).toBe(0);
	});
});
