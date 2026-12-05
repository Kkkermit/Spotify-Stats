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

const { MARKER_KEY, onLateRestore, putBackRestored, resetKeptForTests, restoreKeptState } = await import("./keptState");
const { removeKey, writeJSON } = await import("./storage");
const { resetWebStorageForTests } = await import("./webStorage");
const { useSettings } = await import("../settings/store");

const settled = () => vi.advanceTimersByTimeAsync(0);
const never = () => new Promise<never>(() => undefined);

/**
 * Start-up with a file that answers only when told to: the app shows after 3 s without it, and
 * `answer()` hands it over.
 */
async function startWithSlowFile() {
	let answer: (value: unknown) => void = () => undefined;
	loadAnswer = () => new Promise((resolve) => (answer = resolve));
	const late = vi.fn();
	onLateRestore(late);
	const restored = restoreKeptState(3_000);
	await vi.advanceTimersByTimeAsync(3_000);
	expect(await restored).toEqual([]);
	return {
		late,
		answer: async () => {
			answer(structuredClone(file));
			await settled();
		},
	};
}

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

describe("changes made while a file that is ahead of the WebView was slow to answer", () => {
	it("a sign-out on what the file holds stands, though the WebView was behind it elsewhere", async () => {
		// The WebView lost the latest theme, not the sign-in; the user signs out while waiting.
		localStorage.setItem("ss.auth", '{"refreshToken":"r1"}');
		localStorage.setItem("ss.settings", '{"state":{"theme":"midnight"},"version":2}');
		localStorage.setItem(MARKER_KEY, "4");
		file = {
			generation: 5,
			entries: { "ss.auth": '{"refreshToken":"r1"}', "ss.settings": '{"state":{"theme":"forest"},"version":2}' },
		};
		const slow = await startWithSlowFile();
		removeKey("ss.auth");
		await slow.answer();
		expect(localStorage.getItem("ss.auth")).toBeNull();
		expect(localStorage.getItem("ss.settings")).toBe('{"state":{"theme":"forest"},"version":2}');
		await vi.advanceTimersByTimeAsync(1_000);
		expect(file.entries["ss.auth"]).toBeNull();
	});

	it("the demo tried on an emptied WebView stays, though the file says it was left", async () => {
		file = { generation: 3, entries: { "ss.demo": null, "ss.auth": '{"refreshToken":"r2"}' } };
		const slow = await startWithSlowFile();
		writeJSON("ss.demo", true);
		await slow.answer();
		expect(localStorage.getItem("ss.demo")).toBe("true");
		expect(localStorage.getItem("ss.auth")).toBe('{"refreshToken":"r2"}');
		await vi.advanceTimersByTimeAsync(1_000);
		expect(file.entries).toEqual({ "ss.demo": "true", "ss.auth": '{"refreshToken":"r2"}' });
	});

	it("a setting changed on an emptied WebView keeps the file's other settings, through a new session too", async () => {
		const { partialize, version } = useSettings.persist.getOptions();
		const defaults = partialize!(useSettings.getInitialState()) as Record<string, unknown>;
		useSettings.setState(useSettings.getInitialState(), true);
		resetAll();
		const kept = { ...defaults, theme: "oled", clientId: "0123456789abcdef0123456789abcdef", lyricsOffsetMs: 300 };
		file = { generation: 6, entries: { "ss.settings": JSON.stringify({ state: kept, version }) } };
		const slow = await startWithSlowFile();
		useSettings.getState().set("theme", "forest");
		await slow.answer();
		expect(slow.late).toHaveBeenCalledWith(["ss.settings"]);
		const expected = { ...kept, theme: "forest" };
		expect(JSON.parse(localStorage.getItem("ss.settings") ?? "{}")).toEqual({ state: expected, version });
		// Taking the restored session as a new one puts the restored values back: this one too.
		putBackRestored();
		await vi.advanceTimersByTimeAsync(1_000);
		expect(JSON.parse(file.entries["ss.settings"] ?? "{}")).toEqual({ state: expected, version });
	});

	it("a WebView that kept its note but none of its keys can't erase the file, whatever the app wrote meanwhile", async () => {
		localStorage.setItem(MARKER_KEY, "4");
		file = {
			generation: 4,
			entries: { "ss.settings": '{"state":{"theme":"oled"},"version":2}', "ss.auth": '{"refreshToken":"r2"}' },
		};
		const slow = await startWithSlowFile();
		writeJSON("ss.demo", true);
		await slow.answer();
		await vi.advanceTimersByTimeAsync(1_000);
		expect(file.entries).toEqual({
			"ss.settings": '{"state":{"theme":"oled"},"version":2}',
			"ss.auth": '{"refreshToken":"r2"}',
			"ss.demo": "true",
		});
		expect(localStorage.getItem("ss.auth")).toBe('{"refreshToken":"r2"}');
	});

	it("a change made on a value the WebView had lost still loses to the file", async () => {
		// Running on a spent refresh token, the app was refused a refresh and signed out.
		localStorage.setItem("ss.auth", '{"refreshToken":"r1"}');
		localStorage.setItem(MARKER_KEY, "4");
		file = { generation: 5, entries: { "ss.auth": '{"refreshToken":"r2"}' } };
		const slow = await startWithSlowFile();
		removeKey("ss.auth");
		await slow.answer();
		expect(localStorage.getItem("ss.auth")).toBe('{"refreshToken":"r2"}');
		await vi.advanceTimersByTimeAsync(1_000);
		expect(file.entries["ss.auth"]).toBe('{"refreshToken":"r2"}');
	});
});
