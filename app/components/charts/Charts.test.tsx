import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AreaChart, BarList, ColumnChart } from "./Charts";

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

describe("<ColumnChart /> by keyboard", () => {
	const columns = ["Mon", "Tue", "Wed"].map((d, i) => ({ key: d, label: d, value: [3, 9, 5][i], tooltip: `${d}day` }));

	it("reads out the column the arrow keys reach, from a live region outside the image", () => {
		render(<ColumnChart columns={columns} label="Plays by day" formatValue={(v) => `${v} plays`} />);
		const chart = screen.getByRole("img", { name: /^Plays by day\. .*arrow keys/ });
		chart.focus();
		fireEvent.keyDown(chart, { key: "ArrowRight" });
		// The first press lands on the highest column.
		const status = screen.getByRole("status");
		expect(status).toHaveTextContent("Tueday: 9 plays");
		fireEvent.keyDown(chart, { key: "ArrowRight" });
		expect(status).toHaveTextContent("Wedday: 5 plays");
		fireEvent.keyDown(chart, { key: "Home" });
		expect(status).toHaveTextContent("Monday: 3 plays");
		// An image's contents are hidden from screen readers: the announcement can't live there.
		expect(status.closest('[role="img"]')).toBeNull();
		fireEvent.blur(chart);
		expect(status).toHaveTextContent("");
	});
});

describe("<AreaChart /> by keyboard", () => {
	it("announces the point it moves to from outside the image", () => {
		render(
			<AreaChart
				points={points}
				label="Listening"
				formatX={(t) => `Month ${new Date(t).getUTCMonth() + 1}`}
				formatValue={(v) => `${v} h`}
			/>,
		);
		const chart = screen.getByRole("img", { name: /^Listening\./ });
		fireEvent.keyDown(chart, { key: "ArrowLeft" });
		const status = screen.getByRole("status");
		expect(status).toHaveTextContent("Month 11: 20 h");
		expect(status.closest('[role="img"]')).toBeNull();
	});
});

describe("<BarList />", () => {
	const items = [
		{ key: "a", label: "Lo-fi", value: 0.1, display: "10%" },
		{ key: "b", label: "Jazz", value: 0.05, display: "5%" },
	];
	const widths = (container: HTMLElement) =>
		Array.from(container.querySelectorAll<HTMLElement>("[style]")).map((el) => el.style.width);

	it("measures bars against the longest, even for shares under 1", () => {
		const { container } = render(<BarList label="Genres" items={items} />);
		expect(widths(container)).toEqual(["100%", "50%"]);
	});

	it("keeps an explicit maximum", () => {
		const { container } = render(<BarList label="Skips" items={items} max={1} />);
		expect(widths(container)).toEqual(["10%", "5%"]);
	});

	it("leaves out the position numbers for a list that isn't a ranking", () => {
		render(<BarList label="Per year" items={items} ranked={false} />);
		expect(screen.getByRole("list", { name: "Per year" }).textContent).toBe("Lo-fi10%Jazz5%");
	});
});

describe("<ColumnChart /> labels", () => {
	it("labels fewer columns when narrow, each on one line", () => {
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
		const days = ["Nov 25", "Nov 26", "Nov 27", "Nov 28", "Nov 29", "Nov 30", "Dec 1", "Dec 2"];
		const { container } = render(
			<ColumnChart
				columns={days.map((d, i) => ({ key: d, label: d, value: i + 1, tooltip: d }))}
				label="Streams"
				formatValue={String}
			/>,
		);
		const labels = () =>
			Array.from(container.querySelectorAll<HTMLElement>('[aria-hidden="true"] > span')).map((s) => s.textContent);
		const chart = screen.getByRole("img", { name: /^Streams\./ });

		Object.defineProperty(chart, "clientWidth", { configurable: true, value: 900 });
		act(() => resized.forEach((cb) => cb()));
		expect(labels()).toEqual(days);

		Object.defineProperty(chart, "clientWidth", { configurable: true, value: 260 });
		act(() => resized.forEach((cb) => cb()));
		expect(labels().length).toBeLessThan(days.length);
		expect(labels()[0]).toBe("Nov 25");
	});
});
