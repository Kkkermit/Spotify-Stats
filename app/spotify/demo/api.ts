/**
 * Local mock of the Spotify Web API used by demo mode (and the end-to-end tests).
 * Responses use Spotify's raw JSON shapes (2026 variants) so the real normalisers run.
 */
import { SpotifyError } from "../client";
import { demoCatalog, mulberry32 } from "./data";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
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
	if (dir === 1 && p.userQueue.length) {
		const uri = p.userQueue.shift()!;
		p.uris.splice(p.index + 1, 0, uri);
	}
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

export async function demoRequest<T>(fullPath: string, method: string, body?: unknown): Promise<T> {
	await latency();
	const url = new URL(fullPath, "https://demo.local/v1");
	const path = url.pathname.replace(/^\/v1/, "");
	const cat = demoCatalog();
	const seg = path.split("/").filter(Boolean);
	const b = (body ?? {}) as Raw;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const out = (v: any) => v as T;

	if (method === "GET") {
		if (path === "/me") return out(cat.user);
		if (path === "/me/top/tracks" || path === "/me/top/artists") {
			const range = (url.searchParams.get("time_range") ?? "medium_term") as keyof typeof cat.top;
			const limit = Number(url.searchParams.get("limit") ?? 20);
			if (path.endsWith("tracks")) return out({ items: cat.top[range].tracks.slice(0, limit).map(trackById) });
			return out({ items: cat.top[range].artists.slice(0, limit).map((id) => cat.artists.find((a) => a.id === id)) });
		}
		if (path === "/me/player/recently-played") return out(recentlyPlayed(Number(url.searchParams.get("limit") ?? 20)));
		if (path === "/me/playlists") return out(page(cat.playlists.map((p) => p.meta), url, "/me/playlists"));
		if (seg[0] === "playlists" && seg.length === 2) {
			const p = cat.playlists.find((x) => x.meta.id === seg[1]) ?? notFound();
			return out(p.meta);
		}
		if (seg[0] === "playlists" && (seg[2] === "items" || seg[2] === "tracks")) {
			const p = cat.playlists.find((x) => x.meta.id === seg[1]) ?? notFound();
			const items = p.trackIds.map((id, i) => ({
				added_at: p.addedAt[i],
				added_by: { id: p.meta.owner.id },
				item: trackById(id),
				track: trackById(id),
			}));
			return out(page(items, url, `/playlists/${seg[1]}/${seg[2]}`, 100));
		}
		if (path === "/me/tracks") {
			return out(page(cat.saved.map((s) => ({ added_at: s.addedAt, track: trackById(s.trackId) })), url, "/me/tracks"));
		}
		if (path === "/me/albums") {
			const items = cat.savedAlbums.map((id, i) => ({
				added_at: new Date(Date.now() - i * 9 * 86_400_000).toISOString(),
				album: stripAlbum(cat.albums.find((a) => a.id === id)),
			}));
			return out(page(items, url, "/me/albums"));
		}
		if (path === "/me/following") {
			return out({ artists: { items: cat.followed.map((id) => cat.artists.find((a) => a.id === id)), next: null, cursors: {} } });
		}
		if (seg[0] === "tracks" && seg.length === 2) return out(trackById(seg[1]) ?? notFound());
		if (seg[0] === "artists" && seg.length === 2) return out(cat.artists.find((a) => a.id === seg[1]) ?? notFound());
		if (seg[0] === "artists" && seg[2] === "albums") {
			const items = cat.albums.filter((a) => a.artists[0].id === seg[1]).map(stripAlbum);
			return out({ items, total: items.length, next: null });
		}
		if (seg[0] === "albums" && seg.length === 2) {
			const a = cat.albums.find((x) => x.id === seg[1]) ?? notFound();
			const tracks = (a._trackIds as string[]).map((id) => {
				const { album: _album, ...rest } = trackById(id);
				return rest;
			});
			return out({ ...stripAlbum(a), tracks: { items: tracks, total: tracks.length, next: null } });
		}
		if (path === "/search") {
			const q = (url.searchParams.get("q") ?? "").toLowerCase().trim();
			const match = (s: string) => s.toLowerCase().includes(q);
			return out({
				tracks: { items: cat.tracks.filter((t) => match(t.name) || t.artists.some((a: Raw) => match(a.name))).slice(0, 10) },
				artists: { items: cat.artists.filter((a) => match(a.name) || a.genres.some(match)).slice(0, 10) },
				albums: { items: cat.albums.filter((a) => match(a.name)).slice(0, 10).map(stripAlbum) },
				playlists: { items: cat.playlists.filter((p) => match(p.meta.name)).map((p) => p.meta).slice(0, 10) },
			});
		}
		if (path === "/me/player") {
			const p = getPlayer();
			const t = currentTrack(p);
			const device = DEVICES.find((d) => d.id === p.deviceId)!;
			return out({
				device: { ...device, is_active: true, is_restricted: false, volume_percent: device.supports_volume ? p.volume : null },
				is_playing: p.isPlaying,
				progress_ms: Math.min(position(p), t?.duration_ms ?? 0),
				shuffle_state: p.shuffle,
				repeat_state: p.repeat,
				item: t,
				context: p.contextUri ? { type: p.contextUri.split(":")[1], uri: p.contextUri } : null,
				actions: { disallows: {} },
			});
		}
		if (path === "/me/player/devices") {
			const p = getPlayer();
			return out({ devices: DEVICES.map((d) => ({ ...d, is_active: d.id === p.deviceId, is_restricted: false, volume_percent: p.volume })) });
		}
		if (path === "/me/player/queue") {
			const p = getPlayer();
			const upcoming = [...p.userQueue, ...p.uris.slice(p.index + 1, p.index + 20)].map(trackByUri).filter(Boolean);
			return out({ currently_playing: currentTrack(p), queue: upcoming });
		}
		return notFound();
	}

	// Mutations: player
	const p = getPlayer();
	const deviceId = url.searchParams.get("device_id");
	if (deviceId) p.deviceId = deviceId;
	if (path === "/me/player/play") {
		if (b.context_uri) {
			const ctx = String(b.context_uri);
			const id = ctx.split(":").pop();
			let ids: string[] = [];
			if (ctx.includes(":playlist:")) ids = cat.playlists.find((x) => x.meta.id === id)?.trackIds ?? [];
			else if (ctx.includes(":album:")) ids = cat.albums.find((x) => x.id === id)?._trackIds ?? [];
			else if (ctx.includes(":artist:")) ids = cat.tracks.filter((t) => t.artists[0].id === id).map((t) => t.id);
			if (ids.length) {
				p.uris = ids.map((x) => `spotify:track:${x}`);
				p.contextUri = ctx;
				const off = b.offset;
				p.index = off?.uri ? Math.max(0, p.uris.indexOf(off.uri)) : Number(off?.position ?? 0);
				if (p.shuffle && !off) p.index = Math.floor(Math.random() * p.uris.length);
				setPosition(p, Number(b.position_ms ?? 0));
			}
		} else if (Array.isArray(b.uris) && b.uris.length) {
			p.uris = b.uris;
			p.contextUri = null;
			const off = b.offset;
			p.index = off?.uri ? Math.max(0, p.uris.indexOf(off.uri)) : Number(off?.position ?? 0);
			setPosition(p, Number(b.position_ms ?? 0));
		} else {
			setPosition(p, position(p));
		}
		p.isPlaying = true;
		p.anchor = Date.now();
		return out(undefined);
	}
	if (path === "/me/player/pause") {
		setPosition(p, position(p));
		p.isPlaying = false;
		return out(undefined);
	}
	if (path === "/me/player/next") {
		skip(p, 1);
		return out(undefined);
	}
	if (path === "/me/player/previous") {
		if (position(p) > 3000) setPosition(p, 0);
		else skip(p, -1);
		return out(undefined);
	}
	if (path === "/me/player/seek") {
		setPosition(p, Number(url.searchParams.get("position_ms") ?? 0));
		return out(undefined);
	}
	if (path === "/me/player/shuffle") {
		p.shuffle = url.searchParams.get("state") === "true";
		return out(undefined);
	}
	if (path === "/me/player/repeat") {
		const s = url.searchParams.get("state");
		p.repeat = s === "track" || s === "context" ? s : "off";
		return out(undefined);
	}
	if (path === "/me/player/volume") {
		p.volume = Number(url.searchParams.get("volume_percent") ?? p.volume);
		return out(undefined);
	}
	if (path === "/me/player/queue") {
		const uri = url.searchParams.get("uri");
		if (uri) p.userQueue.push(uri);
		return out(undefined);
	}
	if (path === "/me/player") {
		const id = b.device_ids?.[0];
		if (id) p.deviceId = id;
		if (b.play) {
			setPosition(p, position(p));
			p.isPlaying = true;
		}
		return out(undefined);
	}
	return notFound();
}

/** Test helper: reset the simulated player. */
export function resetDemoPlayer(): void {
	player = null;
}
