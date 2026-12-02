/**
 * Covers that lean toward the pointer: as a mouse or pen moves over one, it turns a few degrees
 * to face the pointer, slides a few pixels toward it and catches a soft sheen where it points,
 * then eases back when the pointer leaves.
 *
 * The pointer position is turned into CSS variables on the element under the pointer, at most once
 * per animation frame and without a React render; the `tilt:` variant in styles/index.css applies
 * them (see TiltCover.tsx), and only where motion is welcome. Nothing captures the pointer, so
 * clicks, drags and focus behave as if the effect weren't there.
 */
import { useEffect, type RefObject } from "react";

export interface TiltLimits {
	/** Largest turn on each axis, in degrees (at the cover's edge). */
	tilt: number;
	/** Largest slide toward the pointer, in px (smaller covers slide less, see tiltToward). */
	shift: number;
}

/** Main covers lean further; covers in a grid only a little, so a row of them stays calm. */
export const TILT_LIMITS = {
	full: { tilt: 7, shift: 6 },
	gentle: { tilt: 4, shift: 3 },
} satisfies Record<string, TiltLimits>;

export interface TiltPose {
	/** rotateX in degrees: positive turns the top edge away (the pointer is above the middle). */
	rx: number;
	/** rotateY in degrees: positive turns the right edge away (the pointer is right of the middle). */
	ry: number;
	/** Slide toward the pointer, in px. */
	tx: number;
	ty: number;
	/** Where the sheen sits, in % of the cover's width and height. */
	gx: number;
	gy: number;
}

export const REST: TiltPose = { rx: 0, ry: 0, tx: 0, ty: 0, gx: 50, gy: 50 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// `|| 0` turns -0 into 0, so a centred pointer reads as rest.
const round = (v: number, digits = 2) => Number(v.toFixed(digits)) || 0;

/**
 * The pose that faces a pointer at (x, y) over `box` (viewport coordinates, as getBoundingClientRect
 * gives them): the side under the pointer turns away from the viewer, so the cover looks toward
 * it, and the cover slides toward it, by at most 3 % of its size. Outside the box it holds the
 * pose at the edge.
 */
export function tiltToward(
	x: number,
	y: number,
	box: Pick<DOMRect, "left" | "top" | "width" | "height">,
	limits: TiltLimits,
): TiltPose {
	if (!(box.width > 0 && box.height > 0)) return REST;
	// -1 at the left (top) edge, 0 in the middle, 1 at the right (bottom) edge.
	const nx = clamp(((x - box.left) / box.width) * 2 - 1, -1, 1);
	const ny = clamp(((y - box.top) / box.height) * 2 - 1, -1, 1);
	const shift = Math.min(limits.shift, Math.min(box.width, box.height) * 0.03);
	return {
		rx: round(-ny * limits.tilt),
		ry: round(nx * limits.tilt),
		tx: round(nx * shift),
		ty: round(ny * shift),
		gx: round((nx + 1) * 50, 1),
		gy: round((ny + 1) * 50, 1),
	};
}

/**
 * Perspective for a cover of this size: proportional to it, so a big cover and a thumbnail turn
 * the same way rather than the big one bulging toward the viewer.
 */
export function tiltDepth(box: Pick<DOMRect, "width" | "height">): number {
	return Math.round(Math.max(600, 4 * Math.max(box.width, box.height)));
}

/**
 * Whether a cover may lean now: a mouse or pen (not a finger) on a device that can hover, no
 * reduced motion (the system's or the app's), not performance mode. Read at event time, so a
 * changed setting applies at once.
 */
export function tiltAllowed(pointerType: string): boolean {
	if (pointerType === "touch") return false;
	const root = document.documentElement.dataset;
	if (root.motion === "reduced" || root.perf === "true") return false;
	return window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches;
}

/** How quickly the cover follows the pointer, and how slowly it settles once the pointer leaves. */
const FOLLOW_MS = 120;
const SETTLE_MS = 600;

/**
 * Makes the cover inside `ref`'s element lean toward the pointer while it moves over that element.
 * The pointer is measured against `boxRef`'s element (by default the same one), which must not be
 * the part that moves, so the cover can't slide out from under the pointer and flicker at its edges.
 * A card listens on the whole card (its link covers the artwork) and measures the artwork's box.
 */
export function usePointerTilt(
	ref: RefObject<HTMLElement | null>,
	{ tilt, shift }: TiltLimits,
	boxRef: RefObject<HTMLElement | null> = ref,
): void {
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const box = () => (boxRef.current ?? el).getBoundingClientRect();
		let frame = 0;
		let settle = 0;
		let pointer: { x: number; y: number } | null = null;
		const write = (pose: TiltPose, sheen = true) => {
			el.style.setProperty("--tilt-rx", `${pose.rx}deg`);
			el.style.setProperty("--tilt-ry", `${pose.ry}deg`);
			el.style.setProperty("--tilt-tx", `${pose.tx}px`);
			el.style.setProperty("--tilt-ty", `${pose.ty}px`);
			if (!sheen) return;
			el.style.setProperty("--tilt-gx", `${pose.gx}%`);
			el.style.setProperty("--tilt-gy", `${pose.gy}%`);
		};
		const draw = () => {
			frame = 0;
			if (pointer) write(tiltToward(pointer.x, pointer.y, box(), { tilt, shift }));
		};
		const leave = () => {
			if (!pointer) return;
			pointer = null;
			cancelAnimationFrame(frame);
			frame = 0;
			// Back to rest; the sheen fades where it was rather than sliding to the middle.
			write(REST, false);
			el.style.setProperty("--tilt-glow", "0");
			el.style.setProperty("--tilt-ms", `${SETTLE_MS}ms`);
			// Once settled the transform goes away altogether, so a resting cover costs nothing.
			settle = window.setTimeout(() => delete el.dataset.tilt, SETTLE_MS + 50);
		};
		const move = (e: PointerEvent) => {
			if (!tiltAllowed(e.pointerType)) return leave();
			if (!pointer) {
				window.clearTimeout(settle);
				if (!el.dataset.tilt) write(REST);
				el.style.setProperty("--tilt-depth", `${tiltDepth(box())}px`);
				el.style.setProperty("--tilt-glow", "1");
				el.style.setProperty("--tilt-ms", `${FOLLOW_MS}ms`);
				el.dataset.tilt = "on";
			}
			pointer = { x: e.clientX, y: e.clientY };
			if (!frame) frame = requestAnimationFrame(draw);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerleave", leave);
		return () => {
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerleave", leave);
			cancelAnimationFrame(frame);
			window.clearTimeout(settle);
			delete el.dataset.tilt;
		};
	}, [ref, boxRef, tilt, shift]);
}
