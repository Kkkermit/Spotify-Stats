import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopEffect } from "../lib/platform";
import {
	createMaterialController,
	decideMaterial,
	FOCUS_SETTLE_MS,
	pageSeeThrough,
	SETTLE_MS,
	type MaterialSettings,
	type MaterialWindow,
	type MaterialWindowEvents,
	type WindowState,
} from "./windowMaterial";

const MATERIALS: DesktopEffect[] = ["none", "acrylic", "mica"];
const BOOLS = [false, true];

/** Every window state: windowed, maximised, full screen, minimised (from each), focused or not. */
function* windowStates(): Generator<WindowState> {
	for (const fullscreen of BOOLS)
		for (const maximized of BOOLS)
			for (const minimized of BOOLS) for (const focused of BOOLS) yield { fullscreen, maximized, minimized, focused };
}

const label = (s: WindowState) =>
	`${s.fullscreen ? "full screen" : s.maximized ? "maximised" : "windowed"}${s.minimized ? ", minimised" : ""}, ${s.focused ? "focused" : "unfocused"}`;

describe("window material policy", () => {
	it("decides every combination: the material while see-through without performance mode, a solid page in full screen", () => {
		let checked = 0;
		for (const material of MATERIALS)
			for (const transparency of BOOLS)
				for (const performance of BOOLS)
					for (const state of windowStates()) {
						const got = decideMaterial({ material, transparency, performance }, state);
						const why = `${material}, see-through ${transparency}, performance ${performance}, ${label(state)}`;
						expect(got.effect, why).toBe(!transparency || performance ? "none" : material);
						expect(got.seeThrough, why).toBe(transparency && !state.fullscreen);
						checked++;
					}
		expect(checked).toBe(3 * 2 * 2 * 16);
	});

	it("looks the same focused and unfocused, and never asks for a blur stand-in", () => {
		for (const material of MATERIALS)
			for (const state of windowStates()) {
				const settings = { material, transparency: true, performance: false };
				const focused = decideMaterial(settings, { ...state, focused: true });
				expect(decideMaterial(settings, { ...state, focused: false }), label(state)).toEqual(focused);
				expect(["none", "acrylic", "mica"]).toContain(focused.effect);
			}
	});

	it("keeps the material set through maximising, full screen and minimising (only the page turns solid)", () => {
		const settings: MaterialSettings = { material: "acrylic", transparency: true, performance: false };
		const windowed = { fullscreen: false, maximized: false, minimized: false, focused: true };
		expect(decideMaterial(settings, { ...windowed, maximized: true })).toEqual({ effect: "acrylic", seeThrough: true });
		expect(decideMaterial(settings, { ...windowed, fullscreen: true })).toEqual({
			effect: "acrylic",
			seeThrough: false,
		});
		expect(decideMaterial(settings, { ...windowed, fullscreen: true, minimized: true })).toEqual({
			effect: "acrylic",
			seeThrough: false,
		});
		expect(pageSeeThrough(true, false)).toBe(true);
		expect(pageSeeThrough(true, true)).toBe(false);
		expect(pageSeeThrough(false, false)).toBe(false);
	});
});

/** A desktop window driven by the test: its state, its events, and every material request. */
function fakeWindow(initial: Partial<Omit<WindowState, "focused">> = {}) {
	const calls: string[] = [];
	const state = { fullscreen: false, maximized: false, minimized: false, ...initial };
	let handlers: MaterialWindowEvents | null = null;
	let failNext = 0;
	let inFlight = 0;
	let maxInFlight = 0;
	let requestMs = 0;
	const win: MaterialWindow = {
		async setMaterial(effect, reassert) {
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			try {
				if (requestMs) await new Promise((r) => setTimeout(r, requestMs));
				if (failNext > 0) {
					failNext--;
					throw new Error("refused");
				}
				calls.push(reassert ? `reassert ${effect}` : effect);
			} finally {
				inFlight--;
			}
		},
		readState: async () => ({ ...state }),
		async listen(h) {
			handlers = h;
			return () => {
				handlers = null;
			};
		},
	};
	return {
		win,
		calls,
		state,
		listening: () => handlers !== null,
		focus: (on: boolean) => handlers?.focus(on),
		changed: (kind: "move" | "resize" | "scale") => handlers?.changed(kind),
		failNext: (n: number) => (failNext = n),
		slowRequests: (ms: number) => (requestMs = ms),
		maxInFlight: () => maxInFlight,
	};
}

const ACRYLIC: MaterialSettings = { material: "acrylic", transparency: true, performance: false };

async function started(settings: MaterialSettings = ACRYLIC, initial: Partial<Omit<WindowState, "focused">> = {}) {
	const fake = fakeWindow(initial);
	const controller = createMaterialController(fake.win);
	controller.update(settings);
	controller.start();
	await vi.advanceTimersByTimeAsync(0);
	return { ...fake, controller };
}

/** `count` events of `kind`, one per animation frame, like a drag or an edge being pulled. */
async function burst(fake: ReturnType<typeof fakeWindow>, kind: "move" | "resize" | "scale", count = 30) {
	for (let i = 0; i < count; i++) {
		fake.changed(kind);
		await vi.advanceTimersByTimeAsync(16);
	}
}

describe("window material controller", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("applies the material once at start, after reading the state the window starts in", async () => {
		const w = await started();
		expect(w.calls).toEqual(["acrylic"]);
		expect(w.listening()).toBe(true);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(w.calls).toEqual(["acrylic"]);
	});

	it("sends nothing when focus leaves (the shell keeps the material drawn) and re-asserts once it's back", async () => {
		const w = await started();
		w.focus(false);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(w.calls).toEqual(["acrylic"]);
		w.focus(true);
		await vi.advanceTimersByTimeAsync(FOCUS_SETTLE_MS - 1);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(1);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("rapid focus toggling ends in one re-assert, never another material", async () => {
		const w = await started();
		for (let i = 0; i < 20; i++) {
			w.focus(i % 2 === 1);
			await vi.advanceTimersByTimeAsync(30);
		}
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(FOCUS_SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("maximising: nothing while the window resizes, one re-assert once it settles", async () => {
		const w = await started();
		w.state.maximized = true;
		await burst(w, "resize", 12);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("F11 in and out while another monitor has focus keeps the material, re-asserting after each", async () => {
		const w = await started();
		w.focus(false);
		w.state.fullscreen = true;
		await burst(w, "resize", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
		w.state.fullscreen = false;
		await burst(w, "resize", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		// Never cleared and re-applied (that flashed): the page alone turns solid in full screen.
		expect(w.calls).toEqual(["acrylic", "reassert acrylic", "reassert acrylic"]);
	});

	it("a drag sends nothing until it stops, then one re-assert", async () => {
		const w = await started();
		await burst(w, "move", 60);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(SETTLE_MS - 20);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(20);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("a material chosen while the window is being resized is applied once it settles, alone", async () => {
		const w = await started();
		w.changed("resize");
		w.controller.update({ ...ACRYLIC, material: "mica" });
		await burst(w, "resize", 10);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "mica"]);
	});

	it("moving to a monitor with another scale re-asserts once", async () => {
		const w = await started();
		await burst(w, "move", 20);
		w.changed("scale");
		await burst(w, "resize", 3);
		await burst(w, "move", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("minimised: nothing is sent; restoring re-asserts once", async () => {
		const w = await started();
		w.state.minimized = true;
		w.changed("resize");
		w.focus(false);
		await vi.advanceTimersByTimeAsync(SETTLE_MS + 1_000);
		expect(w.calls).toEqual(["acrylic"]);
		w.state.minimized = false;
		w.changed("resize");
		w.focus(true);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("a window that starts minimised gets its material when it's restored", async () => {
		const w = await started(ACRYLIC, { minimized: true });
		expect(w.calls).toEqual([]);
		w.state.minimized = false;
		w.changed("resize");
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic"]);
	});

	it("performance mode and turning see-through off remove the material; nothing to re-assert then", async () => {
		const w = await started();
		w.controller.update({ ...ACRYLIC, performance: true });
		await vi.advanceTimersByTimeAsync(0);
		expect(w.calls).toEqual(["acrylic", "none"]);
		w.focus(true);
		await burst(w, "move", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "none"]);
		w.controller.update(ACRYLIC);
		await vi.advanceTimersByTimeAsync(0);
		w.controller.update({ ...ACRYLIC, transparency: false });
		await vi.advanceTimersByTimeAsync(0);
		expect(w.calls).toEqual(["acrylic", "none", "acrylic", "none"]);
	});

	it("Clear is applied once and never re-asserted", async () => {
		const w = await started({ material: "none", transparency: true, performance: false });
		w.focus(true);
		await burst(w, "resize", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["none"]);
	});

	it("changes in the same tick are sent as one, and a change back to what's applied sends nothing", async () => {
		const w = await started();
		w.controller.update({ ...ACRYLIC, material: "mica" });
		w.controller.update(ACRYLIC);
		await vi.advanceTimersByTimeAsync(0);
		expect(w.calls).toEqual(["acrylic"]);
		w.controller.update({ ...ACRYLIC, material: "mica" });
		w.controller.update({ ...ACRYLIC, material: "none" });
		await vi.advanceTimersByTimeAsync(0);
		expect(w.calls).toEqual(["acrylic", "none"]);
	});

	it("a refused request is sent afresh at the next chance, not assumed applied", async () => {
		const fake = fakeWindow();
		fake.failNext(1);
		const controller = createMaterialController(fake.win);
		controller.update(ACRYLIC);
		controller.start();
		await vi.advanceTimersByTimeAsync(0);
		expect(fake.calls).toEqual([]);
		fake.focus(true);
		await vi.advanceTimersByTimeAsync(FOCUS_SETTLE_MS);
		expect(fake.calls).toEqual(["acrylic"]);
	});

	it("requests go one at a time, in order", async () => {
		const w = await started();
		w.slowRequests(100);
		w.controller.update({ ...ACRYLIC, material: "mica" });
		await vi.advanceTimersByTimeAsync(10);
		w.controller.update(ACRYLIC);
		await vi.advanceTimersByTimeAsync(10);
		w.controller.update({ ...ACRYLIC, material: "none" });
		await vi.advanceTimersByTimeAsync(1_000);
		expect(w.calls).toEqual(["acrylic", "mica", "acrylic", "none"]);
		expect(w.maxInFlight()).toBe(1);
	});

	it("events that arrive while the state is being read hold the change until they stop too", async () => {
		const fake = fakeWindow();
		let release: (() => void) | undefined;
		const read = fake.win.readState;
		fake.win.readState = () => new Promise((resolve) => (release = () => void read().then(resolve)));
		const controller = createMaterialController(fake.win);
		controller.update(ACRYLIC);
		controller.start();
		await vi.advanceTimersByTimeAsync(0);
		fake.changed("move");
		release?.();
		await vi.advanceTimersByTimeAsync(0);
		expect(fake.calls).toEqual([]);
		fake.win.readState = read;
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(fake.calls).toEqual(["acrylic"]);
	});

	it("after dispose nothing more is sent and the listeners are removed", async () => {
		const w = await started();
		w.changed("resize");
		w.controller.dispose();
		expect(w.listening()).toBe(false);
		w.focus(true);
		w.controller.update({ ...ACRYLIC, material: "mica" });
		await vi.advanceTimersByTimeAsync(5_000);
		expect(w.calls).toEqual(["acrylic"]);
	});
});
