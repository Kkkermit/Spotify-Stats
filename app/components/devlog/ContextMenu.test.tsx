import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ContextMenu } from "./ContextMenu";

function setup() {
	render(
		<>
			<button type="button">Before</button>
			<ContextMenu />
		</>,
	);
	const before = screen.getByRole("button", { name: "Before" });
	before.focus();
	fireEvent.contextMenu(document.body, { clientX: 40, clientY: 40 });
	return before;
}

describe("<ContextMenu />", () => {
	it("takes focus when it opens and gives it back on Escape", async () => {
		const user = userEvent.setup();
		const before = setup();
		const menu = screen.getByRole("menu", { name: "Menu" });
		expect(menu).toContainElement(document.activeElement as HTMLElement);

		await user.keyboard("{Escape}");
		expect(screen.queryByRole("menu")).toBeNull();
		expect(before).toHaveFocus();
	});

	it("gives focus back when Tab closes it", async () => {
		const user = userEvent.setup();
		const before = setup();
		await user.keyboard("{Tab}");
		expect(screen.queryByRole("menu")).toBeNull();
		expect(before).toHaveFocus();
	});

	it("leaves the browser's menu alone in text fields", () => {
		render(
			<>
				<input aria-label="Field" />
				<ContextMenu />
			</>,
		);
		fireEvent.contextMenu(screen.getByRole("textbox", { name: "Field" }));
		expect(screen.queryByRole("menu")).toBeNull();
	});
});
