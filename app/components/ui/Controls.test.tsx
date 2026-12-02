import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Slider } from "./Controls";

/** A slider wired up the way the seek bar and volume use it: shows what's dragged, commits at the end. */
function Seek({ onCommit }: { onCommit: (v: number) => void }) {
	const [value, setValue] = useState(10);
	return <Slider label="Seek" value={value} onChange={setValue} onCommit={onCommit} />;
}

function setup() {
	const onCommit = vi.fn();
	render(<Seek onCommit={onCommit} />);
	return { onCommit, slider: screen.getByRole("slider", { name: "Seek" }) };
}

describe("<Slider /> commits", () => {
	it("a value set without a pointer or keys, as a screen reader sets it", () => {
		const { onCommit, slider } = setup();
		fireEvent.input(slider, { target: { value: "40" } });
		fireEvent.change(slider);
		expect(onCommit).toHaveBeenCalledTimes(1);
		expect(onCommit).toHaveBeenCalledWith(40);
	});

	it("a drag once, when it's let go on the slider", () => {
		const { onCommit, slider } = setup();
		fireEvent.pointerDown(slider);
		fireEvent.input(slider, { target: { value: "30" } });
		fireEvent.input(slider, { target: { value: "50" } });
		fireEvent.pointerUp(slider);
		fireEvent.change(slider);
		expect(onCommit).toHaveBeenCalledTimes(1);
		expect(onCommit).toHaveBeenCalledWith(50);
	});

	it("a drag let go outside the slider, where no pointerup reaches it", () => {
		const { onCommit, slider } = setup();
		fireEvent.pointerDown(slider);
		fireEvent.input(slider, { target: { value: "60" } });
		fireEvent.change(slider);
		expect(onCommit).toHaveBeenCalledWith(60);
	});

	it("a drag cut short by the browser (a touch that turned into a scroll)", () => {
		const { onCommit, slider } = setup();
		fireEvent.pointerDown(slider);
		fireEvent.input(slider, { target: { value: "25" } });
		fireEvent.pointerCancel(slider);
		expect(onCommit).toHaveBeenCalledWith(25);
	});

	it("a held arrow key once, when the key comes up", () => {
		const { onCommit, slider } = setup();
		for (const value of ["11", "12", "13"]) {
			fireEvent.keyDown(slider, { key: "ArrowRight", repeat: value !== "11" });
			fireEvent.input(slider, { target: { value } });
			fireEvent.change(slider);
		}
		expect(onCommit).not.toHaveBeenCalled();
		fireEvent.keyUp(slider, { key: "ArrowRight" });
		expect(onCommit).toHaveBeenCalledTimes(1);
		expect(onCommit).toHaveBeenCalledWith(13);
	});

	it("a key still held when focus moves away", () => {
		const { onCommit, slider } = setup();
		fireEvent.keyDown(slider, { key: "End" });
		fireEvent.input(slider, { target: { value: "100" } });
		fireEvent.change(slider);
		fireEvent.blur(slider);
		expect(onCommit).toHaveBeenCalledWith(100);
	});

	it("nothing when the value didn't move", () => {
		const { onCommit, slider } = setup();
		fireEvent.pointerDown(slider);
		fireEvent.pointerUp(slider);
		fireEvent.keyDown(slider, { key: "Home" });
		fireEvent.keyUp(slider, { key: "Home" });
		fireEvent.blur(slider);
		expect(onCommit).not.toHaveBeenCalled();
	});
});
