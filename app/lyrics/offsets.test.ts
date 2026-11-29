import { beforeEach, describe, expect, it } from "vitest";
import { offsetKey, useLyricsOffsets } from "./offsets";

const store = () => useLyricsOffsets.getState();

describe("per-song lyrics timing", () => {
	beforeEach(() => useLyricsOffsets.setState({ byTrack: {} }));

	it("keeps each song's nudge, in tenths of a second, within the limit", () => {
		store().set("a", 340);
		store().set("b", -99_999);
		expect(store().byTrack.a.ms).toBe(300);
		expect(store().byTrack.b.ms).toBe(-3_000);
	});

	it("forgets a song set back to in time, and the oldest songs past the cap", () => {
		store().set("a", 200);
		store().set("a", 0);
		expect(store().byTrack).toEqual({});
		for (let i = 0; i < 510; i++) store().set(`t${i}`, 100);
		expect(Object.keys(store().byTrack)).toHaveLength(500);
	});

	it("keys songs the way the lyrics clock does: Spotify id, else the URI", () => {
		expect(offsetKey({ id: "abc", uri: "spotify:track:abc" })).toBe("abc");
		expect(offsetKey({ id: "", uri: "spotify:local:x" })).toBe("spotify:local:x");
		expect(offsetKey(null)).toBeNull();
	});

	it("loads only well-formed timings from storage", async () => {
		localStorage.setItem("ss.lyrics-offsets", JSON.stringify({ state: { byTrack: { ok: { ms: 450, at: 1 }, zero: { ms: 0 }, bad: { ms: "x" }, nan: { ms: null }, ["k".repeat(300)]: { ms: 100 } } }, version: 1 }));
		await useLyricsOffsets.persist.rehydrate();
		expect(store().byTrack).toEqual({ ok: { ms: 500, at: 1 } });
	});

	it("keeps a timing set in another tab when this tab sets one", () => {
		const value = JSON.stringify({ state: { byTrack: { other: { ms: 400, at: 1 } } }, version: 1 });
		localStorage.setItem("ss.lyrics-offsets", value);
		window.dispatchEvent(new StorageEvent("storage", { key: "ss.lyrics-offsets", newValue: value }));
		store().set("this", -200);
		expect(Object.keys(store().byTrack).sort()).toEqual(["other", "this"]);
	});
});
