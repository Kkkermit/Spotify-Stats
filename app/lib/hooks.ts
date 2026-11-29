import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

/** Re-render every `ms` while `active` (used for progress bars; idle when paused). */
export function useNow(ms: number, active = true): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		const tick = () => setNow(Date.now());
		const first = window.setTimeout(tick, 0);
		const id = window.setInterval(tick, ms);
		return () => {
			window.clearTimeout(first);
			window.clearInterval(id);
		};
	}, [ms, active]);
	return now;
}

export function useDebounced<T>(value: T, ms = 250): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const id = window.setTimeout(() => setDebounced(value), ms);
		return () => window.clearTimeout(id);
	}, [value, ms]);
	return debounced;
}

export function useMediaQuery(query: string): boolean {
	return useSyncExternalStore(
		(onChange) => {
			const mql = window.matchMedia(query);
			mql.addEventListener("change", onChange);
			return () => mql.removeEventListener("change", onChange);
		},
		() => window.matchMedia(query).matches,
		() => false,
	);
}

export function usePageVisible(): boolean {
	return useSyncExternalStore(
		(onChange) => {
			document.addEventListener("visibilitychange", onChange);
			return () => document.removeEventListener("visibilitychange", onChange);
		},
		() => document.visibilityState === "visible",
		() => true,
	);
}

export function useDocumentTitle(title: string | undefined): void {
	useEffect(() => {
		if (title) document.title = `${title} · Statsify`;
	}, [title]);
}

/** Runs a callback on an interval, always calling the latest version of it. */
export function useInterval(callback: () => void, ms: number | null): void {
	const saved = useRef(callback);
	useEffect(() => {
		saved.current = callback;
	});
	useEffect(() => {
		if (ms === null) return;
		const id = window.setInterval(() => saved.current(), ms);
		return () => window.clearInterval(id);
	}, [ms]);
}

/**
 * For a box that scrolls with its scrollbar hidden: sets `data-more` (sideways) or `data-more-y`
 * on it to "start", "end" or "both" while content is hidden on that side (styles/index.css fades
 * that edge). Sideways, it also scrolls the checked option (or current link) into view whenever
 * `key` changes, so a choice restored from the address is never off-screen. Pass anything that
 * changes with the content as `key` to measure again.
 */
export function useScrollMore(ref: RefObject<HTMLElement | null>, key: unknown, axis: "x" | "y" = "x"): void {
	useEffect(() => {
		const box = ref.current;
		if (!box) return;
		const x = axis === "x";
		const update = () => {
			const pos = x ? box.scrollLeft : box.scrollTop;
			const start = pos > 1;
			const end = pos + (x ? box.clientWidth : box.clientHeight) < (x ? box.scrollWidth : box.scrollHeight) - 1;
			const more = start && end ? "both" : start ? "start" : end ? "end" : "";
			const attr = x ? "more" : "moreY";
			if (more) box.dataset[attr] = more;
			else delete box.dataset[attr];
		};
		const selected = x ? box.querySelector<HTMLElement>('[aria-checked="true"], [aria-current="page"]') : null;
		if (selected && box.scrollWidth > box.clientWidth) {
			const b = box.getBoundingClientRect();
			const r = selected.getBoundingClientRect();
			// Leave room for the faded edge, so the choice isn't half hidden under it.
			if (r.left < b.left) box.scrollLeft -= b.left - r.left + 24;
			else if (r.right > b.right) box.scrollLeft += r.right - b.right + 24;
		}
		update();
		box.addEventListener("scroll", update, { passive: true });
		const observer = new ResizeObserver(update);
		observer.observe(box);
		for (const child of Array.from(box.children)) observer.observe(child);
		return () => {
			box.removeEventListener("scroll", update);
			observer.disconnect();
		};
	}, [ref, key, axis]);
}

/** True for keyboard events that originate from a text field (so shortcuts stay out of the way). */
export function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}
