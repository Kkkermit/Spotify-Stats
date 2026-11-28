/**
 * Domain types used across the app. Raw Spotify responses are normalised into these
 * (see normalize.ts) so the UI never depends on fields Spotify may remove. Since the
 * February 2026 Development Mode changes, popularity, followers, user country/product,
 * album label etc. can be missing, so every such field is nullable here.
 */

export interface SpotifyImage {
	url: string;
	width: number | null;
	height: number | null;
}

export interface ArtistRef {
	id: string;
	name: string;
	uri: string;
}

export interface Artist extends ArtistRef {
	images: SpotifyImage[];
	genres: string[];
	followers: number | null;
	popularity: number | null;
	url: string;
}

export interface AlbumRef {
	id: string;
	name: string;
	uri: string;
	images: SpotifyImage[];
	albumType: string;
	releaseDate: string | null;
	releaseYear: number | null;
	artists: ArtistRef[];
	totalTracks: number | null;
	url: string;
}

export interface Album extends AlbumRef {
	label: string | null;
	popularity: number | null;
	tracks: Track[];
}

export type ItemKind = "track" | "episode";

export interface Track {
	id: string;
	kind: ItemKind;
	name: string;
	uri: string;
	durationMs: number;
	explicit: boolean;
	popularity: number | null;
	previewUrl: string | null;
	artists: ArtistRef[];
	album: AlbumRef;
	trackNumber: number | null;
	isLocal: boolean;
	url: string;
}

export interface User {
	id: string;
	displayName: string;
	images: SpotifyImage[];
	followers: number | null;
	product: string | null;
	country: string | null;
	url: string;
}

export interface Playlist {
	id: string;
	name: string;
	description: string;
	images: SpotifyImage[];
	owner: { id: string; name: string };
	public: boolean | null;
	collaborative: boolean;
	trackCount: number | null;
	uri: string;
	url: string;
	snapshotId: string;
}

export interface PlaylistItem {
	addedAt: string | null;
	addedBy: string | null;
	track: Track;
}

export interface SavedTrack {
	addedAt: string;
	track: Track;
}

export interface SavedAlbum {
	addedAt: string;
	album: AlbumRef;
}

export interface RecentPlay {
	playedAt: string;
	track: Track;
	context: { type: string; uri: string } | null;
}

export type TimeRange = "short_term" | "medium_term" | "long_term";

export const TIME_RANGES: { value: TimeRange; label: string; short: string }[] = [
	{ value: "short_term", label: "Last 4 weeks", short: "4 weeks" },
	{ value: "medium_term", label: "Last 6 months", short: "6 months" },
	{ value: "long_term", label: "Last year", short: "1 year" },
];

export interface Device {
	id: string | null;
	name: string;
	type: string;
	isActive: boolean;
	isRestricted: boolean;
	volumePercent: number | null;
	supportsVolume: boolean;
}

export type RepeatState = "off" | "context" | "track";

export interface PlaybackState {
	device: Device | null;
	isPlaying: boolean;
	progressMs: number;
	shuffle: boolean;
	repeat: RepeatState;
	item: Track | null;
	context: { type: string; uri: string } | null;
	/** Epoch ms when this snapshot was taken, for local progress interpolation. */
	fetchedAt: number;
	actions: { disallows: Partial<Record<string, boolean>> };
}

export interface Queue {
	current: Track | null;
	upcoming: Track[];
}

export interface SearchResults {
	tracks: Track[];
	artists: Artist[];
	albums: AlbumRef[];
	playlists: Playlist[];
}

export interface Page<T> {
	items: T[];
	total: number;
	next: string | null;
}
