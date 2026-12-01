import { afterEach, describe, expect, it, vi } from "vitest";
import { REST, TILT_LIMITS, tiltAllowed, tiltDepth, tiltToward } from "./tilt";

const box = { left: 100, top: 200, width: 200, height: 200 };
const full = TILT_LIMITS.full;

describe("tiltToward", () => {
	it("rests with the pointer in the middle", () => {
		expect(tiltToward(200, 300, box, full)).toEqual(REST);
	});

	it("turns the side under the pointer away and slides toward it", () => {
		// Right edge, halfway down: turns on the Y axis only, right side away, slides right.
		expect(tiltToward(300, 300, box, full)).toEqual({ rx: 0, ry: 7, tx: 6, ty: 0, gx: 100, gy: 50 });
		// Top edge: the top turns away and the cover slides up.
		expect(tiltToward(200, 200, box, full)).toEqual({ rx: 7, ry: 0, tx: 0, ty: -6, gx: 50, gy: 0 });
		// Bottom left corner: both axes at once.
		expect(tiltToward(100, 400, box, full)).toEqual({ rx: -7, ry: -7, tx: -6, ty: 6, gx: 0, gy: 100 });
	});

	it("is proportional in between", () => {
		const pose = tiltToward(250, 250, box, full);
		expect(pose.ry).toBe(3.5);
		expect(pose.rx).toBe(3.5);
		expect(pose.tx).toBe(3);
		expect(pose.ty).toBe(-3);
		expect(pose.gx).toBe(75);
		expect(pose.gy).toBe(25);
	});

	it("holds the edge pose when the pointer is past the edge", () => {
		expect(tiltToward(900, -50, box, full)).toEqual(tiltToward(300, 200, box, full));
	});

	it("slides a small cover only a few percent of its size", () => {
		const thumb = { left: 0, top: 0, width: 64, height: 64 };
		const pose = tiltToward(64, 32, thumb, full);
		expect(pose.ry).toBe(7);
		expect(pose.tx).toBeCloseTo(1.92, 2);
	});

	it("leans less for the gentle version used in grids", () => {
		const pose = tiltToward(300, 400, box, TILT_LIMITS.gentle);
		expect(pose).toMatchObject({ rx: -4, ry: 4, tx: 3, ty: 3 });
	});

	it("rests for a box with no size (not laid out yet)", () => {
		expect(tiltToward(10, 10, { left: 0, top: 0, width: 0, height: 0 }, full)).toEqual(REST);
	});
});

describe("tiltDepth", () => {
	it("grows with the cover, so big and small covers turn alike", () => {
		expect(tiltDepth({ width: 640, height: 640 })).toBe(2560);
		expect(tiltDepth({ width: 224, height: 224 })).toBe(896);
		expect(tiltDepth({ width: 64, height: 64 })).toBe(600);
	});
});

describe("tiltAllowed", () => {
	const media = (matches: boolean) =>
		vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({ matches, media: query }) as MediaQueryList);
	afterEach(() => {
		delete document.documentElement.dataset.motion;
		delete document.documentElement.dataset.perf;
	});

	it("runs for a mouse or pen that can hover, with motion welcome", () => {
		const spy = media(true);
		expect(tiltAllowed("mouse")).toBe(true);
		expect(tiltAllowed("pen")).toBe(true);
		expect(spy).toHaveBeenCalledWith("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
	});

	it("never runs for touch", () => {
		media(true);
		expect(tiltAllowed("touch")).toBe(false);
	});

	it("stays off with reduced motion or in performance mode", () => {
		media(true);
		document.documentElement.dataset.motion = "reduced";
		expect(tiltAllowed("mouse")).toBe(false);
		document.documentElement.dataset.motion = "full";
		document.documentElement.dataset.perf = "true";
		expect(tiltAllowed("mouse")).toBe(false);
	});

	it("stays off without a hovering fine pointer, or when the system asks for less motion", () => {
		media(false);
		expect(tiltAllowed("mouse")).toBe(false);
	});
});
