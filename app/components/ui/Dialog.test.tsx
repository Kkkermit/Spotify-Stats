import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./Dialog";
import { TooltipLayer } from "./Tooltips";

function Example({ onClose }: { onClose: () => void }) {
	return (
		<Dialog open onClose={onClose} title="New folder" description="Group playlists your way.">
			<label>
				Name
				<input defaultValue="Road trip" />
			</label>
		</Dialog>
	);
}

describe("<Dialog />", () => {
	it("closes on a click on the backdrop", () => {
		const onClose = vi.fn();
		render(<Example onClose={onClose} />);
		const dialog = screen.getByRole("dialog", { name: "New folder" });
		fireEvent.pointerDown(dialog);
		fireEvent.click(dialog);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("stays open when a press that began inside ends on the backdrop (selecting text by dragging)", () => {
		const onClose = vi.fn();
		render(<Example onClose={onClose} />);
		const dialog = screen.getByRole("dialog", { name: "New folder" });
		// The browser sends the click to the nearest element both ends share: the dialog itself.
		fireEvent.pointerDown(screen.getByRole("textbox", { name: "Name" }));
		fireEvent.click(dialog);
		expect(onClose).not.toHaveBeenCalled();
		// The next genuine backdrop click still closes it.
		fireEvent.pointerDown(dialog);
		fireEvent.click(dialog);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("keeps the close button whole beside a long, unbroken title", () => {
		render(
			<Dialog open onClose={() => undefined} title={"Delete " + "x".repeat(300) + "?"}>
				<p>Sure?</p>
			</Dialog>,
		);
		expect(screen.getByRole("button", { name: "Close" })).toHaveClass("shrink-0");
		expect(screen.getByRole("heading").parentElement).toHaveClass("min-w-0");
	});
});

describe("tooltips in a dialog", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it("are drawn inside the open dialog, not under it", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Next" data-tip="Next">
					x
				</button>
				<Example onClose={() => undefined} />
			</>,
		);
		const dialog = screen.getByRole("dialog", { name: "New folder" });
		fireEvent.pointerOver(screen.getByRole("button", { name: "Close" }), { pointerType: "mouse" });
		act(() => {
			vi.advanceTimersByTime(500);
		});
		// A modal dialog is in the top layer: a tip anywhere else would be hidden beneath it.
		expect(dialog).toContainElement(screen.getByRole("tooltip", { hidden: true }));

		// A control on the page itself keeps its tip on the page.
		fireEvent.pointerOver(screen.getByRole("button", { name: "Next", hidden: true }), { pointerType: "mouse" });
		act(() => {
			vi.advanceTimersByTime(500);
		});
		const tip = screen.getByRole("tooltip", { hidden: true });
		expect(tip).toHaveTextContent("Next");
		expect(dialog).not.toContainElement(tip);
	});
});

describe("data-autofocus", () => {
	it("puts focus on the marked field as the dialog opens, not on Close", () => {
		function Page({ open }: { open: boolean }) {
			return (
				<Dialog open={open} onClose={() => undefined} title="New folder">
					<input aria-label="Folder name" data-autofocus />
				</Dialog>
			);
		}
		const { rerender } = render(<Page open={false} />);
		rerender(<Page open />);
		expect(screen.getByRole("textbox", { name: "Folder name" })).toHaveFocus();
	});
});
