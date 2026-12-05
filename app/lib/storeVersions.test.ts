/**
 * Switching versions in the browser build (and what every build reads at start-up): the current
 * code started on what each release kept in localStorage (`releases.testdata.ts`) resets nothing,
 * and a persisted store keeps its data whatever version wrote it, older or newer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	CLIENT_ID,
	RANKINGS,
	RELEASES,
	releaseOffsets,
	releaseResume,
	releaseSorts,
	releaseStorage,
	releaseTokens,
	SETTINGS,
	SHELF,
	STORE_VERSIONS,
} from "./releases.testdata";

type StoreLike = {
	getState(): Record<string, unknown>;
	persist: { getOptions(): { name?: string; version?: number; migrate?: unknown } };
};

const NOW = Date.UTC(2026, 11, 5, 12);

/** Start the current code afresh (every module loaded again) on what localStorage holds now. */
async function startApp() {
	vi.resetModules();
	const [auth, settings, storage, webStorage] = await Promise.all([
		import("../spotify/auth"),
		import("../settings/store"),
		import("./storage"),
		import("./webStorage"),
	]);
	// The other persisted stores, which register themselves as they load.
	await Promise.all([
		import("../library/shelf"),
		import("../lyrics/offsets"),
		import("../player/resume"),
		import("../settings/playlistPrefs"),
		import("../components/history/Rankings"),
	]);
	const stores = storage.persistedStoresForTests() as unknown as StoreLike[];
	const store = (name: string) => {
		const found = stores.find((s) => s.persist.getOptions().name === name);
		if (!found) throw new Error(`no store ${name}`);
		return found;
	};
	return { auth, settings, storage, webStorage, stores, store, state: (name: string) => store(name).getState() };
}

function seed(values: Record<string, string>) {
	for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
}

const snapshot = () => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(NOW);
	localStorage.clear();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("the persisted stores", () => {
	it("keep the names and versions every release used, and each takes data of any version", async () => {
		const app = await startApp();
		const found = Object.fromEntries(
			app.stores.map((s) => [s.persist.getOptions().name, s.persist.getOptions().version ?? 0]),
		);
		// v1.0.0 to v1.2.2 drop a store saved under another version (only settings has a migrate
		// there), so changing one of these numbers resets that store for anyone who goes back.
		expect(found).toEqual(STORE_VERSIONS);
		for (const s of app.stores)
			expect(typeof s.persist.getOptions().migrate, s.persist.getOptions().name).toBe("function");
	});

	const STATES: Record<string, { stored: unknown; check: (state: Record<string, unknown>) => void }> = {
		"ss.settings": { stored: SETTINGS, check: (s) => expect(s).toMatchObject(SETTINGS) },
		"ss.playlist-shelf": {
			stored: { byAccount: SHELF },
			check: (s) =>
				expect((s.byAccount as Record<string, { folders: unknown }>)["user:me"].folders).toEqual(
					SHELF["user:me"].folders,
				),
		},
		"ss.lyrics-offsets": {
			stored: { byTrack: releaseOffsets(NOW) },
			check: (s) => expect(s.byTrack).toEqual(releaseOffsets(NOW)),
		},
		"ss.playlist-sort": {
			stored: { byId: releaseSorts(NOW) },
			check: (s) => expect(s.byId).toEqual(releaseSorts(NOW)),
		},
		"ss.resume": {
			stored: releaseResume(NOW),
			check: (s) => expect({ songs: s.songs, last: s.last }).toEqual(releaseResume(NOW)),
		},
		"ss.streams-rankings": { stored: RANKINGS, check: (s) => expect({ kind: s.kind, sort: s.sort }).toEqual(RANKINGS) },
	};

	for (const [name, { stored, check }] of Object.entries(STATES)) {
		for (const delta of [1, -1, 7]) {
			it(`${name}: what a version ${delta > 0 ? "newer" : "older"} by ${Math.abs(delta)} saved is kept, and saved again under this one`, async () => {
				const version = STORE_VERSIONS[name] + delta;
				localStorage.setItem(name, JSON.stringify({ state: stored, version }));
				const app = await startApp();
				check(app.state(name));
				const written = JSON.parse(localStorage.getItem(name) ?? "null") as {
					state: Record<string, unknown>;
					version: number;
				};
				expect(written.version).toBe(STORE_VERSIONS[name]);
				check(written.state);
			});
		}
	}

	it("a version that isn't a number is read as this version's", async () => {
		localStorage.setItem("ss.playlist-sort", JSON.stringify({ state: { byId: releaseSorts(NOW) }, version: "2" }));
		const app = await startApp();
		expect(app.state("ss.playlist-sort").byId).toEqual(releaseSorts(NOW));
	});
});

describe("starting the current version on what each release kept", () => {
	for (const release of RELEASES) {
		it(`${release}: resets nothing and rewrites nothing`, async () => {
			seed(releaseStorage(release, NOW));
			const before = snapshot();
			const app = await startApp();

			const auth = app.auth.useAuth.getState();
			expect(auth.status).toBe("signed-in");
			const tokens = releaseTokens(release, NOW);
			expect(auth.tokens).toEqual({ ...tokens, ...(release === "v1.0.0" ? {} : { clientId: tokens.clientId }) });
			// The saved ID is the one to sign in with; a sign-in that recorded its own refreshes with that.
			expect(app.auth.clientId()).toBe(CLIENT_ID);
			expect(app.settings.useSettings.getState()).toMatchObject(SETTINGS);
			for (const [name, check] of [
				[
					"ss.playlist-shelf",
					(s: Record<string, unknown>) => expect(JSON.parse(JSON.stringify(s.byAccount))).toEqual(SHELF),
				],
				["ss.lyrics-offsets", (s: Record<string, unknown>) => expect(s.byTrack).toEqual(releaseOffsets(NOW))],
				[
					"ss.resume",
					(s: Record<string, unknown>) => expect({ songs: s.songs, last: s.last }).toEqual(releaseResume(NOW)),
				],
				["ss.playlist-sort", (s: Record<string, unknown>) => expect(s.byId).toEqual(releaseSorts(NOW))],
				[
					"ss.streams-rankings",
					(s: Record<string, unknown>) => expect({ kind: s.kind, sort: s.sort }).toEqual(RANKINGS),
				],
			] as const) {
				check(app.state(name));
			}
			expect(app.storage.readJSON("ss.sidebar-open-folders", [])).toEqual(["f1"]);
			// Nothing was written back: the release that comes next (or the one before) reads it as it was.
			expect(snapshot()).toEqual(before);
		});
	}

	it("the demo stays the demo, with its own pins", async () => {
		seed({ ...releaseStorage("v1.0.0", NOW), "ss.demo": "true" });
		const app = await startApp();
		expect(app.auth.useAuth.getState().status).toBe("demo");
		expect((app.state("ss.playlist-shelf").byAccount as Record<string, { pins: unknown }>).demo.pins).toEqual(
			SHELF.demo.pins,
		);
	});

	it("the sign-in this version writes (with its account) reads back, and an older one's refresh drops only the account", async () => {
		seed({ "ss.auth": JSON.stringify({ ...releaseTokens("v1.2.2", NOW), account: "me" }) });
		let app = await startApp();
		expect(app.auth.useAuth.getState().tokens?.account).toBe("me");
		// v1.1.0 to v1.2.2 refresh with the fields they know: the account goes, the sign-in stays.
		const { account: _account, ...older } = JSON.parse(localStorage.getItem("ss.auth") ?? "{}") as Record<
			string,
			unknown
		>;
		localStorage.setItem("ss.auth", JSON.stringify({ ...older, refreshToken: "refreshed-by-v1.2.2" }));
		app = await startApp();
		expect(app.auth.useAuth.getState()).toMatchObject({
			status: "signed-in",
			tokens: { refreshToken: "refreshed-by-v1.2.2", login: "AbCdEfGhIjKlMnOp" },
		});
		expect(app.auth.useAuth.getState().tokens?.account).toBeUndefined();
	});
});

describe("names from storage", () => {
	it('"__proto__" is just a key the stores drop, never their objects\' prototype', async () => {
		const proto = (inner: string) => `{"__proto__":${inner},"ok":`;
		localStorage.setItem(
			"ss.playlist-shelf",
			`{"state":{"byAccount":${proto('{"pins":[]}')}{"pins":[],"labels":${proto('{"name":"x"}')}{"name":"Kept"}}}}},"version":1}`,
		);
		localStorage.setItem("ss.lyrics-offsets", `{"state":{"byTrack":${proto('{"ms":300}')}{"ms":300}}},"version":1}`);
		localStorage.setItem(
			"ss.playlist-sort",
			`{"state":{"byId":${proto('{"sort":"title","desc":true}')}{"sort":"title","desc":true}}},"version":1}`,
		);
		const app = await startApp();
		const shelf = app.state("ss.playlist-shelf").byAccount as Record<string, { labels: Record<string, unknown> }>;
		const tables = [
			shelf,
			shelf.ok.labels,
			app.state("ss.lyrics-offsets").byTrack,
			app.state("ss.playlist-sort").byId,
		] as object[];
		for (const table of tables) {
			expect(Object.getPrototypeOf(table)).toBe(Object.prototype);
			expect(Object.keys(table)).toEqual(["ok"]);
		}
		expect(shelf.ok.labels.ok).toEqual({ name: "Kept", image: undefined });
	});
});

describe("storage that refuses writes or is turned off", () => {
	it("a value localStorage refuses (quota) is still read back for the session", async () => {
		const app = await startApp();
		const setItem = Storage.prototype.setItem;
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
			if (key === "ss.auth") throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
			setItem.call(this, key, value);
		});
		app.storage.writeJSON("ss.auth", { refreshToken: "new" });
		app.storage.writeJSON("ss.demo", true);
		expect(localStorage.getItem("ss.auth")).toBeNull();
		expect(app.storage.readJSON("ss.auth", null)).toEqual({ refreshToken: "new" });
		expect(app.webStorage.localBehind()).toBe(true);
		// Written once there is room again: localStorage holds it, and nothing is held back.
		vi.mocked(Storage.prototype.setItem).mockRestore();
		app.storage.writeJSON("ss.auth", { refreshToken: "newer" });
		expect(localStorage.getItem("ss.auth")).toBe('{"refreshToken":"newer"}');
		expect(app.webStorage.localBehind()).toBe(false);
	});

	it("a value another tab managed to store wins over one this tab couldn't", async () => {
		const app = await startApp();
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
		});
		app.storage.writeJSON("ss.fullscreenView", "cover");
		vi.mocked(Storage.prototype.setItem).mockRestore();
		localStorage.setItem("ss.fullscreenView", "lyrics");
		window.dispatchEvent(
			new StorageEvent("storage", { key: "ss.fullscreenView", newValue: "lyrics", storageArea: localStorage }),
		);
		expect(app.storage.appStorage.getItem("ss.fullscreenView")).toBe("lyrics");
	});

	it("with localStorage turned off, the app loads and keeps its changes for the session", async () => {
		const original = Object.getOwnPropertyDescriptor(window, "localStorage");
		Object.defineProperty(window, "localStorage", {
			configurable: true,
			get() {
				throw new DOMException("The operation is insecure.", "SecurityError");
			},
		});
		try {
			const app = await startApp();
			expect(app.auth.useAuth.getState().status).toBe("signed-out");
			app.settings.useSettings.getState().set("theme", "oled");
			app.settings.useSettings.getState().set("clientId", CLIENT_ID);
			await app.settings.useSettings.persist.rehydrate();
			expect(app.settings.useSettings.getState()).toMatchObject({ theme: "oled", clientId: CLIENT_ID });
			app.auth.enterDemo();
			expect(app.storage.readJSON("ss.demo", false)).toBe(true);
			expect(app.webStorage.localKeys()).toEqual(expect.arrayContaining(["ss.demo", "ss.settings"]));
			app.auth.signOut();
			expect(app.webStorage.localKeys()).not.toContain("ss.demo");
			expect(app.storage.readJSON("ss.demo", false)).toBe(false);
		} finally {
			if (original) Object.defineProperty(window, "localStorage", original);
			else delete (window as { localStorage?: Storage }).localStorage;
		}
	});
});
