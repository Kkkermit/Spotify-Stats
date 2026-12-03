/**
 * What the tooltip layer (Tooltips.tsx) shows and where: key chips for a control's shortcut,
 * whether a tip only repeats what a screen reader already says, and where it fits on screen.
 * Pure functions, plus the hook controls use for `aria-keyshortcuts`.
 */
import { useCallback } from "react";
import { IS_MAC } from "../../lib/env";
import { useSettings } from "../../settings/store";

// A Mac's keys are printed with their symbols (⌃ Control, ⌘ Command), as its own menus show them.
const KEY_LABELS: Record<string, string> = {
	ArrowRight: "→",
	ArrowLeft: "←",
	ArrowUp: "↑",
	ArrowDown: "↓",
	Control: IS_MAC ? "⌃" : "Ctrl",
	Meta: "⌘",
	Escape: "Esc",
	Space: "Space",
};

/**
 * The modifier of the app's Ctrl shortcuts (search, interface size), as `aria-keyshortcuts` names
 * it: Command (⌘) on a Mac, where their handlers take it as well as Control, Control elsewhere.
 */
export const MOD_KEY = IS_MAC ? "Meta" : "Control";

/** Modifiers that make a shortcut more than a single key press (Shift doesn't: "?" is Shift + /). */
const MODIFIERS = new Set(["Control", "Alt", "Meta"]);

const keysOf = (combo: string) => combo.split("+").filter(Boolean);

/** How a key is written on its chip: arrows as arrows, letters in capitals. */
export function keyLabel(key: string): string {
	return KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/**
 * A shortcut made of one character key (a letter, digit, symbol or Space, with or without Shift).
 * WCAG 2.1.4 lets people turn those off, and Statsify does (`singleKeyShortcuts`); Ctrl and Alt
 * combinations, arrows with Shift, function keys and Esc keep working.
 */
export function isSingleKey(combo: string): boolean {
	const keys = keysOf(combo);
	if (keys.some((k) => MODIFIERS.has(k))) return false;
	const key = keys[keys.length - 1] ?? "";
	return key.length === 1 || key === "Space";
}

/** The combinations of an `aria-keyshortcuts` value that work right now. */
export function workingShortcuts(spec: string | null | undefined, singleKeys: boolean): string | undefined {
	const combos = (spec ?? "")
		.trim()
		.split(/\s+/)
		.filter((c) => c && (singleKeys || !isSingleKey(c)));
	return combos.length ? combos.join(" ") : undefined;
}

/**
 * `aria-keyshortcuts` for a control, leaving out single-key shortcuts while they are turned off,
 * so neither screen readers nor tooltips advertise keys that do nothing.
 *
 *   const keys = useKeyShortcuts();
 *   <IconButton label="Shuffle" aria-keyshortcuts={keys("S")} />
 */
export function useKeyShortcuts(): (spec: string) => string | undefined {
	const singleKeys = useSettings((s) => s.singleKeyShortcuts);
	return useCallback((spec: string) => workingShortcuts(spec, singleKeys), [singleKeys]);
}

/**
 * The key chips for an element's tip, as steps pressed one after another, each a set of keys
 * pressed together. `data-tip-keys` gives a sequence that `aria-keyshortcuts` can't express
 * ("G O": G, then O), or none when empty; otherwise the first working `aria-keyshortcuts`.
 */
export function tipKeys(el: Element, singleKeys: boolean): string[][] {
	const sequence = el.getAttribute("data-tip-keys");
	if (sequence !== null) {
		const steps = sequence.trim().split(/\s+/).filter(Boolean);
		// A sequence with a single-key step doesn't work at all while those are off.
		if (!singleKeys && steps.some(isSingleKey)) return [];
		return steps.map((step) => keysOf(step).map(keyLabel));
	}
	const first = workingShortcuts(el.getAttribute("aria-keyshortcuts"), singleKeys)?.split(" ")[0];
	return first ? [keysOf(first).map(keyLabel)] : [];
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

function textOf(ids: string | null, doc: Document): string {
	return (ids ?? "")
		.split(/\s+/)
		.map((id) => (id ? (doc.getElementById(id)?.textContent ?? "") : ""))
		.join(" ");
}

/**
 * Whether a tip says nothing beyond the element's accessible name and description (near enough:
 * its labels, aria-label or text). Such a tip stays out of the accessibility tree, so screen
 * readers don't hear the name twice; a tip that adds something describes the element instead.
 */
export function tipRepeatsName(el: Element, text: string): boolean {
	const doc = el.ownerDocument;
	const labels = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? Array.from(el.labels ?? [], (l) => l.textContent ?? "").join(" ") : "";
	const name = el.getAttribute("aria-labelledby") ? textOf(el.getAttribute("aria-labelledby"), doc) : (el.getAttribute("aria-label") ?? `${labels} ${el.textContent ?? ""}`);
	const description = `${el.getAttribute("aria-description") ?? ""} ${textOf(el.getAttribute("aria-describedby"), doc)}`;
	return squash(`${name} ${description}`).includes(squash(text));
}

export type TipSide = "top" | "bottom" | "left" | "right";

const OPPOSITE: Record<TipSide, TipSide> = { top: "bottom", bottom: "top", left: "right", right: "left" };

interface Rect {
	top: number;
	left: number;
	right: number;
	bottom: number;
	width: number;
	height: number;
}

export interface TipPlacement {
	side: TipSide;
	left: number;
	top: number;
	/** Where the arrow sits along the tip's edge facing the element (px from its start). */
	arrow: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * Where a tip of `size` goes next to `anchor`: on the preferred side if it fits, else the opposite
 * one, else any side that fits; then shifted along that side to stay `margin` inside the window,
 * with the arrow still pointing at the element's centre.
 */
export function placeTip(anchor: Rect, size: { width: number; height: number }, view: { width: number; height: number }, preferred: TipSide = "top", gap = 8, margin = 8): TipPlacement {
	const fits: Record<TipSide, boolean> = {
		top: anchor.top - gap - size.height >= margin,
		bottom: anchor.bottom + gap + size.height <= view.height - margin,
		left: anchor.left - gap - size.width >= margin,
		right: anchor.right + gap + size.width <= view.width - margin,
	};
	const order: TipSide[] = [preferred, OPPOSITE[preferred], "top", "bottom", "right", "left"];
	// Nowhere fits (a tiny window): above or below, wherever there's more room.
	const side = order.find((s) => fits[s]) ?? (anchor.top > view.height - anchor.bottom ? "top" : "bottom");
	if (side === "top" || side === "bottom") {
		const center = anchor.left + anchor.width / 2;
		const left = clamp(center - size.width / 2, margin, view.width - margin - size.width);
		const top = clamp(side === "top" ? anchor.top - gap - size.height : anchor.bottom + gap, margin, view.height - margin - size.height);
		return { side, left, top, arrow: clamp(center - left, 12, size.width - 12) };
	}
	const middle = anchor.top + anchor.height / 2;
	const top = clamp(middle - size.height / 2, margin, view.height - margin - size.height);
	const left = side === "left" ? anchor.left - gap - size.width : anchor.right + gap;
	return { side, left, top, arrow: clamp(middle - top, 10, size.height - 10) };
}
