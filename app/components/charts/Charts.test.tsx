import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AreaChart, ColumnChart } from "./Charts";

const points = Array.from({ length: 12 }, (_, i) => ({ t: Date.UTC(2026, i, 1), v: i * 2 }));

afterEach(() => vi.unstubAllGlobals());

describe("<AreaChart />", () => {
	it("redraws at the new width when its container is resized", () => {
		const resized: (() => void)[] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(cb: () => void) {
					resized.push(cb);
				}
				observe() {}
				disconnect() {}
			},
		);
		const { container } = render(<AreaChart points={points} label="Listening" formatX={String} formatValue={String} />);
		const chart = screen.getByRole("img", { name: /^Listening\./ });
		const gridRight = () => container.querySelector("svg line")?.getAttribute("x2");
		const before = gridRight();

		Object.defineProperty(chart, "clientWidth", { configurable: true, value: 800 });
		act(() => resized.forEach((cb) => cb()));
		// 800px wide minus 44px of axis on the left and 12px of padding on the right.
		expect(gridRight()).toBe("788");
		expect(gridRight()).not.toBe(before);
	});
});

describe("<ColumnChart />", () => {
	it("drops the tooltip instead of crashing when the hovered column goes away", () => {
		const columns = (n: number) => Array.from({ length: n }, (_, i) => ({ key: String(i), label: String(i), value: i + 1, tooltip: `Column ${i}` }));
		const { container, rerender } = render(<ColumnChart columns={columns(10)} label="Plays" formatValue={String} />);
		const bars = container.querySelectorAll(".group");
		fireEvent.pointerEnter(bars[9]);
		expect(screen.getByText("Column 9")).toBeInTheDocument();

		rerender(<ColumnChart columns={columns(3)} label="Plays" formatValue={String} />);
		expect(screen.queryByText(/^Column /)).toBeNull();
	});
});
