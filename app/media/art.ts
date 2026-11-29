/**
 * Artwork for songs, albums and artists in your listening history.
 *
 * Imported Spotify history has track links but no pictures, and Spotify no longer lets
 * Development Mode apps look things up in batches. So pictures are fetched one track at a
 * time, only for what is on screen, a few requests at once, and remembered on this device:
 *
 *   song or album cover:  GET /tracks/{id}            (album.images)
 *   artist photo:         GET /tracks/{id} -> GET /artists/{artist id}
 *
 * Nothing here is personal: the cache holds public catalogue picture links.
 */
import { useEffect, useSyncExternalStore } from "react";
import { useAuth } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import * as api from "../spotify/endpoints";
import type { SpotifyImage } from "../spotify/types";

export type ArtSubject =
	| { kind: "track" | "album"; uri: string | null | undefined; image?: string | null }
	| { kind: "artist"; name: string; uri: string | null | undefined };

interface TrackEntry {
	/** Album cover links, small then large. Empty when the track has none. */
	img: string[];
	/** [artist id, artist name] for each artist on the track. */
	artists: [string, string][];
	/** Spotify album id. */
	album?: string;
	at: number;
}
interface ArtistEntry {
	img: string[];
	/** Spotify's genres for the artist (missing in entries saved by older versions). */
	genres?: string[];
	at: number;
}
interface Cache {
	v: 1;
	tracks: Record<string, TrackEntry>;
	artists: Record<string, ArtistEntry>;
	/** Lower-cased artist name -> artist id. */
	names: Record<string, string>;
}

const KEY = "ss.art";
const MAX_TRACKS = 5_000;
const MAX_ARTISTS = 3_000;
/** Look again after this long, in case a missing picture was added. */
const MISS_TTL = 7 * 86_400_000;
const CONCURRENCY = 3;

const norm = (s: string) => s.trim().toLowerCase();

/**
 * A table with no inherited keys. Keys are artist names and ids from Spotify or an import, and
 * on a plain object a name like "constructor" or "__proto__" would find Object's own members.
 */
const table = <T>(entries: [string, T][] = []): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, Object.fromEntries(entries));

function emptyCache(): Cache {
	return { v: 1, tracks: table(), artists: table(), names: table() };
}

type Loose = Record<string, unknown>;
/** The object-valued fields of `value`, if it is an object (at most `max` of them). */
const objectsIn = (value: unknown, max: number): [string, Loose][] =>
	value && typeof value === "object" && !Array.isArray(value)
		? Object.entries(value as Loose)
				.slice(0, max)
				.filter((e): e is [string, Loose] => Boolean(e[1]) && typeof e[1] === "object")
		: [];
const isText = (v: unknown, max = 1000): v is string => typeof v === "string" && v.length <= max;
/** Picture links: https only, as Spotify sends them. */
const links = (v: unknown): string[] | null => (Array.isArray(v) && v.length <= 4 && v.every((u) => isText(u, 2000) && u.startsWith("https://")) ? (v as string[]) : null);
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The saved cache. Storage can hold anything (other versions, edits): only well-formed entries are kept. */
function load(): Cache {
	let raw: Loose | null = null;
	try {
		raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Loose | null;
	} catch {
		/* unreadable: start again */
	}
	const cache = emptyCache();
	if (!raw || typeof raw !== "object" || raw.v !== 1) return cache;
	for (const [id, e] of objectsIn(raw.tracks, MAX_TRACKS * 2)) {
		const img = links(e.img);
		const at = time(e.at);
		if (!img || at === null || !Array.isArray(e.artists)) continue;
		const artists = e.artists.filter((a): a is [string, string] => Array.isArray(a) && a.length === 2 && isText(a[0], 64) && isText(a[1])).slice(0, 20);
		cache.tracks[id] = { img, artists, ...(isText(e.album, 64) ? { album: e.album } : {}), at };
	}
	for (const [id, e] of objectsIn(raw.artists, MAX_ARTISTS * 2)) {
		const img = links(e.img);
		const at = time(e.at);
		if (!img || at === null) continue;
		const genres = Array.isArray(e.genres) ? e.genres.filter((g): g is string => isText(g, 60)).slice(0, 12) : undefined;
		cache.artists[id] = { img, ...(genres ? { genres } : {}), at };
	}
	if (raw.names && typeof raw.names === "object") {
		for (const [name, id] of Object.entries(raw.names as Loose).slice(0, MAX_ARTISTS * 4)) if (isText(id, 64)) cache.names[name] = id;
	}
	return cache;
}

let cache: Cache = emptyCache();
let loaded = false;
let version = 0;
const listeners = new Set<() => void>();
/** Lookups that failed for a reason other than "not found" this session; not retried until restart. */
const failed = new Set<string>();
const queued = new Set<string>();
const queue: (() => Promise<void>)[] = [];
let running = 0;
let saveTimer = 0;

function ensureLoaded() {
	if (loaded) return;
	loaded = true;
	if (!isDemo()) cache = load();
}

function isDemo(): boolean {
	return useAuth.getState().status === "demo";
}

function changed() {
	version++;
	listeners.forEach((l) => l());
	// Demo pictures are generated, so there's nothing worth keeping.
	if (isDemo()) return;
	window.clearTimeout(saveTimer);
	saveTimer = window.setTimeout(save, 1_500);
}

function trim<T extends { at: number }>(record: Record<string, T>, max: number): Record<string, T> {
	const keys = Object.keys(record);
	if (keys.length <= max) return record;
	const keep = keys.sort((a, b) => record[b].at - record[a].at).slice(0, Math.floor(max * 0.8));
	return table(keep.map((k) => [k, record[k]]));
}

function save() {
	cache.tracks = trim(cache.tracks, MAX_TRACKS);
	cache.artists = trim(cache.artists, MAX_ARTISTS);
	try {
		localStorage.setItem(KEY, JSON.stringify(cache));
	} catch {
		/* storage full: the pictures are simply fetched again next time */
	}
}

/** A new session (sign-in, sign-out, demo): read the cache again for whoever is now using the app. */
export function resetArtSession(): void {
	window.clearTimeout(saveTimer);
	cache = emptyCache();
	loaded = false;
	failed.clear();
	version++;
	listeners.forEach((l) => l());
}

/** Forget every remembered picture (Settings → Clear cached Spotify data, sign-out). */
export function clearArtCache(): void {
	cache = emptyCache();
	failed.clear();
	try {
		localStorage.removeItem(KEY);
	} catch {
		/* ignore */
	}
	version++;
	listeners.forEach((l) => l());
}

const imageLinks = (images: SpotifyImage[]): string[] => {
	if (!images.length) return [];
	const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
	const small = sorted.find((i) => (i.width ?? 0) >= 160) ?? sorted[sorted.length - 1];
	const large = sorted[sorted.length - 1];
	return small.url === large.url ? [small.url] : [small.url, large.url];
};

const asImages = (links: string[]): SpotifyImage[] =>
	links.map((url, i) => ({
		url,
		width: i === 0 && links.length > 1 ? 300 : 640,
		height: i === 0 && links.length > 1 ? 300 : 640,
	}));

/** spotify:track:ID -> ID, or null for anything else (episodes, local files). */
export function trackIdOf(uri: string | null | undefined): string | null {
	const m = /^spotify:track:([A-Za-z0-9]{8,40})$/.exec(uri ?? "");
	return m ? m[1] : null;
}

function enqueue(key: string, job: () => Promise<void>) {
	if (queued.has(key) || failed.has(key)) return;
	queued.add(key);
	queue.push(async () => {
		try {
			await job();
		} catch (err) {
			if (!(err instanceof SpotifyError && (err.status === 404 || err.status === 400))) failed.add(key);
		} finally {
			queued.delete(key);
		}
	});
	pump();
}

function pump() {
	while (running < CONCURRENCY) {
		const job = queue.shift();
		if (!job) return;
		running++;
		void job().finally(() => {
			running--;
			pump();
		});
	}
}

function fresh(entry: { img: string[]; at: number } | undefined): boolean {
	return Boolean(entry && (entry.img.length || Date.now() - entry.at < MISS_TTL));
}

function requestTrack(id: string) {
	if (fresh(cache.tracks[id])) return;
	enqueue(`t:${id}`, async () => {
		try {
			const t = await api.getTrack(id);
			cache.tracks[id] = {
				img: t ? imageLinks(t.album.images) : [],
				artists: t ? t.artists.filter((a) => a.id).map((a) => [a.id, a.name]) : [],
				album: t?.album.id || undefined,
				at: Date.now(),
			};
			for (const a of t?.artists ?? []) if (a.id) cache.names[norm(a.name)] = a.id;
		} catch (err) {
			if (err instanceof SpotifyError && err.status === 404)
				cache.tracks[id] = { img: [], artists: [], at: Date.now() };
			throw err;
		} finally {
			changed();
		}
	});
}

function requestArtist(id: string, needGenres = false) {
	const known = cache.artists[id];
	if (fresh(known) && (!needGenres || known?.genres)) return;
	enqueue(`a:${id}`, async () => {
		try {
			const a = await api.getArtist(id);
			cache.artists[id] = { img: imageLinks(a.images), genres: a.genres.slice(0, 12).map((g) => g.slice(0, 60)), at: Date.now() };
		} catch (err) {
			if (err instanceof SpotifyError && err.status === 404) cache.artists[id] = { img: [], genres: [], at: Date.now() };
			throw err;
		} finally {
			changed();
		}
	});
}

/** What we know now, and what to fetch next to know more. */
function resolve(subject: ArtSubject): { images: SpotifyImage[] | undefined; next: (() => void) | null } {
	if (subject.kind !== "artist") {
		if (subject.image) return { images: [{ url: subject.image, width: 300, height: 300 }], next: null };
		const id = trackIdOf(subject.uri);
		if (!id) return { images: undefined, next: null };
		const t = cache.tracks[id];
		if (t?.img.length) return { images: asImages(t.img), next: null };
		return { images: undefined, next: fresh(t) ? null : () => requestTrack(id) };
	}
	const { id: artistId, next } = artistIdOf(subject.name, subject.uri);
	if (!artistId) return { images: undefined, next };
	const a = cache.artists[artistId];
	if (a?.img.length) return { images: asImages(a.img), next: null };
	return { images: undefined, next: fresh(a) ? null : () => requestArtist(artistId) };
}

/** The artist's Spotify id from the name, or the step needed to learn it (a track lookup). */
function artistIdOf(name: string, uri: string | null | undefined): { id: string | null; next: (() => void) | null } {
	const n = norm(name);
	const known = cache.names[n];
	if (known) return { id: known, next: null };
	const trackId = trackIdOf(uri);
	if (!trackId) return { id: null, next: null };
	const t = cache.tracks[trackId];
	if (!t) return { id: null, next: failed.has(`t:${trackId}`) ? null : () => requestTrack(trackId) };
	return { id: (t.artists.find(([, a]) => norm(a) === n) ?? t.artists[0])?.[0] ?? null, next: null };
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
const snapshot = () => version;

/**
 * Pictures for a song, album or artist from your history, fetched from Spotify when needed.
 * `undefined` while unknown (Artwork shows its placeholder).
 */
export function useArt(subject: ArtSubject | null): SpotifyImage[] | undefined {
	const status = useAuth((s) => s.status);
	const v = useSyncExternalStore(subscribe, snapshot, snapshot);
	const online = status === "signed-in" || status === "demo";
	ensureLoaded();
	const { images, next } = subject ? resolve(subject) : { images: undefined, next: null };
	const ask = online ? next : null;
	const key = subject
		? `${subject.kind}|${subject.kind === "artist" ? subject.name : ""}|${subject.uri ?? ""}|${subject.kind !== "artist" ? (subject.image ?? "") : ""}`
		: "";
	useEffect(() => {
		ask?.();
		// `ask` is recreated every render; the key and cache version say when it means something new.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, v, Boolean(ask)]);
	return images;
}

/** Spotify ids learned while fetching pictures, for links to artist and album pages. */
export function useKnownIds(
	uri: string | null | undefined,
	artistName?: string,
): { album: string | null; artist: string | null } {
	useSyncExternalStore(subscribe, snapshot, snapshot);
	ensureLoaded();
	const id = trackIdOf(uri);
	const t = id ? cache.tracks[id] : undefined;
	const name = artistName ? norm(artistName) : null;
	const artist =
		(name && cache.names[name]) ||
		(name ? t?.artists.find(([, n]) => norm(n) === name)?.[0] : t?.artists[0]?.[0]) ||
		null;
	return { album: t?.album ?? null, artist };
}

/**
 * Spotify's genres for artists in your history (fetched with their photo, a few at a time, and
 * remembered). `known` maps artist name to genres; `pending` counts artists still being looked
 * up. Pass `seed` with genres you already have (e.g. from your top artists) to skip lookups.
 */
export function useArtistGenres(
	artists: { name: string; uri: string | null }[],
	seed?: Map<string, string[]>,
): { known: Map<string, string[]>; pending: number } {
	const status = useAuth((s) => s.status);
	const v = useSyncExternalStore(subscribe, snapshot, snapshot);
	ensureLoaded();
	const online = status === "signed-in" || status === "demo";
	const known = new Map<string, string[]>();
	const steps: (() => void)[] = [];
	let pending = 0;
	for (const a of artists) {
		const seeded = seed?.get(norm(a.name));
		if (seeded) {
			known.set(a.name, seeded);
			continue;
		}
		const { id, next } = artistIdOf(a.name, a.uri);
		const entry = id ? cache.artists[id] : undefined;
		if (entry?.genres) {
			known.set(a.name, entry.genres);
			continue;
		}
		if (id) {
			if (!failed.has(`a:${id}`)) {
				pending++;
				steps.push(() => requestArtist(id, true));
			}
		} else if (next) {
			pending++;
			steps.push(next);
		}
	}
	const key = artists.map((a) => a.name).join("|");
	useEffect(() => {
		if (online) for (const step of steps) step();
		// `steps` is rebuilt every render; the artists and cache version say when to look again.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, v, online]);
	return { known, pending: online ? pending : 0 };
}
