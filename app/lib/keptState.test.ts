import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Env from "./env";
import type * as Platform from "./platform";

// The desktop code path, with the Rust side (src-tauri/src/app_state.rs) replaced by a file in memory.
let file: Record<string, string | null> = {};
let failSaves = false;
let loadAnswer: () => Promise<unknown> = () => Promise.resolve({ ...file });
const saves: Record<string, string | null>[] = [];
vi.mock("./env", async (orig) => ({ ...(await orig<typeof Env>()), IS_DESKTOP: true }));
vi.mock("./platform", async (orig) => ({
	...(await orig<typeof Platform>()),
	invokeDesktop: vi.fn(async (cmd: string, args: { changes?: Record<string, string | null> } = {}) => {
		if (cmd === "state_load") return loadAnswer();
		if (cmd === "state_save") {
			if (failSaves) throw "Couldn't save the settings: disk full";
			saves.push({ ...args.changes });
			Object.assign(file, args.changes);
			return null;
		}
		throw new Error(`unexpected ${cmd}`);
	}),
}));

const { flushKept, isKept, resetKeptForTests, restoreKeptState } = await import("./keptState");
const { appStorage, readJSON, removeKey, writeJSON } = await import("./storage");

const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
	localStorage.clear();
	file = {};
	failSaves = false;
	loadAnswer = () => Promise.resolve({ ...file });
	saves.length = 0;
	resetKeptForTests();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("which keys are kept", () => {
	it("keeps the app's own state, not caches or a sign-in in progress", () => {
		for (const key of [
			"ss.settings",
			"ss.auth",
			"ss.demo",
			"ss.playlist-shelf",
			"ss.lyrics-offsets",
			"ss.resume",
			"ss.playlist-sort",
			"ss.streams-rankings",
			"ss.fullscreenView",
			"ss.sidebar-open-folders",
		]) {
			expect(isKept(key), key).toBe(true);
		}
		for (const key of ["ss.art", "ss.accentVars", "ss.auth.pending", "ss.", "theme", "other.settings"]) {
			expect(isKept(key), key).toBe(false);
		}
	});
});

describe("saving", () => {
	it("saves every write and removal of a kept key, coalesced into one call", async () => {
		writeJSON("ss.settings", { state: { theme: "oled" }, version: 2 });
		writeJSON("ss.auth", { refreshToken: "r1" });
		writeJSON("ss.auth", { refreshToken: "r2" });
		removeKey("ss.demo");
		writeJSON("ss.art", { big: "cache" });
		await settled();
		expect(saves).toEqual([
			{ "ss.settings": '{"state":{"theme":"oled"},"version":2}', "ss.auth": '{"refreshToken":"r2"}', "ss.demo": null },
		]);
	});

	it("saves where the song stopped at most every 30 seconds, and everything when the window hides", async () => {
		appStorage.setItem("ss.resume", "1");
		await settled();
		appStorage.setItem("ss.resume", "2");
		appStorage.setItem("ss.resume", "3");
		await vi.advanceTimersByTimeAsync(10_000);
		expect(saves).toEqual([{ "ss.resume": "1" }]);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(saves).toEqual([{ "ss.resume": "1" }, { "ss.resume": "3" }]);

		appStorage.setItem("ss.resume", "4");
		await settled();
		expect(saves).toHaveLength(2);
		Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
		document.dispatchEvent(new Event("visibilitychange"));
		await settled();
		Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
		expect(saves.at(-1)).toEqual({ "ss.resume": "4" });
	});

	it("doesn't hold a sign-in back behind a song position waiting its turn", async () => {
		appStorage.setItem("ss.resume", "1");
		await settled();
		appStorage.setItem("ss.resume", "2");
		await settled();
		writeJSON("ss.auth", { refreshToken: "r2" });
		await settled();
		expect(saves).toEqual([{ "ss.resume": "1" }, { "ss.auth": '{"refreshToken":"r2"}' }]);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(saves.at(-1)).toEqual({ "ss.resume": "2" });
	});

	it("tries a failed save again, keeping any newer change", async () => {
		failSaves = true;
		writeJSON("ss.auth", { refreshToken: "r1" });
		await settled();
		expect(file).toEqual({});
		writeJSON("ss.auth", { refreshToken: "r2" });
		failSaves = false;
		await vi.advanceTimersByTimeAsync(5_000);
		expect(file).toEqual({ "ss.auth": '{"refreshToken":"r2"}' });
	});

	it("flushes on demand", async () => {
		writeJSON("ss.settings", { state: {} });
		await flushKept();
		expect(file["ss.settings"]).toBe('{"state":{}}');
	});
});

describe("restoring on start-up", () => {
	it("puts back everything the WebView lost: settings, Client ID and sign-in", async () => {
		file = {
			"ss.settings": '{"state":{"theme":"oled","clientId":"abc"},"version":2}',
			"ss.auth": '{"accessToken":"a","refreshToken":"r2","expiresAt":1}',
			"ss.playlist-shelf": '{"state":{"accounts":{}},"version":1}',
		};
		const restored = await restoreKeptState();
		expect(restored.sort()).toEqual(["ss.auth", "ss.playlist-shelf", "ss.settings"]);
		expect(readJSON("ss.settings", null)).toEqual({ state: { theme: "oled", clientId: "abc" }, version: 2 });
		expect(readJSON<{ refreshToken: string } | null>("ss.auth", null)?.refreshToken).toBe("r2");
		await settled();
		expect(saves).toEqual([]);
	});

	it("prefers the file where the WebView missed its latest writes (a rotated refresh token)", async () => {
		localStorage.setItem("ss.auth", '{"refreshToken":"r1-already-spent"}');
		localStorage.setItem("ss.settings", '{"state":{"theme":"light"}}');
		file = { "ss.auth": '{"refreshToken":"r2"}', "ss.settings": '{"state":{"theme":"light"}}' };
		expect(await restoreKeptState()).toEqual(["ss.auth"]);
		expect(localStorage.getItem("ss.auth")).toBe('{"refreshToken":"r2"}');
	});

	it("keeps a sign-out the WebView lost", async () => {
		localStorage.setItem("ss.auth", '{"refreshToken":"r1"}');
		file = { "ss.auth": null };
		expect(await restoreKeptState()).toEqual(["ss.auth"]);
		expect(localStorage.getItem("ss.auth")).toBeNull();
	});

	it("saves what the WebView holds that the file doesn't have yet (the first start of this version)", async () => {
		localStorage.setItem("ss.settings", '{"state":{"theme":"forest"}}');
		localStorage.setItem("ss.auth", '{"refreshToken":"r1"}');
		localStorage.setItem("ss.art", "cache");
		localStorage.setItem("ss.auth.pending", "{}");
		localStorage.setItem("unrelated", "x");
		expect(await restoreKeptState()).toEqual([]);
		await settled();
		expect(file).toEqual({ "ss.settings": '{"state":{"theme":"forest"}}', "ss.auth": '{"refreshToken":"r1"}' });
	});

	it("ignores what it shouldn't trust: other keys, values that aren't text, a broken answer", async () => {
		file = { "ss.art": "cache", "evil.key": "x", "ss.settings": 5 as unknown as string, "ss.demo": "true" };
		expect(await restoreKeptState()).toEqual(["ss.demo"]);
		expect(localStorage.getItem("ss.art")).toBeNull();
		expect(localStorage.getItem("evil.key")).toBeNull();
		expect(localStorage.getItem("ss.settings")).toBeNull();

		for (const answer of [null, "text", [1, 2], 42]) {
			loadAnswer = () => Promise.resolve(answer);
			expect(await restoreKeptState()).toEqual([]);
		}
	});

	it("starts without the file when it can't be read or doesn't answer, and still saves changes", async () => {
		localStorage.setItem("ss.settings", '{"state":{"theme":"oled"}}');
		loadAnswer = () => Promise.reject(new Error("Couldn't read the saved settings: locked"));
		expect(await restoreKeptState()).toEqual([]);
		loadAnswer = () => new Promise(() => undefined);
		const pendingRestore = restoreKeptState(3_000);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(await pendingRestore).toEqual([]);
		// Storage is left as it was, and nothing was copied over a file that couldn't be read.
		expect(localStorage.getItem("ss.settings")).toBe('{"state":{"theme":"oled"}}');
		expect(saves).toEqual([]);
		writeJSON("ss.demo", true);
		await settled();
		expect(saves).toEqual([{ "ss.demo": "true" }]);
	});
});

describe("persisted stores", () => {
	it("save through the kept storage", async () => {
		const { useSettings } = await import("../settings/store");
		useSettings.getState().set("theme", "forest");
		await settled();
		expect(JSON.parse(file["ss.settings"] ?? "null")).toMatchObject({ state: { theme: "forest" } });
	});
});
