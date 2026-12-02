/**
 * Overlapping loads, syncs, imports, deletes and session switches must never lose or leak
 * listening history.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";
import type { RecentPlay } from "../spotify/types";

vi.mock("../spotify/endpoints", async (orig) => ({
	...(await orig<typeof Endpoints>()),
	getRecentlyPlayed: vi.fn(),
	getPlaybackState: vi.fn(),
	pause: vi.fn(async () => undefined),
}));

const ep = await import("../spotify/endpoints");
const { DatasetBuilder, emptyDataset, FLAG } = await import("./dataset");
const { deleteDataset, loadDataset, saveDataset } = await import("./storage");
const { useHistory, mutate } = await import("./store");
const { mergeRecentPlays, syncRecentPlays } = await import("./sync");
const { usePlayer } = await import("../player/store");

function recent(ts: number, name: string, dur = 180_000): RecentPlay {
	return {
		playedAt: new Date(ts).toISOString(),
		track: {
			id: name,
			kind: "track",
			name,
			uri: "",
			durationMs: dur,
			explicit: false,
			popularity: null,
			previewUrl: null,
			artists: [{ id: "a", name: "Artist", uri: "" }],
			album: { id: "al", name: "Album", uri: "", images: [], albumType: "album", releaseDate: null, releaseYear: null, artists: [] },
			trackNumber: 1,
			isLocal: false,
			url: "",
		},
	};
}

async function seed(owner: string, plays: number) {
	const b = new DatasetBuilder(emptyDataset(owner));
	for (let i = 0; i < plays; i++) b.add({ ts: Date.UTC(2023, 0, 1) + i * 600_000, ms: 200_000, track: `T${i}`, artist: "X", album: "Y", uri: null, flags: 0, platform: "Windows", country: "GB" });
	await saveDataset(b.finish());
}

const deferred = <T,>() => {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
};

beforeEach(() => {
	useHistory.getState().reset();
	vi.mocked(ep.getRecentlyPlayed).mockReset();
});

describe("history concurrency", () => {
	it("startup load + sync never wipes the saved history", async () => {
		await seed("u1", 1000);
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValue([recent(Date.now() - 60_000, "new1"), recent(Date.now() - 600_000, "new2")]);
		void useHistory.getState().load("u1"); // same order as the AppShell effects
		await syncRecentPlays("u1");
		expect((await loadDataset("u1"))?.ts.length).toBe(1002);
		expect(useHistory.getState().dataset?.ts.length).toBe(1002);
	});

	it("a sync that finishes after sign-out can't leak into the next session", async () => {
		await useHistory.getState().load("A");
		const gate = deferred<RecentPlay[]>();
		vi.mocked(ep.getRecentlyPlayed).mockReturnValue(gate.promise);
		const sync = syncRecentPlays("A");
		useHistory.getState().reset();
		const demo = useHistory.getState().load("demo");
		gate.resolve([recent(Date.now() - 60_000, "secret")]);
		await sync;
		await demo;
		expect(useHistory.getState().owner).toBe("demo");
		expect((await loadDataset("A"))?.ts.length ?? 0).toBe(0);
	});

	it("a sync still in flight for the previous account doesn't hold up the next account's", async () => {
		await useHistory.getState().load("old");
		const gate = deferred<RecentPlay[]>();
		vi.mocked(ep.getRecentlyPlayed).mockReturnValueOnce(gate.promise);
		const stale = syncRecentPlays("old");
		useHistory.getState().reset();
		await useHistory.getState().load("next");
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValueOnce([recent(Date.now() - 60_000, "first")]);
		expect(await syncRecentPlays("next")).toBe(1);
		gate.resolve([recent(Date.now() - 60_000, "late")]);
		expect(await stale).toBe(0);
		expect((await loadDataset("next"))?.ts.length).toBe(1);
		expect((await loadDataset("old"))?.ts.length ?? 0).toBe(0);
	});

	it("saving now while a sync runs answers with that sync's result, from one request", async () => {
		await useHistory.getState().load("now");
		const gate = deferred<RecentPlay[]>();
		vi.mocked(ep.getRecentlyPlayed).mockReturnValueOnce(gate.promise);
		const automatic = syncRecentPlays("now");
		const pressed = syncRecentPlays("now");
		gate.resolve([recent(Date.now() - 60_000, "a"), recent(Date.now() - 600_000, "b")]);
		expect(await pressed).toBe(2);
		expect(await automatic).toBe(2);
		expect(ep.getRecentlyPlayed).toHaveBeenCalledTimes(1);
	});

	it("deleting history while a sync is in flight stays deleted", async () => {
		await seed("del", 10);
		await useHistory.getState().load("del");
		const gate = deferred<RecentPlay[]>();
		vi.mocked(ep.getRecentlyPlayed).mockReturnValue(gate.promise);
		const sync = syncRecentPlays("del");
		await useHistory.getState().clear();
		gate.resolve([recent(Date.now() - 60_000, "late")]);
		await sync;
		// Only the one late play may exist; the 10 deleted plays must not come back.
		expect(useHistory.getState().dataset?.ts.length ?? 0).toBeLessThanOrEqual(1);
	});

	it("a history the browser couldn't read is never overwritten", async () => {
		await seed("web", 20);
		const get = vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(() => {
			throw new DOMException("The operation failed for reasons unrelated to the database itself.", "UnknownError");
		});
		await useHistory.getState().load("web");
		expect(useHistory.getState()).toMatchObject({ dataset: null, storageError: expect.stringContaining("unrelated to the database") });
		await expect(mutate("web", (base) => mergeRecentPlays(base, [recent(Date.now() - 60_000, "new")]).dataset)).rejects.toThrow(/can't be saved/);
		get.mockRestore();
		expect((await loadDataset("web"))?.ts.length).toBe(20);
	});

	it("a tab opened before an import in another tab doesn't undo it when it syncs", async () => {
		await seed("tabs", 10);
		await useHistory.getState().load("tabs");
		// The other tab imports 500 plays into the same browser storage.
		const before = (await loadDataset("tabs"))!;
		const other = new DatasetBuilder(before);
		for (let i = 0; i < 500; i++) other.add({ ts: Date.UTC(2022, 0, 1) + i * 600_000, ms: 200_000, track: `Old${i}`, artist: "X", album: "Y", uri: null, flags: 0, platform: null, country: null });
		await saveDataset(other.finish(), before);

		vi.mocked(ep.getRecentlyPlayed).mockResolvedValue([recent(Date.now() - 60_000, "fresh")]);
		await syncRecentPlays("tabs");
		expect((await loadDataset("tabs"))?.ts.length).toBe(511);
		expect(useHistory.getState().dataset?.ts.length).toBe(511);
	});

	it("history erased in another tab stays erased when this tab syncs", async () => {
		await seed("erased", 10);
		await useHistory.getState().load("erased");
		await deleteDataset("erased");
		vi.mocked(ep.getRecentlyPlayed).mockResolvedValue([recent(Date.now() - 60_000, "fresh")]);
		await syncRecentPlays("erased");
		expect((await loadDataset("erased"))?.ts.length).toBe(1);
	});

	it("overlapping writes are applied in turn, not lost", async () => {
		await seed("w", 5);
		const add = (name: string, ts: number) =>
			mutate("w", (base) => {
				const b = new DatasetBuilder(base);
				b.add({ ts, ms: 100_000, track: name, artist: "Z", album: "", uri: null, flags: 0, platform: null, country: null });
				return b.finish();
			});
		await Promise.all([add("first", Date.UTC(2024, 0, 1)), add("second", Date.UTC(2024, 0, 2))]);
		expect(useHistory.getState().dataset?.ts.length).toBe(7);
	});

	it("repeat plays from recently played are all kept", () => {
		const t0 = Date.UTC(2026, 0, 1, 12);
		const plays = [0, 1, 2, 3, 4, 5].map((k) => recent(t0 + k * 180_000, "loop"));
		expect(mergeRecentPlays(emptyDataset("u"), plays).added).toBe(6);
		const { dataset } = mergeRecentPlays(emptyDataset("u"), plays);
		expect(mergeRecentPlays(dataset, plays).added).toBe(0);
	});

	it("an exported play replaces the app's estimated copy of the same listen", () => {
		const start = Date.UTC(2025, 5, 1, 9, 0, 0);
		const synced = mergeRecentPlays(emptyDataset("u"), [recent(start, "Song")]).dataset;
		const b = new DatasetBuilder(synced);
		b.add({ ts: start + 170_000, ms: 170_000, track: "Song", artist: "Artist", album: "Album", uri: null, flags: FLAG.skipped, platform: "Windows", country: "GB" });
		const ds = b.finish();
		expect(ds.ts.length).toBe(1);
		expect(ds.ms[0]).toBe(170_000);
		expect(ds.flags[0] & FLAG.estimated).toBe(0);
		expect(b.netAdded).toBe(0);
	});

	it("rejects corrupt plays and clips absurd strings", () => {
		const b = new DatasetBuilder(emptyDataset("u"));
		expect(b.add({ ts: Number.NaN, ms: 1, track: "x", artist: "a", album: "", uri: null, flags: 0, platform: null, country: null })).toBe(false);
		expect(b.add({ ts: Date.UTC(1990, 0, 1), ms: 1, track: "x", artist: "a", album: "", uri: null, flags: 0, platform: null, country: null })).toBe(false);
		expect(b.add({ ts: Date.UTC(3000, 0, 1), ms: 1, track: "x", artist: "a", album: "", uri: null, flags: 0, platform: null, country: null })).toBe(false);
		expect(b.add({ ts: Date.UTC(2020, 0, 1), ms: -5, track: "y".repeat(100_000), artist: "a", album: "", uri: null, flags: 0, platform: null, country: null })).toBe(true);
		const ds = b.finish();
		expect(ds.tracks[0].n.length).toBe(300);
		expect(ds.ms[0]).toBe(0);
	});
});

describe("player concurrency", () => {
	const base = { device: null, isPlaying: true, progressMs: 1000, shuffle: false, repeat: "off" as const, item: null, context: null, fetchedAt: Date.now() };

	it("a poll that started before a local change can't revert it", async () => {
		usePlayer.getState().resetAll();
		const gate = deferred<typeof base>();
		vi.mocked(ep.getPlaybackState).mockReturnValueOnce(gate.promise);
		const poll = usePlayer.getState().refresh();
		await new Promise((r) => setTimeout(r, 5));
		usePlayer.setState({ state: { ...base, isPlaying: true } });
		await usePlayer.getState().togglePlay(); // optimistic pause, then the API call succeeds
		gate.resolve({ ...base, isPlaying: true }); // the stale snapshot arrives late
		await poll;
		expect(usePlayer.getState().state?.isPlaying).toBe(false);
		usePlayer.getState().resetAll();
	});

	it("a poll resolving after sign-out is dropped", async () => {
		const gate = deferred<typeof base>();
		vi.mocked(ep.getPlaybackState).mockReturnValueOnce(gate.promise);
		const poll = usePlayer.getState().refresh();
		usePlayer.getState().resetAll();
		gate.resolve({ ...base });
		await poll;
		expect(usePlayer.getState().state).toBeNull();
	});
});
