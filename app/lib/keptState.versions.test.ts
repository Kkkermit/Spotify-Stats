/**
 * The desktop app's saved copy of localStorage (`keptState.ts`) across versions and against bad
 * storage: the first start on what each release kept, switching to an older release and back,
 * keys a future version adds, storage that refuses writes or is turned off, and hostile values in
 * the WebView or in the copy. Each start loads the app's modules afresh, then restores, as
 * `main.tsx` does; the copy (the Rust side) lives in this file and outlasts every restart.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Env from "./env";
import type * as KeptState from "./keptState";
import type * as WebStorage from "./webStorage";
import type * as Platform from "./platform";
import type { SHELF } from "./releases.testdata";
import {
	CLIENT_ID,
	KEPT_KEYS,
	RELEASES,
	releaseStorage,
	releaseTokens,
	SETTINGS,
	type Release,
} from "./releases.testdata";

const NOW = Date.UTC(2026, 11, 5, 12);
const MiB = 1024 * 1024;

// The shell's `app_state.rs`, with its limits: a batch it refuses is refused whole.
let file: { generation: number; entries: Record<string, string | null> } = { generation: 0, entries: {} };
const saves: Record<string, string | null>[] = [];
const refusals: string[] = [];
const bytes = (s: string) => new TextEncoder().encode(s).length;
const validKey = (k: string) => k.length > 3 && k.length <= 64 && /^ss\.[A-Za-z0-9._-]+$/.test(k);
vi.mock("./env", async (orig) => ({ ...(await orig<typeof Env>()), IS_DESKTOP: true }));
vi.mock("./platform", async (orig) => ({
	...(await orig<typeof Platform>()),
	invokeDesktop: vi.fn(async (cmd: string, args: { changes?: Record<string, string | null> } = {}) => {
		if (cmd === "state_load") return structuredClone(file);
		if (cmd === "state_save") {
			const changes = args.changes ?? {};
			const refuse = (why: string) => {
				refusals.push(why);
				throw why;
			};
			if (Object.keys(changes).some((k) => !validKey(k))) refuse("Can't save: not a Statsify setting.");
			if (Object.values(changes).some((v) => v !== null && bytes(v) > MiB)) refuse("A setting is too large to save.");
			const next = { ...file.entries, ...changes };
			const total = Object.entries(next).reduce((n, [k, v]) => n + k.length + (v === null ? 0 : bytes(v)), 0);
			if (Object.keys(next).length > 64 || total > 4 * MiB) refuse("Too much to save: the settings file is full.");
			saves.push({ ...changes });
			if (JSON.stringify(next) !== JSON.stringify(file.entries))
				file = { generation: file.generation + 1, entries: next };
			return file.generation;
		}
		throw new Error(`unexpected ${cmd}`);
	}),
}));

type App = Awaited<ReturnType<typeof startApp>>;
/** The app started last, which a restart (or the end of a test) stops. */
let running: { kept: typeof KeptState; webStorage: typeof WebStorage } | null = null;

/**
 * Start the app: its modules load (every persisted store reads localStorage as it does), then the
 * copy is read and storage put in step with it, and the stores read again if anything came back.
 */
async function startApp() {
	running?.kept.resetKeptForTests();
	vi.resetModules();
	const kept = await import("./keptState");
	const storage = await import("./storage");
	const webStorage = await import("./webStorage");
	const [auth, settings, shelf, resume] = await Promise.all([
		import("../spotify/auth"),
		import("../settings/store"),
		import("../library/shelf"),
		import("../player/resume"),
		import("../lyrics/offsets"),
		import("../settings/playlistPrefs"),
		import("../components/history/Rankings"),
	]);
	// As main.tsx's start() does before the first render: keep this in step with it.
	const restored = await kept.restoreKeptState();
	if (restored.length > 0) {
		if (auth.storedSessionContinues()) {
			await storage.rehydrateStores();
			auth.takeStoredSession();
		} else {
			auth.followStoredSession(false);
			kept.putBackRestored();
			await storage.rehydrateStores();
		}
	}
	await vi.advanceTimersByTimeAsync(0);
	const app = { kept, storage, webStorage, auth, settings, shelf, resume, restored };
	running = app;
	return app;
}

const local = () => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));
const marker = () => localStorage.getItem("ss.kept");
const json = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null") as Record<string, unknown> | null;
const keptOf = (values: Record<string, string>) =>
	Object.fromEntries(Object.entries(values).filter(([k]) => KEPT_KEYS.includes(k)));
const folders = (app: App, account = "user:me") =>
	app.shelf.useShelfStore.getState().byAccount[account]?.folders.map((f) => f.name);
/** What an older release does to localStorage while it runs (it knows nothing of the copy). */
const olderRelease = (run: () => void) => run();

function seed(values: Record<string, string>) {
	for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	localStorage.clear();
	file = { generation: 0, entries: {} };
	saves.length = 0;
	refusals.length = 0;
	running = null;
});

afterEach(() => {
	running?.kept.resetKeptForTests();
	running?.webStorage.resetWebStorageForTests();
	vi.useRealTimers();
});

describe("the first start of this version on what a release kept", () => {
	for (const release of RELEASES) {
		it(`${release}: copies every kept key as it is, and changes nothing in the WebView`, async () => {
			const before = releaseStorage(release, NOW);
			seed(before);
			const app = await startApp();
			expect(app.restored).toEqual([]);
			expect(file.entries).toEqual(keptOf(before));
			expect(local()).toEqual({ ...before, "ss.kept": String(file.generation) });
			expect(app.auth.useAuth.getState().tokens?.refreshToken).toBe(`refresh-${release}`);
			expect(app.settings.useSettings.getState()).toMatchObject(SETTINGS);
			expect(folders(app)).toEqual(["Road trip"]);
		});
	}
});

describe("a WebView that lost all its storage", () => {
	it("gets back the sign-in and where songs stopped, for the same session", async () => {
		const before = releaseStorage("v1.2.2", NOW);
		file = { generation: 4, entries: keptOf(before) };
		const app = await startApp();
		expect(app.auth.useAuth.getState().status).toBe("signed-in");
		expect(Object.keys(app.resume.useResume.getState().songs)).toEqual(["spotify:track:4uLU6hMCjMI75M1A2tKUQC"]);
		expect(app.resume.useResume.getState().last?.positionMs).toBe(65_000);
		expect(file.entries["ss.resume"]).toBe(before["ss.resume"]);
	});

	it("a sign-in as someone else that the WebView lost: the other account's songs aren't resumed", async () => {
		seed(releaseStorage("v1.2.2", NOW));
		localStorage.setItem("ss.kept", "1");
		file = {
			generation: 2,
			entries: { "ss.auth": JSON.stringify({ ...releaseTokens("v1.2.2", NOW), login: "another-sign-in" }) },
		};
		const app = await startApp();
		expect(app.auth.useAuth.getState().tokens?.login).toBe("another-sign-in");
		expect(app.resume.useResume.getState()).toMatchObject({ songs: {}, last: null });
	});
});

describe("switching to an older release and back", () => {
	/** This version ran on what `release` kept, and saved everything. */
	async function upgradedFrom(release: Release) {
		seed(releaseStorage(release, NOW));
		const app = await startApp();
		// Spotify said who is signed in: this version notes it with the sign-in.
		app.auth.rememberAccount("me", app.auth.currentSession());
		await vi.advanceTimersByTimeAsync(0);
		expect(file.entries["ss.auth"]).toContain('"account":"me"');
		expect(marker()).toBe(String(file.generation));
	}

	for (const release of ["v1.0.0", "v1.2.2"] as const) {
		it(`${release} refreshed the sign-in, changed the theme and made a folder: all kept`, async () => {
			await upgradedFrom(release);
			olderRelease(() => {
				// Each release refreshes with the fields it knows: v1.0.0 drops login, clientId and the account.
				const tokens = { ...releaseTokens(release, NOW), refreshToken: "refreshed-by-the-older-release" };
				localStorage.setItem("ss.auth", JSON.stringify(tokens));
				const settings = json("ss.settings") as { state: Record<string, unknown> };
				localStorage.setItem(
					"ss.settings",
					JSON.stringify({ state: { ...settings.state, theme: "light" }, version: 2 }),
				);
				const shelf = json("ss.playlist-shelf") as { state: { byAccount: typeof SHELF } };
				shelf.state.byAccount["user:me"].folders.push({ id: "f2", name: "Made in the older release", playlists: [] });
				localStorage.setItem("ss.playlist-shelf", JSON.stringify(shelf));
			});

			const app = await startApp();
			expect(app.restored).toEqual([]);
			expect(app.auth.useAuth.getState()).toMatchObject({
				status: "signed-in",
				tokens: { refreshToken: "refreshed-by-the-older-release" },
			});
			expect(app.settings.useSettings.getState().theme).toBe("light");
			expect(folders(app)).toEqual(["Road trip", "Made in the older release"]);
			for (const key of ["ss.auth", "ss.settings", "ss.playlist-shelf"])
				expect(file.entries[key]).toBe(localStorage.getItem(key));
			expect(marker()).toBe(String(file.generation));
		});
	}

	it("the older release signed out: still signed out, with the settings", async () => {
		await upgradedFrom("v1.2.2");
		olderRelease(() => localStorage.removeItem("ss.auth"));
		const app = await startApp();
		expect(app.auth.useAuth.getState()).toMatchObject({ status: "signed-out", error: null });
		expect(file.entries["ss.auth"]).toBeNull();
		expect(app.settings.useSettings.getState().clientId).toBe(CLIENT_ID);
	});

	it("the older release signed in as someone else: that sign-in, with no account noted from before", async () => {
		await upgradedFrom("v1.1.0");
		olderRelease(() => {
			localStorage.setItem(
				"ss.auth",
				JSON.stringify({
					accessToken: "a-other",
					refreshToken: "r-other",
					expiresAt: NOW + 3_600_000,
					scope: "",
					login: "x",
					clientId: CLIENT_ID,
				}),
			);
		});
		const app = await startApp();
		expect(app.auth.useAuth.getState().tokens).toMatchObject({ refreshToken: "r-other" });
		expect(app.auth.useAuth.getState().tokens?.account).toBeUndefined();
		expect(JSON.parse(file.entries["ss.auth"] ?? "{}").account).toBeUndefined();
	});

	it("the older release entered the demo: the demo, and the sign-in kept for later", async () => {
		await upgradedFrom("v1.2.2");
		olderRelease(() => localStorage.setItem("ss.demo", "true"));
		const app = await startApp();
		expect(app.auth.useAuth.getState().status).toBe("demo");
		expect(file.entries["ss.demo"]).toBe("true");
		expect(file.entries["ss.auth"]).toContain("refresh-v1.2.2");
	});
});

describe("versions that number a store differently", () => {
	it("a newer copy beats an older WebView's value of a store saved under another version", async () => {
		// A newer Statsify (shelf version 2) saved a folder, then the installer put this version back
		// and the WebView lost that write: it holds the shelf from before, the copy holds the folder.
		const shelf = (names: string[]) =>
			JSON.stringify({
				state: {
					byAccount: {
						demo: { pins: [], folders: names.map((name, i) => ({ id: `f${i}`, name, playlists: [] })), labels: {} },
					},
				},
				version: 2,
			});
		seed({ "ss.demo": "true", "ss.playlist-shelf": shelf(["Old"]), "ss.kept": "4" });
		file = { generation: 5, entries: { "ss.demo": "true", "ss.playlist-shelf": shelf(["Old", "Newest"]) } };
		const app = await startApp();
		expect(folders(app, "demo")).toEqual(["Old", "Newest"]);
		expect(json("ss.playlist-shelf")).toMatchObject({ version: 1 });
		expect(JSON.parse(file.entries["ss.playlist-shelf"] ?? "{}")).toMatchObject({ version: 1 });
		expect(file.entries["ss.playlist-shelf"]).toContain("Newest");
	});
});

describe("keys this version doesn't know (a newer version's)", () => {
	const FUTURE = "ss.future-feature";

	it("are put back into an emptied WebView, kept when level, and saved on a first start", async () => {
		file = { generation: 3, entries: { [FUTURE]: '{"on":true}', "ss.demo": "true" } };
		const app = await startApp();
		expect(app.restored.sort()).toEqual(["ss.demo", FUTURE]);
		expect(localStorage.getItem(FUTURE)).toBe('{"on":true}');

		app.storage.writeJSON("ss.fullscreenView", "lyrics");
		await startApp();
		expect(file.entries[FUTURE]).toBe('{"on":true}');
		expect(localStorage.getItem(FUTURE)).toBe('{"on":true}');

		localStorage.clear();
		file = { generation: 0, entries: {} };
		localStorage.setItem(FUTURE, "1");
		await startApp();
		expect(file.entries[FUTURE]).toBe("1");
	});

	it("one the shell would refuse never holds back the others", async () => {
		seed({
			"ss.settings": JSON.stringify({ state: SETTINGS, version: 2 }),
			"ss.a key with spaces": "x",
			[`ss.${"k".repeat(70)}`]: "x",
			"ss.ünïcode": "x",
			"ss.too-big": "x".repeat(MiB + 1),
		});
		const app = await startApp();
		expect(Object.keys(file.entries)).toEqual(["ss.settings"]);
		app.settings.useSettings.getState().set("theme", "oled");
		await vi.advanceTimersByTimeAsync(0);
		expect(file.entries["ss.settings"]).toContain('"theme":"oled"');
		expect(refusals).toEqual([]);
		// The WebView keeps what it holds.
		expect(localStorage.getItem("ss.too-big")).toHaveLength(MiB + 1);
	});
});

describe("localStorage that refuses writes", () => {
	const quota = (refuse: (key: string) => boolean) => {
		const setItem = Storage.prototype.setItem;
		return vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
			this: Storage,
			key: string,
			value: string,
		) {
			if (refuse(key)) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
			setItem.call(this, key, value);
		});
	};

	it("a sign-in localStorage refused but the copy saved is the one the next start uses", async () => {
		seed(releaseStorage("v1.2.2", NOW));
		let app = await startApp();
		const full = quota((key) => key === "ss.auth");
		app.storage.writeJSON("ss.auth", { ...releaseTokens("v1.2.2", NOW), refreshToken: "rotated" });
		// Something small still fits, and its save notes the copy's generation if allowed to.
		app.storage.writeJSON("ss.fullscreenView", "cover");
		await vi.advanceTimersByTimeAsync(0);
		expect(file.entries["ss.auth"]).toContain("rotated");
		expect(app.storage.readJSON<{ refreshToken?: string }>("ss.auth", {}).refreshToken).toBe("rotated");
		// localStorage still has the spent token: it must not claim to be level with the copy.
		expect(json("ss.auth")?.refreshToken).toBe("refresh-v1.2.2");
		expect(Number(marker())).toBeLessThan(file.generation);

		full.mockRestore();
		app = await startApp();
		expect(app.auth.useAuth.getState().tokens?.refreshToken).toBe("rotated");
		expect(json("ss.auth")?.refreshToken).toBe("rotated");
		expect(marker()).toBe(String(file.generation));
	});

	it("what the copy puts back but localStorage refuses is used anyway, and put back again next time", async () => {
		file = {
			generation: 2,
			entries: {
				"ss.settings": JSON.stringify({ state: SETTINGS, version: 2 }),
				"ss.auth": JSON.stringify(releaseTokens("v1.2.2", NOW)),
			},
		};
		const full = quota((key) => key === "ss.settings" || key === "ss.kept");
		const app = await startApp();
		expect(app.settings.useSettings.getState()).toMatchObject(SETTINGS);
		expect(app.auth.useAuth.getState().status).toBe("signed-in");
		expect(localStorage.getItem("ss.settings")).toBeNull();
		expect(marker()).toBeNull();

		full.mockRestore();
		await startApp();
		expect(json("ss.settings")).toMatchObject({ state: { theme: SETTINGS.theme } });
		expect(marker()).toBe(String(file.generation));
	});

	it("with localStorage turned off, the app runs on the copy and saves to it", async () => {
		file = {
			generation: 2,
			entries: {
				"ss.settings": JSON.stringify({ state: SETTINGS, version: 2 }),
				"ss.auth": JSON.stringify(releaseTokens("v1.2.2", NOW)),
			},
		};
		const original = Object.getOwnPropertyDescriptor(window, "localStorage");
		Object.defineProperty(window, "localStorage", {
			configurable: true,
			get() {
				throw new DOMException("The operation is insecure.", "SecurityError");
			},
		});
		try {
			const app = await startApp();
			expect(app.settings.useSettings.getState()).toMatchObject(SETTINGS);
			expect(app.auth.useAuth.getState().tokens?.refreshToken).toBe("refresh-v1.2.2");
			app.settings.useSettings.getState().set("theme", "oled");
			await vi.advanceTimersByTimeAsync(0);
			expect(file.entries["ss.settings"]).toContain('"theme":"oled"');
			expect(file.entries["ss.auth"]).toContain("refresh-v1.2.2");
		} finally {
			if (original) Object.defineProperty(window, "localStorage", original);
			else delete (window as { localStorage?: Storage }).localStorage;
		}
	});
});

describe("a note of the last save (ss.kept) that is garbage", () => {
	for (const note of ["garbage", "-3", "", "1.5", "1e400", "99999999999999999999", "0x2", "null"]) {
		it(`${JSON.stringify(note)}: read as no note, so a WebView behind the copy takes it`, async () => {
			seed({ "ss.auth": '{"accessToken":"a","refreshToken":"spent","expiresAt":1,"scope":""}', "ss.kept": note });
			file = {
				generation: 3,
				entries: { "ss.auth": '{"accessToken":"a","refreshToken":"r3","expiresAt":1,"scope":""}' },
			};
			await startApp();
			expect(json("ss.auth")?.refreshToken).toBe("r3");
			expect(marker()).toBe("3");
		});
	}

	it("a huge one reads as a copy older than the WebView, and is set right by the next save", async () => {
		seed({ "ss.fullscreenView": "both", "ss.kept": String(Number.MAX_SAFE_INTEGER) });
		file = { generation: 3, entries: { "ss.fullscreenView": "lyrics" } };
		await startApp();
		expect(localStorage.getItem("ss.fullscreenView")).toBe("both");
		expect(file.entries["ss.fullscreenView"]).toBe("both");
		expect(marker()).toBe("4");
	});
});

describe("hostile values", () => {
	const HOSTILE = [
		"",
		"garbage{",
		"null",
		"[]",
		"42",
		'"text"',
		'{"state":null,"version":2}',
		'{"state":"x","version":"2"}',
		'{"state":{"__proto__":{"theme":"oled"},"byAccount":{"__proto__":{"pins":1}},"byTrack":[1],"byId":{"x":{"sort":"rm -rf"}}},"version":-1}',
		'{"accessToken":1,"refreshToken":{"x":1},"expiresAt":"soon"}',
		"<img src=x onerror=alert(1)>",
	];

	it("in the copy, for every kept key, put back into an emptied WebView: the app starts on its defaults", async () => {
		for (const value of HOSTILE) {
			localStorage.clear();
			file = { generation: 9, entries: Object.fromEntries(KEPT_KEYS.map((k) => [k, value])) };
			const app = await startApp();
			expect(app.auth.useAuth.getState().status, value).toBe("signed-out");
			expect(app.settings.useSettings.getState().theme, value).toBe("midnight");
			expect(app.shelf.useShelfStore.getState().byAccount, value).not.toHaveProperty("pins");
			expect(Object.getPrototypeOf(app.shelf.useShelfStore.getState().byAccount), value).toBe(Object.prototype);
		}
	});

	it("partly valid: what is valid is kept", async () => {
		file = {
			generation: 2,
			entries: {
				"ss.settings": JSON.stringify({
					state: { theme: "oled", accent: 5, clientId: CLIENT_ID, uiScale: 99 },
					version: 2,
				}),
				"ss.auth": JSON.stringify({
					accessToken: "a",
					refreshToken: "r",
					expiresAt: NOW + 60_000,
					scope: 5,
					account: "x".repeat(500),
				}),
				"ss.playlist-shelf": JSON.stringify({
					state: {
						byAccount: {
							"user:me": {
								pins: [
									{ kind: "folder", id: "nope" },
									{ kind: "playlist", id: "pl1" },
								],
								folders: [
									{ id: "f1", name: "" },
									{ id: "f2", name: "Kept" },
								],
							},
						},
					},
					version: 1,
				}),
			},
		};
		const app = await startApp();
		expect(app.settings.useSettings.getState()).toMatchObject({
			theme: "oled",
			accent: "lime",
			clientId: CLIENT_ID,
			uiScale: 1.5,
		});
		expect(app.auth.useAuth.getState().tokens).toEqual({
			accessToken: "a",
			refreshToken: "r",
			expiresAt: NOW + 60_000,
			scope: "",
		});
		expect(app.shelf.useShelfStore.getState().byAccount["user:me"]).toMatchObject({
			pins: [{ kind: "playlist", id: "pl1" }],
		});
		expect(folders(app)).toEqual(["Kept"]);
	});
});
