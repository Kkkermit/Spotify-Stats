import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../../settings/store";
import { isSingleKey, placeTip, tipKeys, tipRepeatsName, workingShortcuts } from "./tips";
import { TooltipLayer } from "./Tooltips";

const hosts: HTMLElement[] = [];

function el(html: string): HTMLElement {
	const host = document.createElement("div");
	host.innerHTML = html;
	document.body.append(host);
	hosts.push(host);
	return host.firstElementChild as HTMLElement;
}

afterEach(() => {
	for (const host of hosts.splice(0)) host.remove();
	useSettings.setState({ singleKeyShortcuts: true });
});

describe("shortcuts in tips", () => {
	it("tells single character keys from combinations that always work", () => {
		for (const single of ["S", "Space", "?", "[", "/", "Shift+?"]) expect(isSingleKey(single)).toBe(true);
		for (const combo of ["Control+K", "Shift+ArrowRight", "Alt+ArrowUp", "F11", "Escape"]) expect(isSingleKey(combo)).toBe(false);
	});

	it("leaves single-key shortcuts out while they're turned off", () => {
		expect(workingShortcuts("/ Control+K", true)).toBe("/ Control+K");
		expect(workingShortcuts("/ Control+K", false)).toBe("Control+K");
		expect(workingShortcuts("S", false)).toBeUndefined();
		expect(workingShortcuts(undefined, true)).toBeUndefined();
	});

	it("shows the first working combination as chips, in the app's key names", () => {
		const next = el(`<button aria-keyshortcuts="Shift+ArrowRight">Next</button>`);
		expect(tipKeys(next, true)).toEqual([["Shift", "→"]]);
		const search = el(`<input aria-keyshortcuts="/ Control+K">`);
		expect(tipKeys(search, true)).toEqual([["/"]]);
		expect(tipKeys(search, false)).toEqual([["Ctrl", "K"]]);
	});

	it("shows sequences from data-tip-keys, none while single keys are off, and none when empty", () => {
		const link = el(`<a data-tip-keys="G O" aria-keyshortcuts="Alt+ArrowUp">Overview</a>`);
		expect(tipKeys(link, true)).toEqual([["G"], ["O"]]);
		expect(tipKeys(link, false)).toEqual([]);
		expect(tipKeys(el(`<a data-tip-keys="" aria-keyshortcuts="Alt+ArrowUp">Pin</a>`), true)).toEqual([]);
		expect(tipKeys(el(`<a data-tip-keys="Control+K">Search</a>`), false)).toEqual([["Ctrl", "K"]]);
	});
});

describe("tips and screen readers", () => {
	it("a tip that repeats the name (or is part of it) adds nothing", () => {
		expect(tipRepeatsName(el(`<button aria-label="Pause Song A">x</button>`), "Pause")).toBe(true);
		expect(tipRepeatsName(el(`<a href="/">  <span>Overview</span></a>`), "overview")).toBe(true);
		expect(tipRepeatsName(el(`<button aria-label="Repeat one track"></button>`), "Repeat")).toBe(true);
	});

	it("a tip that says more than the name describes the element", () => {
		expect(tipRepeatsName(el(`<button aria-label="Show lyrics later"></button>`), "Lyrics running ahead? Show them later")).toBe(false);
		expect(tipRepeatsName(el(`<button aria-label="Full screen" aria-pressed="true"></button>`), "Exit full screen")).toBe(false);
		expect(tipRepeatsName(el(`<span>E</span>`), "Explicit")).toBe(false);
	});
});

describe("tip placement", () => {
	const view = { width: 1000, height: 800 };
	const size = { width: 120, height: 30 };
	const at = (left: number, top: number, w = 40, h = 40) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });

	it("goes above, centred, with the arrow at the element's centre", () => {
		expect(placeTip(at(480, 400), size, view)).toEqual({ side: "top", left: 440, top: 362, arrow: 60 });
	});

	it("flips below when there's no room above, and shifts inside the window at its edges", () => {
		const p = placeTip(at(2, 4), size, view);
		expect(p.side).toBe("bottom");
		expect(p.left).toBe(8);
		// Still pointing at the element, not at the tip's middle.
		expect(p.arrow).toBe(14);
		expect(placeTip(at(990, 400, 10), size, view).left).toBe(872);
	});

	it("goes beside when asked, and to the other side when that one doesn't fit", () => {
		expect(placeTip(at(10, 400), size, view, "right")).toMatchObject({ side: "right", left: 58 });
		expect(placeTip(at(950, 400), size, view, "right")).toMatchObject({ side: "left", left: 822 });
	});

	it("keeps a tip taller than the room on either side inside the window", () => {
		const tall = { width: 200, height: 500 };
		const p = placeTip(at(100, 300, 40, 200), tall, { width: 300, height: 600 });
		expect(p.top).toBeGreaterThanOrEqual(8);
		expect(p.top + tall.height).toBeLessThanOrEqual(600 - 8);
	});
});

describe("<TooltipLayer />", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	function hover(target: Element, pointerType = "mouse") {
		fireEvent.pointerOver(target, { pointerType });
		act(() => {
			vi.advanceTimersByTime(500);
		});
	}

	it("shows the tip, state and key chips after a short delay, out of the accessibility tree when it repeats the name", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Shuffle" aria-pressed="true" data-tip="Shuffle" data-tip-state="on" aria-keyshortcuts="S">
					x
				</button>
			</>,
		);
		const button = screen.getByRole("button", { name: "Shuffle" });
		fireEvent.pointerOver(button, { pointerType: "mouse" });
		expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
		act(() => {
			vi.advanceTimersByTime(500);
		});
		const tip = screen.getByRole("tooltip", { hidden: true });
		expect(tip).toHaveTextContent("Shuffle: onS");
		expect(tip.querySelector("kbd")).toHaveTextContent("S");
		expect(tip).toHaveAttribute("aria-hidden", "true");
		expect(button).not.toHaveAttribute("aria-describedby");
	});

	it("hides single-key chips while those shortcuts are off", () => {
		useSettings.setState({ singleKeyShortcuts: false });
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Lyrics" data-tip="Lyrics" aria-keyshortcuts="L">
					x
				</button>
			</>,
		);
		hover(screen.getByRole("button"));
		expect(screen.getByRole("tooltip", { hidden: true }).querySelector("kbd")).toBeNull();
	});

	it("a tip that adds to the name describes the element while it shows", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Show lyrics later" data-tip="Lyrics running ahead? Show them 0.1 s later">
					x
				</button>
			</>,
		);
		const button = screen.getByRole("button");
		hover(button);
		const tip = screen.getByRole("tooltip");
		expect(tip).not.toHaveAttribute("aria-hidden");
		expect(button).toHaveAccessibleDescription("Lyrics running ahead? Show them 0.1 s later");
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("tooltip")).toBeNull();
		expect(button).not.toHaveAttribute("aria-describedby");
	});

	it("stays away after Esc until the pointer leaves, even when it moves within the control", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Next" data-tip="Next">
					<svg data-testid="icon" />
				</button>
			</>,
		);
		const button = screen.getByRole("button");
		hover(button);
		fireEvent.keyDown(document, { key: "Escape" });
		hover(screen.getByTestId("icon"));
		expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
		fireEvent.pointerOut(button, { pointerType: "mouse", relatedTarget: document.body });
		hover(button);
		expect(screen.getByRole("tooltip", { hidden: true })).toBeInTheDocument();
	});

	it("never shows for touch, and a tap's focus doesn't bring it up", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Next" data-tip="Next">
					x
				</button>
			</>,
		);
		const button = screen.getByRole("button");
		hover(button, "touch");
		expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
		fireEvent.pointerDown(button, { pointerType: "touch" });
		// jsdom can't tell keyboard focus from any other, so this stands in for a browser that
		// counts focus after a tap as keyboard focus.
		vi.spyOn(button, "matches").mockReturnValue(true);
		act(() => button.focus());
		expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
	});
});
