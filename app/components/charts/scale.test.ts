import { describe, expect, it } from "vitest";
import { hourLabel } from "../../lib/format";
import { BUCKET_TICK, monthTick } from "./bucketLabels";
import { labelStep, LABEL_CHAR_PX } from "./scale";

const HOURS = Array.from({ length: 24 }, (_, h) => hourLabel(h));
const DAYS = ["Nov 25", "Nov 26", "Nov 27", "Nov 28", "Nov 29", "Nov 30", "Dec 1", "Dec 2"];

/** Room each label gets: the distance between two labelled columns. */
const room = (count: number, width: number, step: number) => ((width - 2 * (count - 1)) / count + 2) * step;
const widest = (labels: string[]) => Math.max(...labels.map((l) => l.length)) * LABEL_CHAR_PX;

describe("labelStep", () => {
	it("keeps the asked spacing where the labels fit", () => {
		expect(labelStep(HOURS, 1000, 3)).toBe(3);
		expect(labelStep(DAYS, 900)).toBe(1);
	});

	it("labels fewer columns on a phone, so each label fits on one line", () => {
		for (const width of [240, 300, 340]) {
			const hours = labelStep(HOURS, width, 3);
			expect(hours % 3).toBe(0);
			expect(room(HOURS.length, width, hours)).toBeGreaterThan(widest(HOURS));
			const days = labelStep(DAYS, width);
			expect(days).toBeGreaterThan(1);
			expect(room(DAYS.length, width, days)).toBeGreaterThan(widest(DAYS));
		}
	});

	it("falls back to the asked spacing before the chart has a width", () => {
		expect(labelStep(HOURS, 0, 3)).toBe(3);
		expect(labelStep([], 300, 2)).toBe(2);
	});
});

describe("monthTick", () => {
	it("marks the year, so a month never reads like a day of the month", () => {
		const oct2023 = new Date(2023, 9, 15).getTime();
		// "Oct 23" is how a day axis labels the 23rd of October.
		expect(BUCKET_TICK.month(oct2023)).toBe("Oct ’23");
		expect(monthTick(oct2023)).toBe("Oct ’23");
	});
});
