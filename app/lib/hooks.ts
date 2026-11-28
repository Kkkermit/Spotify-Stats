import { useEffect, useRef, useState, useSyncExternalStore } from "react";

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
		if (title) document.title = `${title} · Spotify Stats`;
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

/** True for keyboard events that originate from a text field (so shortcuts stay out of the way). */
export function isTypingTarget(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	if (!el) return false;
	const tag = el.tagName;
	return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}
