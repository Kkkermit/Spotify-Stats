import { describe, expect, it } from "vitest";
import { stepClock, type Clock } from "./clock";

/** Run the clock frame by frame (60 fps) against a target that may differ from real time. */
function run(start: Clock, frames: number, target: (now: number) => number, playing = true): Clock[] {
	const out: Clock[] = [];
	let c = start;
	for (let i = 1; i <= frames; i++) {
		const now = start.at + i * 16;
		c = stepClock(c, target(now), now, playing, start.key);
		out.push(c);
	}
	return out;
}

describe("stepClock", () => {
	const start: Clock = { shown: 10_000, at: 0, key: "a" };

	it("tracks real time when polls agree", () => {
		const frames = run(start, 60, (now) => 10_000 + now);
		expect(frames.at(-1)!.shown).toBeCloseTo(10_000 + 60 * 16, 5);
	});

	it("eases a small correction in without going backwards", () => {
		// A poll says we're 300 ms behind what was shown.
		const frames = run(start, 120, (now) => 9_700 + now);
		for (let i = 1; i < frames.length; i++) expect(frames[i].shown).toBeGreaterThan(frames[i - 1].shown);
		const last = frames.at(-1)!;
		expect(Math.abs(last.shown - (9_700 + last.at))).toBeLessThan(15);
	});

	it("eases forwards when it is behind", () => {
		const frames = run(start, 120, (now) => 10_400 + now);
		const last = frames.at(-1)!;
		expect(Math.abs(last.shown - (10_400 + last.at))).toBeLessThan(15);
	});

	it("snaps on a seek, a skip, a long frame gap, or while paused", () => {
		expect(stepClock(start, 60_000, 16, true, "a").shown).toBe(60_000);
		expect(stepClock(start, 2_000, 16, true, "a").shown).toBe(2_000);
		expect(stepClock(start, 500, 16, true, "b")).toEqual({ shown: 500, at: 16, key: "b" });
		expect(stepClock(start, 10_900, 900, true, "a").shown).toBe(10_900);
		expect(stepClock(start, 10_000, 16, false, "a").shown).toBe(10_000);
		expect(stepClock(null, 1_234, 16, true, "a").shown).toBe(1_234);
	});

	it("ignores a frame with no time elapsed", () => {
		expect(stepClock(start, 99_999, 0, true, "a")).toBe(start);
	});
});
