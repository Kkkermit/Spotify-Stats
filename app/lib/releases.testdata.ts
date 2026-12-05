/**
 * What each release of Statsify kept in the WebView's localStorage, written the way that release
 * wrote it, for the tests that start the current code on top of it (`storeVersions.test.ts`,
 * `keptState.versions.test.ts`). Read from the tags with `git show <tag>:<path>`.
 *
 * v1.0.0 to v1.2.2 all keep the same keys, and every persisted store has the same name and version
 * in all of them: settings 2 (with a `migrate`), shelf, lyrics offsets and playlist sorts 1, resume
 * and the ranking choices 0 (no version given), none of those four with a `migrate`. The sign-in
 * changed once: v1.0.0 wrote four fields, v1.1.0 added `login` and `clientId` (the current code
 * adds `account`). IndexedDB is the same in all of them too: `spotify-stats` version 1 (store
 * `datasets`, keyed by `owner`) and `ss.lyrics` version 1 (store `lyrics`).
 */
import type { Settings } from "../settings/store";

export const RELEASES = ["v1.0.0", "v1.1.0", "v1.1.1", "v1.2.0", "v1.2.1", "v1.2.2"] as const;
export type Release = (typeof RELEASES)[number];

export const CLIENT_ID = "0123456789abcdef0123456789abcdef";
const OTHER_CLIENT_ID = "fedcba9876543210fedcba9876543210";

/** Settings changed from the defaults: every field, as every release wrote them. */
export const SETTINGS: Settings = {
	theme: "forest",
	accent: "custom",
	accentColor: "#ff8800",
	transparency: true,
	transparencyLevel: 60,
	blur: false,
	ambient: false,
	albumBackground: "always",
	motion: "reduced",
	performance: true,
	desktopEffect: "acrylic",
	closeToTray: true,
	defaultRange: "all_time",
	previewVolume: 0.3,
	clientId: CLIENT_ID,
	sidebarCollapsed: true,
	lyrics: false,
	lyricsOffsetMs: 300,
	uiScale: 1.1,
	resumeSongs: false,
	startSpotifyHidden: false,
	singleKeyShortcuts: false,
};

const SCOPE = "user-read-private user-top-read user-read-recently-played playlist-read-private";

/** The sign-in as `release` stored it. The Client ID that issued it differs from the saved one. */
export function releaseTokens(release: Release, now: number): Record<string, unknown> {
	const tokens = {
		accessToken: `access-${release}`,
		refreshToken: `refresh-${release}`,
		expiresAt: now + 3_600_000,
		scope: SCOPE,
	};
	return release === "v1.0.0" ? tokens : { ...tokens, login: "AbCdEfGhIjKlMnOp", clientId: OTHER_CLIENT_ID };
}

export const SHELF = {
	"user:me": {
		pins: [
			{ kind: "playlist", id: "pl1" },
			{ kind: "folder", id: "f1" },
		],
		folders: [{ id: "f1", name: "Road trip", playlists: ["pl2", "pl3"] }],
		labels: { pl1: { name: "Gym", image: "https://i.scdn.co/image/ab67616d00004851aaaa" }, pl2: { name: "Drive" } },
	},
	demo: { pins: [{ kind: "playlist", id: "demo-pl" }], folders: [], labels: { "demo-pl": { name: "Demo mix" } } },
};

export const releaseOffsets = (now: number) => ({
	"4uLU6hMCjMI75M1A2tKUQC": { ms: 300, at: now - 1_000 },
	"spotify:local:a:b:c:200": { ms: -500, at: now - 2_000 },
});

export const releaseResume = (now: number) => ({
	songs: { "spotify:track:4uLU6hMCjMI75M1A2tKUQC": { ms: 65_000, at: now - 3_600_000 } },
	last: {
		uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
		contextUri: "spotify:playlist:pl1",
		positionMs: 65_000,
		durationMs: 200_000,
		name: "A song",
		at: now - 3_600_000,
	},
});

export const releaseSorts = (now: number) => ({ pl1: { sort: "title", desc: true, at: now - 5_000 } });

export const RANKINGS = { kind: "artist", sort: "ms" };

/** What a zustand persist store with `createJSONStorage` writes. */
const persisted = (state: unknown, version: number) => JSON.stringify({ state, version });

/** Everything `release` kept in localStorage for a signed-in user who changed everything once. */
export function releaseStorage(release: Release, now: number): Record<string, string> {
	return {
		"ss.settings": persisted(SETTINGS, 2),
		"ss.auth": JSON.stringify(releaseTokens(release, now)),
		"ss.playlist-shelf": persisted({ byAccount: SHELF }, 1),
		"ss.lyrics-offsets": persisted({ byTrack: releaseOffsets(now) }, 1),
		"ss.resume": persisted(releaseResume(now), 0),
		"ss.playlist-sort": persisted({ byId: releaseSorts(now) }, 1),
		"ss.streams-rankings": persisted(RANKINGS, 0),
		"ss.fullscreenView": "both",
		"ss.sidebar-open-folders": JSON.stringify(["f1"]),
		// Caches every release rebuilds by itself: not kept in the desktop copy.
		"ss.accentVars": JSON.stringify({ theme: "forest", vars: { "--accent": "#ff8800" } }),
		"ss.art": JSON.stringify({ v: 1, tracks: {}, artists: {}, names: {} }),
	};
}

/** The keys the desktop copy keeps, of those every release wrote. */
export const KEPT_KEYS = [
	"ss.settings",
	"ss.auth",
	"ss.playlist-shelf",
	"ss.lyrics-offsets",
	"ss.resume",
	"ss.playlist-sort",
	"ss.streams-rankings",
	"ss.fullscreenView",
	"ss.sidebar-open-folders",
];

/** The persisted stores' versions in every release, which the current code must keep (see storeVersions.test.ts). */
export const STORE_VERSIONS: Record<string, number> = {
	"ss.settings": 2,
	"ss.playlist-shelf": 1,
	"ss.lyrics-offsets": 1,
	"ss.playlist-sort": 1,
	"ss.resume": 0,
	"ss.streams-rankings": 0,
};
