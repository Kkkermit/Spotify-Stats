import { collectPages, spotify, SpotifyError } from "./client";
import * as N from "./normalize";
import type {
	Album,
	AlbumRef,
	Artist,
	Device,
	PlaybackState,
	Playlist,
	PlaylistItem,
	Queue,
	RecentPlay,
	RepeatState,
	SavedAlbum,
	SavedTrack,
	SearchResults,
	TimeRange,
	Track,
	User,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw Spotify JSON; the normalisers check every field
type Raw = any;

const compact = <T>(arr: (T | null | undefined)[]): T[] => arr.filter((x): x is T => x != null);

export async function getMe(): Promise<User> {
	return N.user(await spotify("/me"));
}

export async function getTopTracks(range: TimeRange): Promise<Track[]> {
	const data = await spotify<Raw>("/me/top/tracks", { query: { time_range: range, limit: 50 } });
	return compact((data?.items ?? []).map((t: Raw) => N.track(t)));
}

export async function getTopArtists(range: TimeRange): Promise<Artist[]> {
	const data = await spotify<Raw>("/me/top/artists", { query: { time_range: range, limit: 50 } });
	return (data?.items ?? []).map(N.artist);
}

export async function getRecentlyPlayed(): Promise<RecentPlay[]> {
	const data = await spotify<Raw>("/me/player/recently-played", { query: { limit: 50 } });
	return compact((data?.items ?? []).map(N.recentPlay));
}

export async function getMyPlaylists(): Promise<Playlist[]> {
	const { items } = await collectPages<Raw>("/me/playlists?limit=50", { max: 2000 });
	return items.filter(Boolean).map(N.playlist);
}

export async function getPlaylist(id: string): Promise<Playlist> {
	return N.playlist(await spotify(`/playlists/${encodeURIComponent(id)}`));
}

/**
 * All items of a playlist. Uses the 2026 `/items` endpoint and falls back to the legacy
 * `/tracks` path for apps that still have it.
 */
export async function getPlaylistItems(
	id: string,
	options: { signal?: AbortSignal; onProgress?: (loaded: number, total: number | null) => void; max?: number } = {},
): Promise<PlaylistItem[]> {
	const safeId = encodeURIComponent(id);
	const run = (path: string) =>
		collectPages<Raw>(`${path}?limit=50&additional_types=track,episode`, {
			signal: options.signal,
			max: options.max ?? 10_000,
			onPage: options.onProgress,
		});
	const { items } = await run(`/playlists/${safeId}/items`).catch((err: unknown) => {
		if (err instanceof SpotifyError && err.status === 404) return run(`/playlists/${safeId}/tracks`);
		throw err;
	});
	return compact(items.map(N.playlistItem));
}

/**
 * A new private playlist in the user's account. The 2026 API creates it at `/me/playlists`; apps
 * that still have the legacy per-user path get that instead.
 */
export async function createPlaylist(name: string, description: string, userId: string): Promise<Playlist> {
	const body = { name, description, public: false };
	const raw = await spotify<Raw>("/me/playlists", { method: "POST", body }).catch((err: unknown) => {
		if (err instanceof SpotifyError && (err.status === 404 || err.status === 405)) {
			return spotify<Raw>(`/users/${encodeURIComponent(userId)}/playlists`, { method: "POST", body });
		}
		throw err;
	});
	return N.playlist(raw);
}

/** Add tracks to a playlist in order, 100 per request (Spotify's limit), `/items` or the legacy `/tracks`. */
export async function addPlaylistItems(id: string, uris: string[]): Promise<void> {
	const safeId = encodeURIComponent(id);
	let path = `/playlists/${safeId}/items`;
	for (let i = 0; i < uris.length; i += 100) {
		const body = { uris: uris.slice(i, i + 100) };
		await spotify(path, { method: "POST", body }).catch((err: unknown) => {
			if (i === 0 && err instanceof SpotifyError && err.status === 404) {
				path = `/playlists/${safeId}/tracks`;
				return spotify(path, { method: "POST", body });
			}
			throw err;
		});
	}
}

/** Spotify's limit on URIs per library request (save, remove, check). */
export const LIBRARY_BATCH = 40;

function batches<T>(items: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

/**
 * Save songs (or albums, shows...) to the user's library by URI: a song goes to Liked Songs.
 * Since February 2026 one endpoint takes every kind of item, as a comma-separated `uris` query
 * parameter of at most 40; Development Mode apps no longer have `PUT /me/tracks`, and every app
 * has the new one, so there is no fallback.
 */
export async function saveToLibrary(uris: string[]): Promise<void> {
	for (const batch of batches(uris, LIBRARY_BATCH)) await spotify("/me/library", { method: "PUT", query: { uris: batch.join(",") } });
}

/** Remove items from the user's library by URI (the counterpart of `saveToLibrary`). */
export async function removeFromLibrary(uris: string[]): Promise<void> {
	for (const batch of batches(uris, LIBRARY_BATCH)) await spotify("/me/library", { method: "DELETE", query: { uris: batch.join(",") } });
}

/** Whether each URI is in the user's library (for a song: in Liked Songs), in the same order. */
export async function libraryContains(uris: string[]): Promise<boolean[]> {
	const out: boolean[] = [];
	for (const batch of batches(uris, LIBRARY_BATCH)) {
		const answer = await spotify<unknown>("/me/library/contains", { query: { uris: batch.join(",") } });
		// One boolean per URI. Anything else is no answer at all: guessing "not saved" would offer
		// to save a song that may already be there.
		if (!Array.isArray(answer) || answer.length !== batch.length) throw new Error("Spotify sent an unexpected answer about your library.");
		out.push(...answer.map((saved) => saved === true));
	}
	return out;
}

export async function getSavedTracks(
	options: { max?: number; onProgress?: (loaded: number, total: number | null) => void } = {},
): Promise<{ items: SavedTrack[]; total: number | null }> {
	const { items, total } = await collectPages<Raw>("/me/tracks?limit=50", { max: options.max ?? 10_000, onPage: options.onProgress });
	return {
		items: compact(
			items.map((raw: Raw) => {
				const t = N.track(raw?.track);
				return t ? { addedAt: String(raw.added_at ?? ""), track: t } : null;
			}),
		),
		total,
	};
}

export async function getSavedAlbums(): Promise<SavedAlbum[]> {
	const { items } = await collectPages<Raw>("/me/albums?limit=50", { max: 1000 });
	return items.filter((r: Raw) => r?.album).map((r: Raw) => ({ addedAt: String(r.added_at ?? ""), album: N.albumRef(r.album) }));
}

export async function getFollowedArtists(): Promise<Artist[]> {
	const out: Artist[] = [];
	let after: string | undefined;
	for (let i = 0; i < 20; i++) {
		const data = await spotify<Raw>("/me/following", { query: { type: "artist", limit: 50, after } });
		const page = data?.artists;
		if (!page?.items?.length) break;
		out.push(...page.items.map(N.artist));
		after = page.cursors?.after;
		if (!after || !page.next) break;
	}
	return out;
}

export async function getTrack(id: string): Promise<Track | null> {
	return N.track(await spotify(`/tracks/${encodeURIComponent(id)}`));
}

export async function getArtist(id: string): Promise<Artist> {
	return N.artist(await spotify(`/artists/${encodeURIComponent(id)}`));
}

export async function getArtistAlbums(id: string): Promise<AlbumRef[]> {
	const base = `/artists/${encodeURIComponent(id)}/albums?include_groups=album,single`;
	// Development Mode caps this endpoint's page size (20 is refused with "Invalid limit"), so
	// page through in tens, and in fives if even that is refused.
	for (const limit of [10, 5]) {
		try {
			const { items } = await collectPages<Raw>(`${base}&limit=${limit}`, { max: 50 });
			const albums = new Map<string, AlbumRef>();
			for (const album of items.map(N.albumRef)) if (album.id && !albums.has(album.id)) albums.set(album.id, album);
			return [...albums.values()];
		} catch (err) {
			if (!(err instanceof SpotifyError && err.status === 400 && /limit/i.test(err.message))) throw err;
		}
	}
	return [];
}

export async function getAlbum(id: string): Promise<Album> {
	return N.album(await spotify(`/albums/${encodeURIComponent(id)}`));
}

export async function search(q: string, signal?: AbortSignal): Promise<SearchResults> {
	// Development Mode apps are capped at 10 results per type.
	const data = await spotify<Raw>("/search", { query: { q, type: "track,artist,album,playlist", limit: 10 }, signal });
	return {
		tracks: compact((data?.tracks?.items ?? []).map((t: Raw) => N.track(t))),
		artists: (data?.artists?.items ?? []).filter(Boolean).map(N.artist),
		albums: (data?.albums?.items ?? []).filter(Boolean).map(N.albumRef),
		playlists: (data?.playlists?.items ?? []).filter(Boolean).map(N.playlist),
	};
}

export async function getPlaybackState(): Promise<PlaybackState | null> {
	const data = await spotify<Raw>("/me/player", { query: { additional_types: "track,episode" } });
	return data ? N.playbackState(data) : null;
}

export async function getDevices(): Promise<Device[]> {
	const data = await spotify<Raw>("/me/player/devices");
	return (data?.devices ?? []).map(N.device);
}

export async function getQueue(): Promise<Queue> {
	return N.queue(await spotify("/me/player/queue"));
}

export interface PlayRequest {
	deviceId?: string | null;
	contextUri?: string;
	uris?: string[];
	offset?: { uri: string } | { position: number };
	positionMs?: number;
}

export async function play(req: PlayRequest = {}): Promise<void> {
	const body: Record<string, unknown> = {};
	if (req.contextUri) body.context_uri = req.contextUri;
	if (req.uris) body.uris = req.uris.slice(0, 100);
	if (req.offset) body.offset = req.offset;
	if (req.positionMs !== undefined) body.position_ms = req.positionMs;
	await spotify("/me/player/play", {
		method: "PUT",
		query: { device_id: req.deviceId ?? undefined },
		body: Object.keys(body).length ? body : undefined,
	});
}

export const pause = (deviceId?: string | null) =>
	spotify("/me/player/pause", { method: "PUT", query: { device_id: deviceId ?? undefined } });
export const next = (deviceId?: string | null) =>
	spotify("/me/player/next", { method: "POST", query: { device_id: deviceId ?? undefined } });
export const previous = (deviceId?: string | null) =>
	spotify("/me/player/previous", { method: "POST", query: { device_id: deviceId ?? undefined } });
export const seek = (positionMs: number) =>
	spotify("/me/player/seek", { method: "PUT", query: { position_ms: Math.max(0, Math.round(positionMs)) } });
export const setShuffle = (state: boolean) => spotify("/me/player/shuffle", { method: "PUT", query: { state } });
export const setRepeat = (state: RepeatState) => spotify("/me/player/repeat", { method: "PUT", query: { state } });
export const setVolume = (percent: number) =>
	spotify("/me/player/volume", { method: "PUT", query: { volume_percent: Math.round(Math.min(100, Math.max(0, percent))) } });
export const transferPlayback = (deviceId: string, playNow = false) =>
	spotify("/me/player", { method: "PUT", body: { device_ids: [deviceId], play: playNow } });
export const addToQueue = (uri: string) => spotify("/me/player/queue", { method: "POST", query: { uri } });
