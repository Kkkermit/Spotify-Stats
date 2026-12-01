/**
 * Local mock of the Spotify Web API used by demo mode (and the end-to-end tests).
 * Responses use Spotify's raw JSON shapes (2026 variants) so the real normalisers run.
 */
import { SpotifyError } from "../client";
import { randomString } from "../pkce";
import { demoCatalog, mulberry32 } from "./data";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mock raw Spotify JSON, read by the real normalisers
type Raw = any;

const latency = () => new Promise((r) => setTimeout(r, 60 + Math.random() * 140));

interface DemoPlayer {
	deviceId: string;
	isPlaying: boolean;
	positionMs: number;
	anchor: number;
	shuffle: boolean;
	repeat: "off" | "context" | "track";
	volume: number;
	contextUri: string | null;
	uris: string[];
	index: number;
	userQueue: string[];
}

const DEVICES = [
	{ id: "demo-desktop", name: "This PC (Spotify app)", type: "Computer", supports_volume: true },
	{ id: "demo-speaker", name: "Living Room Speaker", type: "Speaker", supports_volume: true },
	{ id: "demo-phone", name: "Pixel Phone", type: "Smartphone", supports_volume: false },
];

let player: DemoPlayer | null = null;

function trackById(id: string): Raw | undefined {
	return demoCatalog().tracks.find((t) => t.id === id);
}
function trackByUri(uri: string): Raw | undefined {
	return trackById(uri.split(":").pop() ?? "");
}

function initPlayer(): DemoPlayer {
	const cat = demoCatalog();
	const uris = cat.top.short_term.tracks.slice(0, 30).map((id) => `spotify:track:${id}`);
	return {
		deviceId: "demo-desktop",
		isPlaying: false,
		positionMs: 42_000,
		anchor: Date.now(),
		shuffle: false,
		repeat: "off",
		volume: 64,
		contextUri: cat.playlists[0].meta.uri,
		uris,
		index: 0,
		userQueue: [],
	};
}

function getPlayer(): DemoPlayer {
	player ??= initPlayer();
	advance(player);
	return player;
}

function currentTrack(p: DemoPlayer): Raw | undefined {
	return trackByUri(p.uris[p.index] ?? "");
}

function position(p: DemoPlayer): number {
	return p.positionMs + (p.isPlaying ? Date.now() - p.anchor : 0);
}

function setPosition(p: DemoPlayer, ms: number) {
	p.positionMs = Math.max(0, ms);
	p.anchor = Date.now();
}

function skip(p: DemoPlayer, dir: 1 | -1) {
	const queued = dir === 1 ? p.userQueue.shift() : undefined;
	if (queued) p.uris.splice(p.index + 1, 0, queued);
	let nextIndex = p.index + dir;
	if (p.shuffle && dir === 1 && p.uris.length > 2) {
		nextIndex = Math.floor(Math.random() * p.uris.length);
		if (nextIndex === p.index) nextIndex = (p.index + 1) % p.uris.length;
	}
	if (nextIndex >= p.uris.length) {
		nextIndex = 0;
		if (p.repeat === "off") p.isPlaying = false;
	}
	if (nextIndex < 0) nextIndex = 0;
	p.index = nextIndex;
	setPosition(p, 0);
}

function advance(p: DemoPlayer) {
	let guard = 0;
	for (;;) {
		const t = currentTrack(p);
		if (!t || !p.isPlaying || guard++ > 50) return;
		const pos = position(p);
		if (pos < t.duration_ms) return;
		const overflow = pos - t.duration_ms;
		if (p.repeat === "track") setPosition(p, overflow);
		else {
			skip(p, 1);
			setPosition(p, overflow);
		}
	}
}

function page(items: Raw[], path: URL, base: string, limit = 20) {
	const lim = Math.min(Number(path.searchParams.get("limit") ?? limit), 50);
	const offset = Number(path.searchParams.get("offset") ?? 0);
	const slice = items.slice(offset, offset + lim);
	const nextOffset = offset + lim;
	return {
		items: slice,
		total: items.length,
		limit: lim,
		offset,
		next: nextOffset < items.length ? `${base}?limit=${lim}&offset=${nextOffset}` : null,
	};
}

function stripAlbum(album: Raw) {
	const { _trackIds: _ignored, ...rest } = album;
	return rest;
}

function recentlyPlayed(limit: number) {
	const cat = demoCatalog();
	const rng = mulberry32(Math.floor(Date.now() / 3_600_000));
	const pool = cat.top.short_term.tracks.slice(0, 40).concat(cat.top.medium_term.tracks.slice(0, 20));
	let t = Date.now() - 4 * 60_000;
	const items: Raw[] = [];
	for (let i = 0; i < limit; i++) {
		const tr = trackById(pool[Math.floor(rng() * pool.length)]);
		if (!tr) continue;
		items.push({ track: tr, played_at: new Date(t).toISOString(), context: { type: "playlist", uri: cat.playlists[i % 5].meta.uri } });
		t -= tr.duration_ms + (rng() < 0.12 ? 60 * 60_000 * (1 + rng() * 10) : rng() * 20_000);
	}
	return { items, next: null, cursors: { after: String(Date.now()) } };
}

function notFound(): never {
	throw new SpotifyError("Not found", 404, "not_found");
}

const artistById = (id: string): Raw | undefined => demoCatalog().artists.find((a) => a.id === id);
const playlistById = (id: string) => demoCatalog().playlists.find((x) => x.meta.id === id) ?? notFound();

function demoGet(url: URL, path: string, seg: string[]): unknown {
	const cat = demoCatalog();
	if (path === "/me") return cat.user;
	if (path === "/me/top/tracks" || path === "/me/top/artists") {
		const range = (url.searchParams.get("time_range") ?? "medium_term") as keyof typeof cat.top;
		const limit = Number(url.searchParams.get("limit") ?? 20);
		if (path.endsWith("tracks")) return { items: cat.top[range].tracks.slice(0, limit).map(trackById) };
		return { items: cat.top[range].artists.slice(0, limit).map(artistById) };
	}
	if (path === "/me/player/recently-played") return recentlyPlayed(Number(url.searchParams.get("limit") ?? 20));
	if (path === "/me/playlists") return page(cat.playlists.map((p) => p.meta), url, "/me/playlists");
	if (seg[0] === "playlists" && seg.length === 2) return playlistById(seg[1]).meta;
	if (seg[0] === "playlists" && (seg[2] === "items" || seg[2] === "tracks")) {
		const p = playlistById(seg[1]);
		const items = p.trackIds.map((id, i) => ({
			added_at: p.addedAt[i],
			added_by: { id: p.meta.owner.id },
			item: trackById(id),
			track: trackById(id),
		}));
		return page(items, url, `/playlists/${seg[1]}/${seg[2]}`, 100);
	}
	if (path === "/me/tracks") return page(cat.saved.map((s) => ({ added_at: s.addedAt, track: trackById(s.trackId) })), url, "/me/tracks");
	if (path === "/me/albums") {
		const items = cat.savedAlbums.map((id, i) => ({
			added_at: new Date(Date.now() - i * 9 * 86_400_000).toISOString(),
			album: stripAlbum(cat.albums.find((a) => a.id === id)),
		}));
		return page(items, url, "/me/albums");
	}
	if (path === "/me/following") return { artists: { items: cat.followed.map(artistById), next: null, cursors: {} } };
	if (path === "/me/library/contains") return libraryUris(url).map(inLibrary);
	if (seg[0] === "tracks" && seg.length === 2) return trackById(seg[1]) ?? notFound();
	if (seg[0] === "artists" && seg.length === 2) return artistById(seg[1]) ?? notFound();
	if (seg[0] === "artists" && seg[2] === "albums") {
		const items = cat.albums.filter((a) => a.artists[0].id === seg[1]).map(stripAlbum);
		return { items, total: items.length, next: null };
	}
	if (seg[0] === "albums" && seg.length === 2) {
		const a = cat.albums.find((x) => x.id === seg[1]) ?? notFound();
		const tracks = (a._trackIds as string[]).map((id) => {
			const { album: _album, ...rest } = trackById(id);
			return rest;
		});
		return { ...stripAlbum(a), tracks: { items: tracks, total: tracks.length, next: null } };
	}
	if (path === "/search") {
		const q = (url.searchParams.get("q") ?? "").toLowerCase().trim();
		const match = (s: string) => s.toLowerCase().includes(q);
		return {
			tracks: { items: cat.tracks.filter((t) => match(t.name) || t.artists.some((a: Raw) => match(a.name))).slice(0, 10) },
			artists: { items: cat.artists.filter((a) => match(a.name) || a.genres.some(match)).slice(0, 10) },
			albums: { items: cat.albums.filter((a) => match(a.name)).slice(0, 10).map(stripAlbum) },
			playlists: { items: cat.playlists.filter((p) => match(p.meta.name)).map((p) => p.meta).slice(0, 10) },
		};
	}
	if (path === "/me/player") {
		const p = getPlayer();
		const t = currentTrack(p);
		const device = DEVICES.find((d) => d.id === p.deviceId) ?? DEVICES[0];
		return {
			device: { ...device, is_active: true, is_restricted: false, volume_percent: device.supports_volume ? p.volume : null },
			is_playing: p.isPlaying,
			progress_ms: Math.min(position(p), t?.duration_ms ?? 0),
			shuffle_state: p.shuffle,
			repeat_state: p.repeat,
			item: t,
			context: p.contextUri ? { type: p.contextUri.split(":")[1], uri: p.contextUri } : null,
			actions: { disallows: {} },
		};
	}
	if (path === "/me/player/devices") {
		const p = getPlayer();
		return { devices: DEVICES.map((d) => ({ ...d, is_active: d.id === p.deviceId, is_restricted: false, volume_percent: p.volume })) };
	}
	if (path === "/me/player/queue") {
		const p = getPlayer();
		const upcoming = [...p.userQueue, ...p.uris.slice(p.index + 1, p.index + 20)].map(trackByUri).filter(Boolean);
		return { currently_playing: currentTrack(p), queue: upcoming };
	}
	return notFound();
}

/** The track ids a context URI (playlist, album or artist) plays. */
function contextTrackIds(ctx: string): string[] {
	const cat = demoCatalog();
	const id = ctx.split(":").pop();
	if (ctx.includes(":playlist:")) return cat.playlists.find((x) => x.meta.id === id)?.trackIds ?? [];
	if (ctx.includes(":album:")) return cat.albums.find((x) => x.id === id)?._trackIds ?? [];
	if (ctx.includes(":artist:")) return cat.tracks.filter((t) => t.artists[0].id === id).map((t) => t.id);
	return [];
}

function startIndex(p: DemoPlayer, offset: Raw): number {
	return offset?.uri ? Math.max(0, p.uris.indexOf(offset.uri)) : Number(offset?.position ?? 0);
}

function play(p: DemoPlayer, b: Raw) {
	if (b.context_uri) {
		const ctx = String(b.context_uri);
		const ids = contextTrackIds(ctx);
		if (ids.length) {
			p.uris = ids.map((x) => `spotify:track:${x}`);
			p.contextUri = ctx;
			p.index = startIndex(p, b.offset);
			if (p.shuffle && !b.offset) p.index = Math.floor(Math.random() * p.uris.length);
			setPosition(p, Number(b.position_ms ?? 0));
		}
	} else if (Array.isArray(b.uris) && b.uris.length) {
		p.uris = b.uris;
		p.contextUri = null;
		p.index = startIndex(p, b.offset);
		setPosition(p, Number(b.position_ms ?? 0));
	} else {
		setPosition(p, position(p));
	}
	p.isPlaying = true;
	p.anchor = Date.now();
}

/** Player commands. Unknown paths are a 404, as on the real API. */
function demoCommand(url: URL, path: string, b: Raw): void {
	const p = getPlayer();
	const deviceId = url.searchParams.get("device_id");
	if (deviceId) p.deviceId = deviceId;
	switch (path) {
		case "/me/player/play":
			return play(p, b);
		case "/me/player/pause":
			setPosition(p, position(p));
			p.isPlaying = false;
			return;
		case "/me/player/next":
			return skip(p, 1);
		case "/me/player/previous":
			if (position(p) > 3000) setPosition(p, 0);
			else skip(p, -1);
			return;
		case "/me/player/seek":
			return setPosition(p, Number(url.searchParams.get("position_ms") ?? 0));
		case "/me/player/shuffle":
			p.shuffle = url.searchParams.get("state") === "true";
			return;
		case "/me/player/repeat": {
			const s = url.searchParams.get("state");
			p.repeat = s === "track" || s === "context" ? s : "off";
			return;
		}
		case "/me/player/volume":
			p.volume = Number(url.searchParams.get("volume_percent") ?? p.volume);
			return;
		case "/me/player/queue": {
			const uri = url.searchParams.get("uri");
			if (uri) p.userQueue.push(uri);
			return;
		}
		case "/me/player": {
			const id = b.device_ids?.[0];
			if (id) p.deviceId = id;
			if (b.play) {
				setPosition(p, position(p));
				p.isPlaying = true;
			}
			return;
		}
		default:
			notFound();
	}
}

/** The `uris` of a library request, held to Spotify's limit of 40. */
function libraryUris(url: URL): string[] {
	const uris = (url.searchParams.get("uris") ?? "").split(",").filter(Boolean);
	if (!uris.length) throw new SpotifyError("Missing required field: uris", 400, "server");
	if (uris.length > 40) throw new SpotifyError("Too many ids requested", 400, "server");
	return uris;
}

/** A library URI as [kind, id] when it names a song or album of the catalogue. */
function libraryItem(uri: string): ["track" | "album", string] | null {
	const m = /^spotify:(track|album):([A-Za-z0-9]+)$/.exec(uri);
	if (!m) return null;
	const [, kind, id] = m;
	if (kind === "track") return trackById(id) ? ["track", id] : null;
	return demoCatalog().albums.some((a) => a.id === id) ? ["album", id] : null;
}

function inLibrary(uri: string): boolean {
	const cat = demoCatalog();
	const item = libraryItem(uri);
	if (!item) return false;
	return item[0] === "track" ? cat.saved.some((s) => s.trackId === item[1]) : cat.savedAlbums.includes(item[1]);
}

/** Liked Songs and saved albums, kept until the page reloads: newest first, as Spotify lists them. */
function libraryWrite(url: URL, save: boolean): void {
	const cat = demoCatalog();
	for (const uri of libraryUris(url)) {
		const item = libraryItem(uri);
		if (!item) continue;
		const [kind, id] = item;
		if (kind === "track") {
			cat.saved = cat.saved.filter((s) => s.trackId !== id);
			if (save) cat.saved.unshift({ trackId: id, addedAt: new Date().toISOString() });
		} else {
			cat.savedAlbums = cat.savedAlbums.filter((a) => a !== id);
			if (save) cat.savedAlbums.unshift(id);
		}
	}
}

/** Instant playlists: a new private playlist owned by the demo listener, first in the library. */
function createDemoPlaylist(b: Raw): Raw {
	const cat = demoCatalog();
	const id = `demo${randomString(10, "0123456789abcdefghijklmnopqrstuvwxyz")}`;
	const meta = {
		id,
		type: "playlist",
		name: typeof b.name === "string" && b.name.trim() ? b.name.slice(0, 100) : "New playlist",
		description: typeof b.description === "string" ? b.description.slice(0, 300) : "",
		collaborative: false,
		public: false,
		uri: `spotify:playlist:${id}`,
		snapshot_id: id,
		images: [],
		owner: { id: cat.user.id, display_name: cat.user.display_name, type: "user" },
		external_urls: { spotify: `https://open.spotify.com/playlist/${id}` },
		items: { total: 0 },
	};
	cat.playlists.unshift({ meta, trackIds: [], addedAt: [] });
	return meta;
}

function addDemoItems(id: string, b: Raw): Raw {
	const p = playlistById(id);
	// As on Spotify: only your own playlists, and collaborative ones, take new songs.
	if (p.meta.owner.id !== demoCatalog().user.id && !p.meta.collaborative) throw new SpotifyError("You cannot add items to a playlist you don't own.", 403, "forbidden");
	const uris: unknown[] = Array.isArray(b.uris) ? b.uris : [];
	const now = new Date().toISOString();
	for (const uri of uris.slice(0, 100)) {
		const trackId = typeof uri === "string" ? /^spotify:track:([A-Za-z0-9]+)$/.exec(uri)?.[1] : undefined;
		if (!trackId || !trackById(trackId)) continue;
		p.trackIds.push(trackId);
		p.addedAt.push(now);
	}
	p.meta.items = { total: p.trackIds.length };
	// Its cover becomes the first song's artwork, as Spotify does.
	if (!p.meta.images.length && p.trackIds.length) p.meta.images = trackById(p.trackIds[0])?.album?.images ?? [];
	return { snapshot_id: `${id}-${p.trackIds.length}` };
}

export async function demoRequest<T>(fullPath: string, method: string, body?: unknown): Promise<T> {
	await latency();
	const url = new URL(fullPath, "https://demo.local/v1");
	const path = url.pathname.replace(/^\/v1/, "");
	const seg = path.split("/").filter(Boolean);
	if (method === "GET") return demoGet(url, path, seg) as T;
	const b: Raw = body ?? {};
	if (method === "POST" && path === "/me/playlists") return createDemoPlaylist(b) as T;
	if (method === "POST" && seg[0] === "playlists" && seg.length === 3 && (seg[2] === "items" || seg[2] === "tracks")) return addDemoItems(seg[1], b) as T;
	if ((method === "PUT" || method === "DELETE") && path === "/me/library") return libraryWrite(url, method === "PUT") as T;
	demoCommand(url, path, b);
	return undefined as T;
}

/** Test helper: reset the simulated player. */
export function resetDemoPlayer(): void {
	player = null;
}
