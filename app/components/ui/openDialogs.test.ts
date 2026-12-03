import { describe, expect, it } from "vitest";
import { dialogOpened, topDialog } from "./openDialogs";

function dialog(): HTMLDialogElement {
	const el = document.createElement("dialog");
	document.body.append(el);
	el.showModal();
	return el;
}

describe("topDialog", () => {
	it("is the dialog opened last", () => {
		const first = dialog();
		const second = dialog();
		const closeFirst = dialogOpened(first);
		const closeSecond = dialogOpened(second);
		expect(topDialog()).toBe(second);
		closeSecond();
		expect(topDialog()).toBe(first);
		closeFirst();
		expect(topDialog()).toBeNull();
	});

	it("skips a dialog the browser has closed before it is reported closed", () => {
		const below = dialog();
		const above = dialog();
		const closeBelow = dialogOpened(below);
		const closeAbove = dialogOpened(above);
		// Esc: the browser closes it at once, the close event (and closeAbove) comes a moment later.
		above.close();
		expect(topDialog()).toBe(below);
		below.close();
		expect(topDialog()).toBeNull();
		closeAbove();
		closeBelow();
	});
});
