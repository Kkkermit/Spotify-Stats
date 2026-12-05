import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Env from "./env";
import type * as Platform from "./platform";

// The saved copy under faults (the shell's state_load / state_save slow, silent or ahead of the
// WebView), with the Rust side (src-tauri/src/app_state.rs) replaced by a file in memory that
// behaves like it: every write that changes something counts up the generation.
let file: { generation: number; entries: Record<string, string | null> } = { generation: 0, entries: {} };
let loadAnswer: () => Promise<unknown> = () => Promise.resolve(structuredClone(file));
let loads = 0;
vi.mock("./env", async (orig) => ({ ...(await orig<typeof Env>()), IS_DESKTOP: true }));
vi.mock("./platform", async (orig) => ({
	...(await orig<typeof Platform>()),
	invokeDesktop: vi.fn(async (cmd: string, args: { changes?: Record<string, string | null> } = {}) => {
		if (cmd === "state_load") {
			loads += 1;
			return loadAnswer();
		}
		if (cmd === "state_save") {
			const next = { ...file.entries, ...args.changes };
			if (JSON.stringify(next) !== JSON.stringify(file.entries))
				file = { generation: file.generation + 1, entries: next };
			return file.generation;
		}
		throw new Error(`unexpected ${cmd}`);
	}),
}));

const { resetKeptForTests, restoreKeptState } = await import("./keptState");
const { writeJSON } = await import("./storage");
const { resetWebStorageForTests } = await import("./webStorage");

const never = () => new Promise<never>(() => undefined);

function resetAll() {
	localStorage.clear();
	file = { generation: 0, entries: {} };
	loadAnswer = () => Promise.resolve(structuredClone(file));
	loads = 0;
	resetKeptForTests();
	resetWebStorageForTests();
}

beforeEach(() => {
	vi.useFakeTimers();
	resetAll();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("a read the shell never answers", () => {
	it("is asked again beside it, and saving starts once one answers", async () => {
		file = { generation: 2, entries: { "ss.settings": '{"state":{"theme":"oled"},"version":2}' } };
		const answers = [never, () => Promise.resolve(structuredClone(file))];
		loadAnswer = () => (answers.shift() ?? never)();
		const restored = restoreKeptState(3_000);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(await restored).toEqual([]);
		writeJSON("ss.demo", true);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(loads).toBe(2);
		expect(localStorage.getItem("ss.settings")).toBe('{"state":{"theme":"oled"},"version":2}');
		expect(file.entries).toEqual({ "ss.settings": '{"state":{"theme":"oled"},"version":2}', "ss.demo": "true" });
	});

	it("isn't asked again and again while two are unanswered", async () => {
		loadAnswer = never;
		void restoreKeptState(3_000);
		await vi.advanceTimersByTimeAsync(120_000);
		expect(loads).toBe(2);
	});
});
