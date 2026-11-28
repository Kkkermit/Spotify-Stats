/**
 * Raw Spotify JSON -> domain types. Written defensively: any field may be absent, and both
 * the pre- and post-February-2026 playlist shapes are accepted
 * (playlist.tracks -> playlist.items, playlistItem.track -> playlistItem.item).
 */
import type {
	AlbumRef,
	Album,
	Artist,
	ArtistRef,
	Device,
	PlaybackState,
	Playlist,
	PlaylistItem,
	Queue,
	RecentPlay,
	RepeatState,
	SpotifyImage,
	Track,
	User,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function images(raw: Raw): SpotifyImage[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((img: Raw) => img && typeof img.url === "string")
		.map((img: Raw) => ({ url: img.url, width: num(img.width), height: num(img.height) }));
}

export function artistRef(raw: Raw): ArtistRef {
	return { id: str(raw?.id), name: str(raw?.name, "Unknown artist"), uri: str(raw?.uri) };
}

export function artist(raw: Raw): Artist {
	return {
		...artistRef(raw),
		images: images(raw?.images),
		genres: Array.isArray(raw?.genres) ? raw.genres.filter((g: unknown) => typeof g === "string") : [],
		followers: num(raw?.followers?.total),
		popularity: num(raw?.popularity),
		url: str(raw?.external_urls?.spotify, raw?.id ? `https://open.spotify.com/artist/${raw.id}` : ""),
	};
}

export function releaseYear(date: unknown): number | null {
	if (typeof date !== "string" || date.length < 4) return null;
	const year = Number.parseInt(date.slice(0, 4), 10);
	return Number.isFinite(year) && year > 1800 ? year : null;
}

export function albumRef(raw: Raw): AlbumRef {
	return {
		id: str(raw?.id),
		name: str(raw?.name, "Unknown album"),
		uri: str(raw?.uri),
		images: images(raw?.images),
		albumType: str(raw?.album_type, "album"),
		releaseDate: typeof raw?.release_date === "string" ? raw.release_date : null,
		releaseYear: releaseYear(raw?.release_date),
		artists: Array.isArray(raw?.artists) ? raw.artists.map(artistRef) : [],
		totalTracks: num(raw?.total_tracks),
		url: str(raw?.external_urls?.spotify, raw?.id ? `https://open.spotify.com/album/${raw.id}` : ""),
	};
}

/** Track or podcast episode -> Track. Returns null for unusable entries (deleted tracks). */
export function track(raw: Raw, albumFallback?: AlbumRef): Track | null {
	if (!raw || typeof raw !== "object") return null;
	if (raw.type === "episode") {
		const show = raw.show ?? {};
		return {
			id: str(raw.id),
			kind: "episode",
			name: str(raw.name, "Untitled episode"),
			uri: str(raw.uri),
			durationMs: num(raw.duration_ms) ?? 0,
			explicit: Boolean(raw.explicit),
			popularity: null,
			previewUrl: typeof raw.audio_preview_url === "string" ? raw.audio_preview_url : null,
			artists: [{ id: str(show.id), name: str(show.name, "Podcast"), uri: str(show.uri) }],
			album: {
				id: str(show.id),
				name: str(show.name, "Podcast"),
				uri: str(show.uri),
				images: images(raw.images?.length ? raw.images : show.images),
				albumType: "show",
				releaseDate: typeof raw.release_date === "string" ? raw.release_date : null,
				releaseYear: releaseYear(raw.release_date),
				artists: [],
				totalTracks: null,
				url: str(show.external_urls?.spotify),
			},
			trackNumber: null,
			isLocal: false,
			url: str(raw.external_urls?.spotify),
		};
	}
	if (!raw.name && !raw.id) return null;
	const isLocal = Boolean(raw.is_local);
	return {
		id: str(raw.id, isLocal ? `local:${str(raw.uri)}` : ""),
		kind: "track",
		name: str(raw.name, "Unknown track"),
		uri: str(raw.uri),
		durationMs: num(raw.duration_ms) ?? 0,
		explicit: Boolean(raw.explicit),
		popularity: num(raw.popularity),
		previewUrl: typeof raw.preview_url === "string" ? raw.preview_url : null,
		artists: Array.isArray(raw.artists) ? raw.artists.map(artistRef) : [],
		album: raw.album ? albumRef(raw.album) : (albumFallback ?? albumRef({})),
		trackNumber: num(raw.track_number),
		isLocal,
		url: str(raw.external_urls?.spotify, raw.id ? `https://open.spotify.com/track/${raw.id}` : ""),
	};
}

export function album(raw: Raw): Album {
	const ref = albumRef(raw);
	const tracks: Track[] = Array.isArray(raw?.tracks?.items)
		? raw.tracks.items.map((t: Raw) => track(t, ref)).filter(Boolean)
		: [];
	return { ...ref, label: typeof raw?.label === "string" ? raw.label : null, popularity: num(raw?.popularity), tracks };
}

export function user(raw: Raw): User {
	return {
		id: str(raw?.id),
		displayName: str(raw?.display_name) || str(raw?.id, "Listener"),
		images: images(raw?.images),
		followers: num(raw?.followers?.total),
		product: typeof raw?.product === "string" ? raw.product : null,
		country: typeof raw?.country === "string" ? raw.country : null,
		url: str(raw?.external_urls?.spotify),
	};
}

export function playlist(raw: Raw): Playlist {
	// Feb 2026: `tracks` renamed to `items` on playlist objects. Accept both.
	const container = raw?.items && !Array.isArray(raw.items) ? raw.items : raw?.tracks;
	return {
		id: str(raw?.id),
		name: str(raw?.name, "Untitled playlist"),
		description: decodeEntities(str(raw?.description)),
		images: images(raw?.images),
		owner: { id: str(raw?.owner?.id), name: str(raw?.owner?.display_name) || str(raw?.owner?.id, "Unknown") },
		public: typeof raw?.public === "boolean" ? raw.public : null,
		collaborative: Boolean(raw?.collaborative),
		trackCount: num(container?.total),
		uri: str(raw?.uri),
		url: str(raw?.external_urls?.spotify, raw?.id ? `https://open.spotify.com/playlist/${raw.id}` : ""),
		snapshotId: str(raw?.snapshot_id),
	};
}

export function playlistItem(raw: Raw): PlaylistItem | null {
	// Feb 2026: playlist item `track` renamed to `item` (track kept as a deprecated alias).
	const t = track(raw?.item ?? raw?.track);
	if (!t) return null;
	return {
		addedAt: typeof raw?.added_at === "string" ? raw.added_at : null,
		addedBy: typeof raw?.added_by?.id === "string" ? raw.added_by.id : null,
		track: t,
	};
}

export function recentPlay(raw: Raw): RecentPlay | null {
	const t = track(raw?.track);
	if (!t || typeof raw?.played_at !== "string") return null;
	return {
		playedAt: raw.played_at,
		track: t,
		context: raw.context?.uri ? { type: str(raw.context.type), uri: str(raw.context.uri) } : null,
	};
}

export function device(raw: Raw): Device {
	return {
		id: typeof raw?.id === "string" ? raw.id : null,
		name: str(raw?.name, "Unknown device"),
		type: str(raw?.type, "Unknown"),
		isActive: Boolean(raw?.is_active),
		isRestricted: Boolean(raw?.is_restricted),
		volumePercent: num(raw?.volume_percent),
		supportsVolume: raw?.supports_volume !== false,
	};
}

export function playbackState(raw: Raw, fetchedAt = Date.now()): PlaybackState | null {
	if (!raw || typeof raw !== "object") return null;
	const repeat: RepeatState = raw.repeat_state === "track" || raw.repeat_state === "context" ? raw.repeat_state : "off";
	return {
		device: raw.device ? device(raw.device) : null,
		isPlaying: Boolean(raw.is_playing),
		progressMs: num(raw.progress_ms) ?? 0,
		shuffle: Boolean(raw.shuffle_state),
		repeat,
		item: track(raw.item),
		context: raw.context?.uri ? { type: str(raw.context.type), uri: str(raw.context.uri) } : null,
		fetchedAt,
		actions: { disallows: raw.actions?.disallows ?? {} },
	};
}

export function queue(raw: Raw): Queue {
	return {
		current: track(raw?.currently_playing),
		upcoming: Array.isArray(raw?.queue) ? (raw.queue.map((t: Raw) => track(t)).filter(Boolean) as Track[]) : [],
	};
}

const ENTITY_MAP: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#x27;": "'", "&#39;": "'", "&lt;": "<", "&gt;": ">", "&#x2F;": "/" };

/** Playlist descriptions arrive HTML-escaped and may contain links; render as plain text. */
export function decodeEntities(text: string): string {
	return text
		.replace(/<[^>]*>/g, "")
		.replace(/&(amp|quot|lt|gt|#x27|#39|#x2F);/g, (m) => ENTITY_MAP[m] ?? m)
		.trim();
}

export function idFromUri(uri: string): string {
	return uri.split(":").pop() ?? uri;
}
