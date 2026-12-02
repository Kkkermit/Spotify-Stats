/**
 * The app's pages, each in its own lazily loaded chunk, and prefetching that code before it's
 * needed: when someone shows intent (hovers or focuses a link to the page) and, once the app is
 * idle after start-up, for the pages people usually open next. Every caller shares one load per
 * page, so a page whose code is already here costs nothing, and the route itself (React.lazy)
 * picks up a load that's already under way.
 */
import type { ComponentType } from "react";

type Loader = () => Promise<{ default: ComponentType }>;

/** One load per page, shared by the route, hovers and the idle preload. A failed one can be tried again. */
export function once<T>(load: () => Promise<T>): () => Promise<T> {
	let loading: Promise<T> | null = null;
	return () =>
		(loading ??= load().catch((err: unknown) => {
			loading = null;
			throw err;
		}));
}

export const pages = {
	landing: once(() => import("./pages/Landing")),
	setup: once(() => import("./pages/Setup")),
	callback: once(() => import("./pages/Callback")),
	overview: once(() => import("./pages/Overview")),
	top: once(() => import("./pages/Top")),
	recent: once(() => import("./pages/Recent")),
	streams: once(() => import("./pages/Streams")),
	insights: once(() => import("./pages/Insights")),
	library: once(() => import("./pages/Library")),
	playlist: once(() => import("./pages/Playlist")),
	artist: once(() => import("./pages/Artist")),
	album: once(() => import("./pages/Album")),
	search: once(() => import("./pages/Search")),
	nowPlaying: once(() => import("./pages/NowPlaying")),
	lyrics: once(() => import("./pages/Lyrics")),
	importHistory: once(() => import("./pages/Import")),
	settings: once(() => import("./pages/Settings")),
	notFound: once(() => import("./pages/NotFound")),
};

/** Which page a path opens (the same table as the router in App.tsx). */
const BY_PATH: [RegExp, Loader][] = [
	[/^\/$/, pages.overview],
	[/^\/top(\/|$)/, pages.top],
	[/^\/recent$/, pages.recent],
	[/^\/streams$/, pages.streams],
	[/^\/insights$/, pages.insights],
	[/^\/library$/, pages.library],
	[/^\/playlist\//, pages.playlist],
	[/^\/artist\//, pages.artist],
	[/^\/album\//, pages.album],
	[/^\/search$/, pages.search],
	[/^\/now-playing$/, pages.nowPlaying],
	[/^\/lyrics$/, pages.lyrics],
	[/^\/import$/, pages.importHistory],
	[/^\/settings$/, pages.settings],
	[/^\/setup$/, pages.setup],
];

/** Load the code of the page `path` opens, if it isn't here yet. Never rejects. */
export function prefetchPage(path: string): Promise<void> {
	const pathname = path.split(/[?#]/)[0];
	const load = BY_PATH.find(([pattern]) => pattern.test(pathname))?.[1];
	if (!load) return Promise.resolve();
	return load().then(
		() => undefined,
		() => undefined,
	);
}

/** A pointer passing over a link on its way somewhere else isn't intent; resting on it this long is. */
const HOVER_INTENT_MS = 60;

/**
 * Props for a link that start loading its page's code on hover or keyboard focus, so the page
 * is usually ready by the time the click lands.
 *
 *   <NavLink to={to} {...prefetchOnIntent(to)}>
 */
export function prefetchOnIntent(to: string): { onPointerEnter: () => void; onPointerLeave: () => void; onFocus: () => void } {
	let timer = 0;
	return {
		onPointerEnter: () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(() => void prefetchPage(to), HOVER_INTENT_MS);
		},
		onPointerLeave: () => window.clearTimeout(timer),
		onFocus: () => void prefetchPage(to),
	};
}

/** Where people usually go from the overview: the phone tabs, then the other main stats. */
export const LIKELY_NEXT = ["/top", "/library", "/search", "/now-playing", "/streams", "/insights"];

interface NetworkInformationLike {
	saveData?: boolean;
	effectiveType?: string;
}

/** The person asked to save data, or the connection is too slow to spend on guesses. */
function frugal(): boolean {
	const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
	return Boolean(connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType ?? ""));
}

/**
 * Start-up work goes on after the page's code arrives (its data, the history, deferred charts);
 * fetching and running other pages' code then would slow it down on a slow machine.
 */
const SETTLE_MS = 2_000;

/**
 * Once the page on screen has its code, the window has loaded and start-up work has settled,
 * fetch the likely next pages when the browser is next idle, so they never compete with what's on
 * screen or delay the first paint. They load side by side: one after another, the last could still
 * be on its way when someone opens it on a slow connection. Returns a function that stops it.
 */
export function preloadLikelyPages(current: string, next: readonly string[] = LIKELY_NEXT, prefetch: (path: string) => Promise<void> = prefetchPage): () => void {
	if (frugal()) return () => undefined;
	let stopped = false;
	// Safari has no requestIdleCallback: the settle timer alone stands in.
	const hasIdle = "requestIdleCallback" in window;
	let settle = 0;
	let idle = 0;
	const run = () => {
		for (const path of next) if (path !== current) void prefetch(path);
	};
	const start = () => {
		if (stopped) return;
		settle = window.setTimeout(() => {
			if (hasIdle) idle = window.requestIdleCallback(run, { timeout: 5_000 });
			else run();
		}, SETTLE_MS);
	};
	void prefetch(current).then(() => {
		if (stopped) return;
		if (document.readyState === "complete") start();
		else window.addEventListener("load", start, { once: true });
	});
	return () => {
		stopped = true;
		window.removeEventListener("load", start);
		window.clearTimeout(settle);
		if (hasIdle) window.cancelIdleCallback(idle);
	};
}
