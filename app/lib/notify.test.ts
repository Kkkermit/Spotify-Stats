import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast, useToasts } from "./notify";

const titles = () => useToasts.getState().toasts.map((t) => t.title);

beforeEach(() => {
	vi.useFakeTimers();
	useToasts.setState({ toasts: [] });
});
afterEach(() => {
	useToasts.getState().hold(false);
	vi.useRealTimers();
});

describe("toasts", () => {
	it("go away on their own after a few seconds", () => {
		toast("Saved");
		vi.advanceTimersByTime(4_000);
		expect(titles()).toEqual(["Saved"]);
		vi.advanceTimersByTime(600);
		expect(titles()).toEqual([]);
	});

	it("wait while held (pointer over them or focus in one), then get their full time again", () => {
		toast("Saved", { action: { label: "Open", run: () => undefined } });
		vi.advanceTimersByTime(7_000);
		useToasts.getState().hold(true);
		toast("Second");
		vi.advanceTimersByTime(60_000);
		expect(titles()).toEqual(["Saved", "Second"]);
		useToasts.getState().hold(false);
		vi.advanceTimersByTime(4_600);
		expect(titles()).toEqual(["Saved"]);
		vi.advanceTimersByTime(3_500);
		expect(titles()).toEqual([]);
	});

	it("dismissed by hand, never come back", () => {
		const id = toast("Saved");
		useToasts.getState().hold(true);
		useToasts.getState().dismiss(id);
		useToasts.getState().hold(false);
		vi.advanceTimersByTime(10_000);
		expect(titles()).toEqual([]);
	});
});
