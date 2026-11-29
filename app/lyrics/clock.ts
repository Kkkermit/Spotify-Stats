/**
 * The playback position the lyrics follow, updated every animation frame.
 *
 * Spotify only reports the position when the app polls it (every few seconds; more often while
 * lyrics are on screen), so between polls the position is extrapolated. Each poll lands a little
 * off from the extrapolation (network jitter). Jumping to it would make highlighted words flicker
 * back and forth, so small corrections are eased in over a fraction of a second while the clock
 * keeps moving forwards. Real jumps (a seek, a skip, a long stall) snap straight to the new place.
 */
import { useEffect, useRef } from "react";
import { useSongOffset } from "./offsets";
import { usePageVisible } from "../lib/hooks";
import { liveProgress, usePlayer } from "../player/store";
import { useSettings } from "../settings/store";

/** Highlight a hair early: a word lit right as it is heard feels late. */
const LEAD_MS = 80;
/** Differences bigger than this are a seek or skip, not drift. */
const SNAP_MS = 1_200;
/** Time constant for easing in small corrections. */
const EASE_MS = 400;
/** A frame gap this long means the page was hidden or busy: just snap. */
const STALL_MS = 500;

export interface Clock {
	shown: number;
	at: number;
	key: string | null;
}

export function stepClock(prev: Clock | null, target: number, now: number, playing: boolean, key: string | null): Clock {
	if (!prev || prev.key !== key || !playing) return { shown: target, at: now, key };
	const dt = now - prev.at;
	if (dt <= 0) return prev;
	if (dt > STALL_MS) return { shown: target, at: now, key };
	const predicted = prev.shown + dt;
	const error = target - predicted;
	if (Math.abs(error) > SNAP_MS) return { shown: target, at: now, key };
	const eased = predicted + error * Math.min(1, dt / EASE_MS);
	// Never run backwards, and never slower than half speed, so words don't un-light.
	return { shown: Math.max(prev.shown + dt * 0.5, eased), at: now, key };
}

/**
 * Calls `onTick(ms)` with the smoothed position on every frame while playing and visible, and
 * once per player update while paused, so a paused view still follows seeks and skips.
 */
export function usePlaybackClock(onTick: (ms: number) => void, enabled = true): void {
	// The default timing for every song, plus this song's own (lyrics/offsets.ts).
	const offset = useSettings((s) => s.lyricsOffsetMs) + useSongOffset().ms;
	const visible = usePageVisible();
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const tick = useRef(onTick);
	useEffect(() => {
		tick.current = onTick;
	});

	useEffect(() => {
		if (!enabled) return;
		const loop = playing && visible;
		let clock: Clock | null = null;
		let raf = 0;
		let stopped = false;
		const frame = () => {
			if (stopped) return;
			const state = usePlayer.getState().state;
			const now = Date.now();
			const target = liveProgress(state, now) + offset + (state?.isPlaying ? LEAD_MS : 0);
			clock = stepClock(clock, target, now, Boolean(state?.isPlaying), state?.item ? state.item.id || state.item.uri : null);
			tick.current(clock.shown);
			if (loop) raf = requestAnimationFrame(frame);
		};
		frame();
		const unsubscribe = loop ? null : usePlayer.subscribe((s, prev) => s.state !== prev.state && frame());
		return () => {
			stopped = true;
			cancelAnimationFrame(raf);
			unsubscribe?.();
		};
	}, [enabled, playing, visible, offset]);
}
