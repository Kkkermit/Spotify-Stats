import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { once, prefetchOnIntent, prefetchPage, pages, preloadLikelyPages } from "./routes";

// Which page modules were evaluated, in order. A module's code runs once per test file, so each
// test below uses pages no other test loads.
const { loaded, page } = vi.hoisted(() => {
	const loaded: string[] = [];
	const page = (name: string) => () => {
		loaded.push(name);
		return { default: () => null };
	};
	return { loaded, page };
});
vi.mock("./pages/Top", page("top"));
vi.mock("./pages/Playlist", page("playlist"));
vi.mock("./pages/Library", page("library"));
vi.mock("./pages/Search", page("search"));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Loading a module takes real time: wait until `names` have loaded. */
const loadedSoFar = (names: string[]) => vi.waitFor(() => expect(loaded).toEqual(names));

beforeEach(() => {
	loaded.length = 0;
});
afterEach(() => {
	vi.unstubAllGlobals();
	Reflect.deleteProperty(navigator, "connection");
});

describe("prefetching a page's code", () => {
	it("is one load per page, whoever asks: a hover, the idle preload or the route", async () => {
		const route = pages.top();
		await prefetchPage("/top/tracks");
		await prefetchPage("/top/artists?range=long");
		expect(pages.top()).toBe(route);
		await prefetchPage("/playlist/abc");
		expect(loaded).toEqual(["top", "playlist"]);
	});

	it("tries a failed load again next time, and never rejects to a prefetch", async () => {
		const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue("code");
		const page = once(load);
		await expect(page()).rejects.toThrow("offline");
		await expect(page()).resolves.toBe("code");
		await expect(page()).resolves.toBe("code");
		expect(load).toHaveBeenCalledTimes(2);
		await expect(prefetchPage("/nope")).resolves.toBeUndefined();
	});

	it("waits for a resting pointer, not one passing over, and loads at once on focus", async () => {
		const library = prefetchOnIntent("/library");
		library.onPointerEnter();
		library.onPointerLeave();
		await sleep(150);
		expect(loaded).toEqual([]);
		library.onPointerEnter();
		await loadedSoFar(["library"]);
		prefetchOnIntent("/search?q=x").onFocus();
		await loadedSoFar(["library", "search"]);
	});
});

describe("preloading the likely next pages", () => {
	/** Idle callbacks the browser would run: run by hand, one at a time. */
	let idle: (() => void)[];
	/** Prefetches asked for, each finished by hand. */
	let asked: { path: string; done: () => void }[];
	const prefetch = (path: string) => new Promise<void>((done) => asked.push({ path, done }));
	beforeEach(() => {
		idle = [];
		asked = [];
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		vi.stubGlobal("requestIdleCallback", (run: () => void) => idle.push(run));
		vi.stubGlobal("cancelIdleCallback", (id: number) => {
			idle[id - 1] = () => undefined;
		});
	});
	afterEach(() => vi.useRealTimers());
	const finish = async (path: string) => {
		expect(asked.at(-1)?.path).toBe(path);
		asked.at(-1)!.done();
		await vi.advanceTimersByTimeAsync(0);
	};

	it("waits for the page on screen and start-up to settle, then fetches the others once idle", async () => {
		preloadLikelyPages("/top/tracks", ["/top", "/library", "/search"], prefetch);
		expect(asked.map((a) => a.path)).toEqual(["/top/tracks"]);
		await finish("/top/tracks");
		await vi.advanceTimersByTimeAsync(1_900);
		expect(idle).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(100);
		expect(idle).toHaveLength(1);
		expect(asked).toHaveLength(1);
		idle[0]();
		// Together, so none waits behind the others on a slow connection.
		expect(asked.map((a) => a.path)).toEqual(["/top/tracks", "/top", "/library", "/search"]);
	});

	it("stops when asked", async () => {
		const stop = preloadLikelyPages("/", ["/top", "/library"], prefetch);
		await finish("/");
		await vi.advanceTimersByTimeAsync(2_000);
		stop();
		idle[0]();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(asked.map((a) => a.path)).toEqual(["/"]);
		const stopEarly = preloadLikelyPages("/", ["/top"], prefetch);
		await finish("/");
		stopEarly();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(idle).toHaveLength(1);
	});

	it("guesses nothing when the person saves data", () => {
		Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });
		preloadLikelyPages("/", ["/top"], prefetch);
		expect(asked).toEqual([]);
	});
});
