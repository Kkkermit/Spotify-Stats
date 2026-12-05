import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Env from "./env";
import type * as Platform from "./platform";

// The desktop code path, with the Rust side (src-tauri/src/app_state.rs) replaced by a file in
// memory that behaves like it: every write that changes something counts up the generation.
let file: { generation: number; entries: Record<string, string | null> } = { generation: 0, entries: {} };
let failSaves = false;
let loadAnswer: () => Promise<unknown> = () => Promise.resolve(structuredClone(file));
const saves: Record<string, string | null>[] = [];
vi.mock("./env", async (orig) => ({ ...(await orig<typeof Env>()), IS_DESKTOP: true }));
vi.mock("./platform", async (orig) => ({
	...(await orig<typeof Platform>()),
	invokeDesktop: vi.fn(async (cmd: string, args: { changes?: Record<string, string | null> } = {}) => {
		if (cmd === "state_load") return loadAnswer();
		if (cmd === "state_save") {
			if (failSaves) throw "Couldn't save the settings: disk full";
			saves.push({ ...args.changes });
			const next = { ...file.entries, ...args.changes };
			if (JSON.stringify(next) !== JSON.stringify(file.entries))
				file = { generation: file.generation + 1, entries: next };
			return file.generation;
		}
		throw new Error(`unexpected ${cmd}`);
	}),
}));

const {
	flushKept,
	isKept,
	keptRead,
	MARKER_KEY,
	onLateRestore,
	putBackRestored,
	resetKeptForTests,
	restoreKeptState,
	whenKeptRead,
} = await import("./keptState");
const { appStorage, readJSON, removeKey, writeJSON } = await import("./storage");
const { resetWebStorageForTests } = await import("./webStorage");

const settled = () => vi.advanceTimersByTimeAsync(0);
const marker = () => localStorage.getItem(MARKER_KEY);
/** Start-up with the file as it is, and nothing changed since. */
const start = async () => {
	const restored = await restoreKeptState();
	await settled();
	return restored;
};

beforeEach(() => {
	vi.useFakeTimers();
	localStorage.clear();
	file = { generation: 0, entries: {} };
	failSaves = false;
	loadAnswer = () => Promise.resolve(structuredClone(file));
	saves.length = 0;
	resetKeptForTests();
	resetWebStorageForTests();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("which keys are kept", () => {
	it("keeps the app's own state, not caches, a sign-in in progress or its own marker", () => {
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
		// Nor anything the shell would refuse, which would fail every save after it.
		for (const key of [
			"ss.art",
			"ss.accentVars",
			"ss.auth.pending",
			MARKER_KEY,
			"ss.",
			"theme",
			"other.settings",
			"ss.a b",
			"ss.ü",
			"ss.x:y",
			`ss.${"a".repeat(62)}`,
		]) {
			expect(isKept(key), key).toBe(false);
		}
	});
});

describe("saving", () => {
	it("saves every write and removal of a kept key, coalesced into one call, and notes the generation", async () => {
		await start();
		writeJSON("ss.settings", { state: { theme: "oled" }, version: 2 });
		writeJSON("ss.auth", { refreshToken: "r1" });
		writeJSON("ss.auth", { refreshToken: "r2" });
		removeKey("ss.demo");
		writeJSON("ss.art", { big: "cache" });
		await settled();
		expect(saves).toEqual([
			{ "ss.settings": '{"state":{"theme":"oled"},"version":2}', "ss.auth": '{"refreshToken":"r2"}', "ss.demo": null },
		]);
		expect(marker()).toBe("1");
	});

	it("saves nothing before the file has been read", async () => {
		writeJSON("ss.settings", { state: { theme: "oled" } });
		await vi.advanceTimersByTimeAsync(10_000);
		expect(saves).toEqual([]);
		await start();
		expect(saves).toEqual([{ "ss.settings": '{"state":{"theme":"oled"}}' }]);
	});

	it("saves where the song stopped at most every 30 seconds, and everything when the window hides", async () => {
		await start();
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
		await start();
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

	it("tries a failed save again, keeping any newer change, and moves the marker only when one lands", async () => {
		await start();
		failSaves = true;
		writeJSON("ss.auth", { refreshToken: "r1" });
		await settled();
		expect(file.entries).toEqual({});
		expect(marker()).toBe("0");
		writeJSON("ss.auth", { refreshToken: "r2" });
		failSaves = false;
		await vi.advanceTimersByTimeAsync(5_000);
		expect(file.entries).toEqual({ "ss.auth": '{"refreshToken":"r2"}' });
		expect(marker()).toBe("1");
	});

	it("keeps nothing too large for the shell, rather than failing every save", async () => {
		await start();
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		appStorage.setItem("ss.playlist-shelf", "€".repeat(400_000));
		writeJSON("ss.auth", { refreshToken: "r2" });
		await settled();
		expect(saves).toEqual([{ "ss.auth": '{"refreshToken":"r2"}' }]);
		expect(warn).toHaveBeenCalledOnce();
	});

	it("goes by elapsed time, not the wall clock, which can be set back hours", async () => {
		await start();
		writeJSON("ss.auth", { refreshToken: "r1" });
		await settled();
		vi.setSystemTime(Date.now() - 2 * 3_600_000);
		writeJSON("ss.auth", { refreshToken: "r2" });
		await settled();
		expect(file.entries["ss.auth"]).toBe('{"refreshToken":"r2"}');
		// The same after a failed save: the retry comes 5 s later, not hours.
		failSaves = true;
		writeJSON("ss.auth", { refreshToken: "r3" });
		await settled();
		failSaves = false;
		vi.setSystemTime(Date.now() - 3_600_000);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(file.entries["ss.auth"]).toBe('{"refreshToken":"r3"}');
	});

	it("gives up on a save the shell never answers, and tries again", async () => {
		await start();
		let hang = true;
		const { invokeDesktop } = await import("./platform");
		const real = vi.mocked(invokeDesktop).getMockImplementation()!;
		vi.mocked(invokeDesktop).mockImplementation((cmd, args) =>
			cmd === "state_save" && hang ? new Promise(() => undefined) : real(cmd, args),
		);
		writeJSON("ss.auth", { refreshToken: "r2" });
		await vi.advanceTimersByTimeAsync(15_000);
		hang = false;
		await vi.advanceTimersByTimeAsync(5_000);
		expect(file.entries["ss.auth"]).toBe('{"refreshToken":"r2"}');
		vi.mocked(invokeDesktop).mockImplementation(real);
	});

	it("flushes on demand", async () => {
		await start();
		writeJSON("ss.settings", { state: {} });
		await flushKept();
		expect(file.entries["ss.settings"]).toBe('{"state":{}}');
	});
});

describe("restoring on start-up", () => {
	it("puts back everything a WebView that lost its storage had: settings, Client ID and sign-in", async () => {
		file = {
			generation: 7,
			entries: {
				"ss.settings": '{"state":{"theme":"oled","clientId":"abc"},"version":2}',
				"ss.auth": '{"accessToken":"a","refreshToken":"r2","expiresAt":1}',
				"ss.playlist-shelf": '{"state":{"accounts":{}},"version":1}',
				"ss.demo": null,
			},
		};
		const restored = await start();
		expect(restored.sort()).toEqual(["ss.auth", "ss.playlist-shelf", "ss.settings"]);
		expect(readJSON("ss.settings", null)).toEqual({ state: { theme: "oled", clientId: "abc" }, version: 2 });
		expect(readJSON<{ refreshToken: string } | null>("ss.auth", null)?.refreshToken).toBe("r2");
		expect(saves).toEqual([]);
		expect(marker()).toBe("7");
	});

	it("prefers the file where the WebView missed its latest writes (a rotated refresh token)", async () => {
		localStorage.setItem("ss.auth", '{"refreshToken":"r1-already-spent"}');
		localStorage.setItem("ss.settings", '{"state":{"theme":"light"}}');
		localStorage.setItem(MARKER_KEY, "4");
		file = {
			generation: 5,
			entries: { "ss.auth": '{"refreshToken":"r2"}', "ss.settings": '{"state":{"theme":"light"}}' },
		};
		expect(await start()).toEqual(["ss.auth"]);
		expect(localStorage.getItem("ss.auth")).toBe('{"refreshToken":"r2"}');
	});

	it("keeps a sign-out the WebView lost", async () => {
		localStorage.setItem("ss.auth", '{"refreshToken":"r1"}');
		localStorage.setItem(MARKER_KEY, "1");
		file = { generation: 2, entries: { "ss.auth": null } };
		expect(await start()).toEqual(["ss.auth"]);
		expect(localStorage.getItem("ss.auth")).toBeNull();
	});

	it("saves what the WebView holds on the first start of a version that keeps it", async () => {
		localStorage.setItem("ss.settings", '{"state":{"theme":"forest"}}');
		localStorage.setItem("ss.auth", '{"refreshToken":"r1"}');
		localStorage.setItem("ss.art", "cache");
		localStorage.setItem("ss.auth.pending", "{}");
		localStorage.setItem("unrelated", "x");
		expect(await start()).toEqual([]);
		expect(file).toEqual({
			generation: 1,
			entries: { "ss.settings": '{"state":{"theme":"forest"}}', "ss.auth": '{"refreshToken":"r1"}' },
		});
		expect(marker()).toBe("1");
	});

	it("takes what an older version changed without the file, after switching back and forth", async () => {
		// This version saved everything (generation 3), then an older Statsify ran: it refreshed the
		// sign-in (Spotify refuses the old token now), changed the theme and left the demo.
		file = {
			generation: 3,
			entries: { "ss.auth": '{"refreshToken":"r1"}', "ss.settings": '{"state":{"theme":"oled"}}', "ss.demo": "true" },
		};
		localStorage.setItem(MARKER_KEY, "3");
		localStorage.setItem("ss.auth", '{"refreshToken":"r9"}');
		localStorage.setItem("ss.settings", '{"state":{"theme":"light"}}');
		expect(await start()).toEqual([]);
		expect(localStorage.getItem("ss.auth")).toBe('{"refreshToken":"r9"}');
		expect(file.entries).toEqual({
			"ss.auth": '{"refreshToken":"r9"}',
			"ss.settings": '{"state":{"theme":"light"}}',
			"ss.demo": null,
		});
		expect(marker()).toBe("4");
	});

	it("never lets a WebView that holds none of its keys erase the file, whatever its note says", async () => {
		file = {
			generation: 4,
			entries: { "ss.settings": '{"state":{"theme":"oled"}}', "ss.auth": '{"refreshToken":"r2"}' },
		};
		localStorage.setItem(MARKER_KEY, "4");
		expect((await start()).sort()).toEqual(["ss.auth", "ss.settings"]);
		expect(saves).toEqual([]);
		expect(file.entries["ss.auth"]).toBe('{"refreshToken":"r2"}');
	});

	it("doesn't note the file as level when putting a value back failed, so it can't be erased next time", async () => {
		file = { generation: 3, entries: { "ss.settings": '{"state":{"clientId":"abc"}}', "ss.demo": "true" } };
		const setItem = Storage.prototype.setItem;
		const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
			this: Storage,
			key: string,
			value: string,
		) {
			if (key === "ss.settings") throw new DOMException("full", "QuotaExceededError");
			setItem.call(this, key, value);
		});
		// Refused by localStorage, it is still what the app reads this session (webStorage.ts).
		expect((await start()).sort()).toEqual(["ss.demo", "ss.settings"]);
		spy.mockRestore();
		expect(marker()).toBeNull();
		resetWebStorageForTests();
		// The next start finds the file still ahead, and puts the setting back then.
		resetKeptForTests();
		expect(await start()).toEqual(["ss.settings"]);
		expect(file.entries["ss.settings"]).toBe('{"state":{"clientId":"abc"}}');
	});

	it("trusts the WebView over a file older than it (a backup put back, or the file deleted)", async () => {
		localStorage.setItem(MARKER_KEY, "9");
		localStorage.setItem("ss.settings", '{"state":{"theme":"forest"}}');
		file = { generation: 2, entries: { "ss.settings": '{"state":{"theme":"oled"}}' } };
		expect(await start()).toEqual([]);
		expect(localStorage.getItem("ss.settings")).toBe('{"state":{"theme":"forest"}}');
		expect(file.entries["ss.settings"]).toBe('{"state":{"theme":"forest"}}');
	});

	it("ignores keys and values it shouldn't trust, and retries an answer that isn't one", async () => {
		file = {
			generation: 2,
			entries: { "ss.art": "cache", "evil.key": "x", "ss.settings": 5 as unknown as string, "ss.demo": "true" },
		};
		expect(await start()).toEqual(["ss.demo"]);
		expect(localStorage.getItem("ss.art")).toBeNull();
		expect(localStorage.getItem("evil.key")).toBeNull();
		expect(localStorage.getItem("ss.settings")).toBeNull();

		for (const answer of [
			null,
			"text",
			[1, 2],
			42,
			{ generation: -1, entries: {} },
			{ generation: 1, entries: [] },
			{ entries: {} },
		]) {
			resetKeptForTests();
			let answered = false;
			loadAnswer = () => {
				if (answered) return Promise.resolve({ generation: 0, entries: {} });
				answered = true;
				return Promise.resolve(answer);
			};
			const restored = restoreKeptState(1_000);
			await vi.advanceTimersByTimeAsync(5_000);
			expect(await restored).toEqual([]);
			expect(answered).toBe(true);
		}
	});
});

describe("a file that is slow or can't be read", () => {
	it("starts the app after the timeout, saves nothing meanwhile, then puts back what it held", async () => {
		file = {
			generation: 3,
			entries: { "ss.settings": '{"state":{"theme":"oled","clientId":"abc"}}', "ss.auth": '{"refreshToken":"r2"}' },
		};
		let answer: (value: unknown) => void = () => undefined;
		loadAnswer = () => new Promise((resolve) => (answer = resolve));
		const late = vi.fn();
		onLateRestore(late);
		const restored = restoreKeptState(3_000);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(await restored).toEqual([]);
		// The emptied WebView's defaults get written by the app meanwhile: not saved over the file.
		writeJSON("ss.lyrics-offsets", { state: { offsets: {} }, version: 1 });
		await vi.advanceTimersByTimeAsync(10_000);
		expect(saves).toEqual([]);

		answer(structuredClone(file));
		await settled();
		expect(late).toHaveBeenCalledWith(expect.arrayContaining(["ss.settings", "ss.auth"]));
		expect(localStorage.getItem("ss.auth")).toBe('{"refreshToken":"r2"}');
		// What changed meanwhile is the newest of all: saved, not replaced.
		expect(saves).toEqual([{ "ss.lyrics-offsets": '{"state":{"offsets":{}},"version":1}' }]);
		expect(file.entries["ss.settings"]).toBe('{"state":{"theme":"oled","clientId":"abc"}}');
	});

	it("when the file turns out to be ahead, it wins over what the app did meanwhile on stale storage", async () => {
		// The WebView missed the latest sign-in; the app, running on it, was refused a refresh for
		// the spent token and signed out, and settings got saved over the emptied screen.
		localStorage.setItem("ss.auth", '{"refreshToken":"r1"}');
		localStorage.setItem(MARKER_KEY, "4");
		file = {
			generation: 5,
			entries: { "ss.auth": '{"refreshToken":"r2"}', "ss.settings": '{"state":{"theme":"oled","clientId":"abc"}}' },
		};
		let answer: (value: unknown) => void = () => undefined;
		loadAnswer = () => new Promise((resolve) => (answer = resolve));
		const late = vi.fn();
		onLateRestore(late);
		const restored = restoreKeptState(3_000);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(await restored).toEqual([]);
		removeKey("ss.auth");
		writeJSON("ss.settings", { state: { clientId: "abc" } });
		writeJSON("ss.playlist-sort", { state: {} });
		answer(structuredClone(file));
		await settled();
		expect(late).toHaveBeenCalledWith(expect.arrayContaining(["ss.auth", "ss.settings"]));
		expect(localStorage.getItem("ss.auth")).toBe('{"refreshToken":"r2"}');
		expect(file.entries["ss.auth"]).toBe('{"refreshToken":"r2"}');
		expect(file.entries["ss.settings"]).toBe('{"state":{"theme":"oled","clientId":"abc"}}');
		// A key the file didn't have is the app's to keep.
		expect(file.entries["ss.playlist-sort"]).toBe('{"state":{}}');
	});

	it("puts restored values back after a store cleared itself for the new session", async () => {
		file = { generation: 2, entries: { "ss.resume": '{"state":{"songs":{"a":1}},"version":0}' } };
		await start();
		appStorage.setItem("ss.resume", '{"state":{"songs":{}},"version":0}');
		putBackRestored();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(localStorage.getItem("ss.resume")).toBe('{"state":{"songs":{"a":1}},"version":0}');
		expect(file.entries["ss.resume"]).toBe('{"state":{"songs":{"a":1}},"version":0}');
	});

	it("tells waiting work when the file has been read, or after the wait it allows", async () => {
		let answer: (value: unknown) => void = () => undefined;
		loadAnswer = () => new Promise((resolve) => (answer = resolve));
		void restoreKeptState(1_000);
		expect(keptRead()).toBe(false);
		const waited = vi.fn();
		void whenKeptRead(20_000).then(waited);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(waited).not.toHaveBeenCalled();
		answer({ generation: 0, entries: {} });
		await settled();
		expect(waited).toHaveBeenCalled();
		expect(keptRead()).toBe(true);
		resetKeptForTests();
		loadAnswer = () => new Promise(() => undefined);
		void restoreKeptState(1_000);
		const gaveUp = vi.fn();
		void whenKeptRead(20_000).then(gaveUp);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(gaveUp).toHaveBeenCalled();
	});

	it("keeps trying a file it can't read, never writing over it", async () => {
		file = { generation: 2, entries: { "ss.settings": '{"state":{"theme":"oled"}}' } };
		let attempts = 0;
		loadAnswer = () => {
			attempts += 1;
			return attempts < 4
				? Promise.reject(new Error("Couldn't read the saved settings: locked"))
				: Promise.resolve(structuredClone(file));
		};
		const restored = restoreKeptState(3_000);
		writeJSON("ss.demo", true);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(await restored).toEqual([]);
		expect(saves).toEqual([]);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(attempts).toBe(4);
		expect(localStorage.getItem("ss.settings")).toBe('{"state":{"theme":"oled"}}');
		expect(file.entries).toEqual({ "ss.settings": '{"state":{"theme":"oled"}}', "ss.demo": "true" });
	});
});

describe("the sign-in", () => {
	it("waits for the file before spending a refresh token the file may have replaced", async () => {
		const { getAccessToken, takeStoredSession, useAuth } = await import("../spotify/auth");
		const { useSettings } = await import("../settings/store");
		useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" });
		const spent = { accessToken: "a1", refreshToken: "r1", expiresAt: Date.now() - 1000, scope: "", login: "L1" };
		localStorage.setItem("ss.auth", JSON.stringify(spent));
		localStorage.setItem(MARKER_KEY, "1");
		useAuth.setState({ status: "signed-in", tokens: spent });
		file = { generation: 2, entries: { "ss.auth": JSON.stringify({ ...spent, refreshToken: "r2" }) } };
		let answer: (value: unknown) => void = () => undefined;
		loadAnswer = () => new Promise((resolve) => (answer = resolve));
		onLateRestore(() => takeStoredSession());
		const sent: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (_url: string, init: RequestInit) => {
				sent.push(new URLSearchParams(init.body as string).get("refresh_token") ?? "");
				return new Response(JSON.stringify({ access_token: "a3", refresh_token: "r3", expires_in: 3600 }), {
					status: 200,
				});
			}),
		);
		const restored = restoreKeptState(3_000);
		await vi.advanceTimersByTimeAsync(3_000);
		await restored;
		const token = getAccessToken();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(sent).toEqual([]);
		answer(structuredClone(file));
		expect(await token).toBe("a3");
		expect(sent).toEqual(["r2"]);
		vi.unstubAllGlobals();
		useAuth.setState({ status: "signed-out", tokens: null });
	});
});

describe("the sign-in, signed out in the copy", () => {
	it("doesn't spend the refresh token of a sign-in the copy says is over", async () => {
		const { getAccessToken, useAuth } = await import("../spotify/auth");
		const { useSettings } = await import("../settings/store");
		useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" });
		const lost = { accessToken: "a1", refreshToken: "r1", expiresAt: Date.now() - 1000, scope: "", login: "L1" };
		localStorage.setItem("ss.auth", JSON.stringify(lost));
		localStorage.setItem(MARKER_KEY, "1");
		useAuth.setState({ status: "signed-in", tokens: lost });
		file = { generation: 2, entries: { "ss.auth": null } };
		let answer: (value: unknown) => void = () => undefined;
		loadAnswer = () => new Promise((resolve) => (answer = resolve));
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const restored = restoreKeptState(3_000);
		await vi.advanceTimersByTimeAsync(3_000);
		await restored;
		const token = getAccessToken().catch((e: unknown) => e);
		answer(structuredClone(file));
		expect(await token).toMatchObject({ code: "cancelled" });
		expect(fetchMock).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
		useAuth.setState({ status: "signed-out", tokens: null });
	});
});

describe("persisted stores", () => {
	it("save through the kept storage", async () => {
		await start();
		const { useSettings } = await import("../settings/store");
		useSettings.getState().set("theme", "forest");
		await settled();
		expect(JSON.parse(file.entries["ss.settings"] ?? "null")).toMatchObject({ state: { theme: "forest" } });
	});
});
