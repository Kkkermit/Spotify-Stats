import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Lyrics } from "./types";
import { hasWords, useShowWords, type LyricsState } from "./useLyrics";

type State = Pick<LyricsState, "status" | "lyrics">;

const synced: State = { status: "ready", lyrics: { kind: "synced", items: [], wordSynced: false, source: "demo" } };
const plain: State = { status: "ready", lyrics: { kind: "plain", lines: ["la"], source: "demo" } };
const instrumental: State = { status: "ready", lyrics: { kind: "instrumental", source: "demo" } };
const missing: State = { status: "ready", lyrics: { kind: "missing" } satisfies Lyrics };
const loading: State = { status: "loading", lyrics: null };
const off: State = { status: "off", lyrics: null };
const error: State = { status: "error", lyrics: null };
const podcast: State = { status: "unsupported", lyrics: null };

describe("hasWords", () => {
	it("is true for lyrics with words, synced or not", () => {
		expect(hasWords(synced)).toBe(true);
		expect(hasWords(plain)).toBe(true);
	});

	it("is false for every state without words to show", () => {
		for (const state of [instrumental, missing, loading, off, error, podcast]) expect(hasWords(state)).toBe(false);
	});
});

describe("useShowWords", () => {
	it("shows the words while the first song's lyrics load, then follows the answer", () => {
		const { result, rerender } = renderHook(({ state }) => useShowWords(state), { initialProps: { state: loading } });
		expect(result.current).toBe(true);
		rerender({ state: missing });
		expect(result.current).toBe(false);
	});

	it("keeps the last answer while the next song's lyrics load, so the layout doesn't jump", () => {
		const { result, rerender } = renderHook(({ state }) => useShowWords(state), { initialProps: { state: synced } });
		rerender({ state: loading });
		expect(result.current).toBe(true);
		rerender({ state: instrumental });
		expect(result.current).toBe(false);
		rerender({ state: loading });
		expect(result.current).toBe(false);
		rerender({ state: plain });
		expect(result.current).toBe(true);
	});

	it("shows the cover for lyrics turned off, podcasts and lookup errors", () => {
		for (const state of [off, podcast, error]) {
			const { result } = renderHook(() => useShowWords(state));
			expect(result.current).toBe(false);
		}
	});
});
