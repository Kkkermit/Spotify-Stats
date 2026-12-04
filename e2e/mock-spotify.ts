/**
 * A scriptable fake of the Spotify Web API + accounts service for end-to-end tests of the
 * real (signed-in) code path. It intercepts network requests in the browser, so the app's real
 * auth, client, retry and normalisation code runs unchanged.
 */
import type { Page, Route } from "@playwright/test";

export const CLIENT_ID = "0123456789abcdef0123456789abcdef";
const API = "https://api.spotify.com/v1";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;

export interface Scenario {
	/** No top items, plays, playlists or library. */
	empty?: boolean;
	/** Playlist sizes (first playlist gets the first size, etc.). */
	playlistSizes?: number[];
	/** Track/artist/playlist names carry hostile strings. */
	hostile?: boolean;
	/** Use the legacy `/playlists/{id}/tracks` endpoint (the new `/items` path 404s). */
	legacyPlaylistEndpoint?: boolean;
	/** Respond with this status for any request whose path starts with the key. */
	fail?: Record<string, number>;
	/** Respond 429 (Retry-After: 1) this many times before succeeding, per path prefix. */
	rateLimit?: Record<string, number>;
	/** Abort every API request (no network). */
	offline?: boolean;
	/** The account has Premium (default true); without it player commands answer 403. */
	premium?: boolean;
	/** Spotify Connect devices (default: one active "Test PC"). */
	devices?: { id: string; name: string; type: string; is_active: boolean }[];
	/**
	 * "revoked": refreshing the access token fails with invalid_grant. "rotating": each refresh
	 * replaces the refresh token and one already used is refused (invalid_grant), as Spotify does
	 * for PKCE sign-ins.
	 */
	refresh?: "ok" | "revoked" | "rotating";
	/** Stored access token is already expired at start. */
	expired?: boolean;
	/** Extra latency for API responses (ms). */
	latency?: number;
	/** What LRCLIB returns for every track. */
	lyrics?: "word" | "line" | "plain" | "instrumental" | "missing" | "hostile";
	/** LRCLIB answers 500 this many times before answering normally. */
	lyricsFailures?: number;
	/** LRCLIB answers 503 (busy) this many times before answering normally. */
	lyricsBusy?: number;
	/** The playback position advances in real time while playing. */
	clocked?: boolean;
	/** Extra persisted settings (merged over the defaults the harness seeds). */
	settings?: Record<string, unknown>;
	/** Scopes the stored sign-in was granted ("" means not recorded, as for older sign-ins). */
	scope?: string;
	/** Creating a playlist is refused for lack of the playlist-modify scope. */
	noPlaylistScope?: boolean;
	/** Liking and unliking are refused for lack of the user-library-modify scope. */
	noLibraryScope?: boolean;
	/** Two more playlists: one someone else owns, and one they share as a collaborative playlist. */
	sharedPlaylists?: boolean;
}

export interface MockLog {
	requests: { method: string; path: string; auth: string | null }[];
	tokenRequests: URLSearchParams[];
	playBodies: Raw[];
	lyricsRequests: { path: string; params: Record<string, string>; client: string | null; auth: string | null; cookie: string | null }[];
	/** Playlists the app created, with the songs it added. */
	created: { id: string; name: string; description: string; public: unknown; uris: string[] }[];
	/** Songs added to playlists that already existed. */
	added: { playlist: string; uris: string[] }[];
	/** Library writes (PUT saves, DELETE removes), with the URIs of each. */
	library: { method: string; uris: string[] }[];
	/** The fake player's position right now (ms). */
	position: () => number;
}

/** Line-synced test lyrics. The fake player starts paused at 0:30, on "Sing it from the top". */
const LINE_LRC = [
	"[00:20.00]Earlier line",
	"[00:26.00]Warm up the room",
	"[00:30.00]Sing it from the top",
	"[00:34.00]Then the second line",
	"[00:38.00]And a third to follow",
	"[01:10.00]After a long break",
	"[01:14.00]The final line",
].join("\n");

/** Word-synced test lyrics (LRCLIB Lyricsfile): one word per second from 0:30. */
const WORD_LYRICSFILE = `version: '1.0'
metadata:
  title: Track 1
  artist: Artist 1
  instrumental: false
lines:
  - text: Warm up the room
    start_ms: 26000
  - text: one two three
    start_ms: 30000
    end_ms: 33000
    words:
      - text: 'one '
        start_ms: 30000
      - text: 'two '
        start_ms: 31000
      - text: three
        start_ms: 32000
  - text: four five six
    start_ms: 34000
    end_ms: 37000
    words:
      - text: 'four '
        start_ms: 34000
      - text: 'five '
        start_ms: 35000
      - text: six
        start_ms: 36000
  - text: seven eight
    start_ms: 38000
    words:
      - text: 'seven '
        start_ms: 38000
      - text: eight
        start_ms: 39000
`;

const HOSTILE = [
	`<img src=x onerror="window.__xss=1">`,
	`"><script>window.__xss=1</script>`,
	`javascript:window.__xss=1`,
	"مرحبا بالعالم — עברית RTL mix 🎵🔥",
	"A".repeat(400),
	"=HYPERLINK(\"http://evil.example\",\"click\")",
];

function img(id: string) {
	return [
		{ url: `https://i.scdn.co/image/${id}-640`, width: 640, height: 640 },
		{ url: `https://i.scdn.co/image/${id}-300`, width: 300, height: 300 },
		{ url: `https://i.scdn.co/image/${id}-64`, width: 64, height: 64 },
	];
}

function makeCatalog(s: Scenario) {
	const name = (base: string, i: number) => (s.hostile ? `${HOSTILE[i % HOSTILE.length]} ${base}` : `${base} ${i + 1}`);
	const artists = Array.from({ length: 40 }, (_, i) => ({
		id: `artist${i}`,
		type: "artist",
		name: name("Artist", i),
		uri: `spotify:artist:artist${i}`,
		genres: i % 5 === 0 ? [] : ["indie pop", "synthwave", "house"].slice(0, 1 + (i % 3)),
		images: i % 7 === 0 ? [] : img(`artist${i}`),
		external_urls: { spotify: s.hostile && i === 0 ? "javascript:window.__xss=1" : `https://open.spotify.com/artist/artist${i}` },
	}));
	const tracks = Array.from({ length: 12_000 }, (_, i) => {
		const a = artists[i % artists.length];
		const album = {
			id: `album${i % 300}`,
			type: "album",
			album_type: "album",
			name: name("Album", i % 300),
			uri: `spotify:album:album${i % 300}`,
			release_date: `${1970 + (i % 56)}-0${1 + (i % 9)}-15`,
			images: i % 11 === 0 ? [] : img(`album${i % 300}`),
			artists: [{ id: a.id, name: a.name, uri: a.uri }],
			total_tracks: 10,
		};
		return {
			id: `track${i}`,
			type: "track",
			name: name("Track", i),
			uri: `spotify:track:track${i}`,
			duration_ms: 120_000 + ((i * 7919) % 240_000),
			explicit: i % 4 === 0,
			track_number: 1 + (i % 10),
			is_local: false,
			artists: [{ id: a.id, name: a.name, uri: a.uri }],
			album,
			external_urls: { spotify: s.hostile && i < 3 ? "javascript:window.__xss=1" : `https://open.spotify.com/track/track${i}` },
		};
	});
	const sizes = s.playlistSizes ?? [25, 60, 140, 8];
	const playlists = sizes.map((size, i) => ({
		meta: {
			id: `playlist${i}`,
			type: "playlist",
			name: name("Playlist", i),
			description: s.hostile ? `<a href="javascript:window.__xss=1">x</a> &lt;b&gt;bold&lt;/b&gt; &amp; more` : `Description for playlist ${i + 1}`,
			collaborative: false,
			public: true,
			uri: `spotify:playlist:playlist${i}`,
			snapshot_id: "snap",
			images: img(`playlist${i}`),
			owner: { id: "me", display_name: "Test User" },
			items: { total: size },
			external_urls: { spotify: `https://open.spotify.com/playlist/playlist${i}` },
		},
		trackIds: Array.from({ length: size }, (_, k) => (k * 13 + i * 101) % tracks.length),
	}));
	if (s.sharedPlaylists) {
		for (const [id, title, collaborative] of [["theirs", "Their Playlist", false], ["shared", "Shared Playlist", true]] as const) {
			playlists.push({
				meta: {
					id,
					type: "playlist",
					name: title,
					description: "",
					collaborative,
					public: !collaborative,
					uri: `spotify:playlist:${id}`,
					snapshot_id: "snap",
					images: img(id),
					owner: { id: "friend", display_name: "A Friend" },
					items: { total: 5 },
					external_urls: { spotify: `https://open.spotify.com/playlist/${id}` },
				},
				trackIds: [200, 201, 202, 203, 204],
			});
		}
	}
	return { artists, tracks, playlists };
}

function json(route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) {
	return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: JSON.stringify(body) });
}

function paged(items: Raw[], url: URL, base: string, defLimit = 20) {
	const limit = Math.min(Number(url.searchParams.get("limit") ?? defLimit), 100);
	const offset = Number(url.searchParams.get("offset") ?? 0);
	const next = offset + limit < items.length ? `${API}${base}?limit=${limit}&offset=${offset + limit}` : null;
	return { items: items.slice(offset, offset + limit), total: items.length, limit, offset, next };
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/**
 * Sign the page in (fake tokens + Client ID) and route all Spotify traffic to the fake.
 * Call before page.goto().
 */
export async function mockSpotify(page: Page, scenario: Scenario = {}): Promise<MockLog> {
	const s: Scenario = { premium: true, refresh: "ok", ...scenario };
	const cat = makeCatalog(s);
	const log: MockLog = { requests: [], tokenRequests: [], playBodies: [], lyricsRequests: [], created: [], added: [], library: [], position: () => position() };
	/** Liked Songs, newest first: the first 120 songs of the catalogue to begin with. */
	let liked = s.empty ? [] : Array.from({ length: 120 }, (_, i) => ({ uri: cat.tracks[i].uri, added_at: new Date(Date.UTC(2024, 0, 1) - i * 3_600_000).toISOString() }));
	const trackByUri = (uri: string) => {
		const m = /^spotify:track:track(\d+)$/.exec(uri);
		return m ? cat.tracks[Number(m[1])] : undefined;
	};
	const remaining429 = new Map(Object.entries(s.rateLimit ?? {}));
	let tokenCounter = 1;
	const spentRefreshTokens = new Set<string>();
	const player = { playing: false, progress: 30_000, at: Date.now(), index: 0, shuffle: false, repeat: "off", volume: 50, device: "d1", uris: cat.playlists[0]?.trackIds.map((i) => cat.tracks[i].uri) ?? [] };
	const position = () => (s.clocked && player.playing ? player.progress + (Date.now() - player.at) : player.progress);
	const setPosition = (ms: number) => {
		player.progress = ms;
		player.at = Date.now();
	};
	const devices = s.devices ?? [{ id: "d1", name: "Test PC", type: "Computer", is_active: true }];

	await page.addInitScript(
		({ clientId, expired, settings, scope }) => {
			if (sessionStorage.getItem("mock-seeded")) return;
			sessionStorage.setItem("mock-seeded", "1");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { clientId, motion: "reduced", ...settings }, version: 1 }));
			localStorage.setItem(
				"ss.auth",
				JSON.stringify({ accessToken: "access-0", refreshToken: "refresh-0", expiresAt: Date.now() + (expired ? -1000 : 3_600_000), scope }),
			);
		},
		{ clientId: CLIENT_ID, expired: Boolean(s.expired), settings: s.settings ?? {}, scope: s.scope ?? "" },
	);

	let lyricsFailures = s.lyricsFailures ?? 0;
	let lyricsBusy = s.lyricsBusy ?? 0;
	await page.route("https://lrclib.net/**", (route) => {
		const req = route.request();
		const url = new URL(req.url());
		const headers = req.headers();
		log.lyricsRequests.push({ path: url.pathname, params: Object.fromEntries(url.searchParams), client: headers["lrclib-client"] ?? null, auth: headers["authorization"] ?? null, cookie: headers["cookie"] ?? null });
		if (lyricsFailures > 0) {
			lyricsFailures -= 1;
			return json(route, { message: "Internal error", name: "UnknownError", statusCode: 500 }, 500);
		}
		if (lyricsBusy > 0) {
			lyricsBusy -= 1;
			return json(route, { message: "Busy", name: "Overloaded", statusCode: 503 }, 503, { "retry-after": "1" });
		}
		const kind = s.lyrics ?? "line";
		const notFound = () => json(route, { message: "Failed to find specified track", name: "TrackNotFound", statusCode: 404 }, 404);
		if (url.pathname === "/api/search") return json(route, []);
		if (url.pathname !== "/api/get" || kind === "missing") return notFound();
		const base = { id: 4242, trackName: url.searchParams.get("track_name"), artistName: url.searchParams.get("artist_name"), albumName: url.searchParams.get("album_name"), duration: Number(url.searchParams.get("duration")), instrumental: false, plainLyrics: null as string | null, syncedLyrics: null as string | null, lyricsfile: null as string | null, hasWordSync: false };
		const plain = LINE_LRC.replace(/\[[^\]]*\]/g, "");
		if (kind === "instrumental") return json(route, { ...base, instrumental: true });
		if (kind === "plain") return json(route, { ...base, plainLyrics: plain });
		if (kind === "word") return json(route, { ...base, plainLyrics: plain, syncedLyrics: LINE_LRC, lyricsfile: WORD_LYRICSFILE, hasWordSync: true });
		if (kind === "hostile") {
			const lrc = HOSTILE.map((h, i) => `[00:${String(28 + i * 2).padStart(2, "0")}.00]${h}`).join("\n");
			return json(route, { ...base, plainLyrics: HOSTILE.join("\n"), syncedLyrics: lrc });
		}
		return json(route, { ...base, plainLyrics: plain, syncedLyrics: LINE_LRC });
	});

	await page.route("https://i.scdn.co/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
	await page.route("https://sdk.scdn.co/**", (route) => route.abort());
	await page.route("https://open.spotify.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>embed</title>" }));

	await page.route("https://accounts.spotify.com/api/token", async (route) => {
		const body = new URLSearchParams(route.request().postData() ?? "");
		log.tokenRequests.push(body);
		if (s.refresh === "revoked" && body.get("grant_type") === "refresh_token") return json(route, { error: "invalid_grant", error_description: "Refresh token revoked" }, 400);
		if (s.refresh === "rotating" && body.get("grant_type") === "refresh_token") {
			const used = body.get("refresh_token") ?? "";
			if (spentRefreshTokens.has(used)) return json(route, { error: "invalid_grant", error_description: "Invalid refresh token" }, 400);
			spentRefreshTokens.add(used);
		}
		tokenCounter += 1;
		return json(route, { access_token: `access-${tokenCounter}`, token_type: "Bearer", expires_in: 3600, refresh_token: `refresh-${tokenCounter}`, scope: "user-top-read" });
	});

	await page.route(`${API}/**`, async (route) => {
		const req = route.request();
		const url = new URL(req.url());
		const path = url.pathname.replace(/^\/v1/, "");
		const method = req.method();
		log.requests.push({ method, path: path + url.search, auth: req.headers()["authorization"] ?? null });
		if (s.offline) return route.abort("internetdisconnected");
		if (s.latency) await new Promise((r) => setTimeout(r, s.latency));
		if (route.request().headers()["authorization"] === "Bearer access-0" && s.expired) {
			return json(route, { error: { status: 401, message: "The access token expired" } }, 401);
		}
		for (const [prefix, count] of remaining429) {
			if (path.startsWith(prefix) && count > 0) {
				remaining429.set(prefix, count - 1);
				return json(route, { error: { status: 429, message: "API rate limit exceeded" } }, 429, { "retry-after": "1" });
			}
		}
		for (const [prefix, status] of Object.entries(s.fail ?? {})) {
			if (path.startsWith(prefix)) return json(route, { error: { status, message: status === 403 ? "Forbidden" : "Something broke" } }, status);
		}
		const seg = path.split("/").filter(Boolean);
		const empty = s.empty;
		const track = (i: number) => cat.tracks[i];

		if (method === "GET") {
			if (path === "/me") return json(route, { id: "me", display_name: s.hostile ? HOSTILE[0] : "Test User", images: img("me"), external_urls: { spotify: "https://open.spotify.com/user/me" } });
			if (path === "/me/top/tracks") return json(route, { items: empty ? [] : cat.tracks.slice(0, Number(url.searchParams.get("limit") ?? 20)) });
			if (path === "/me/top/artists") return json(route, { items: empty ? [] : cat.artists.slice(0, Math.min(40, Number(url.searchParams.get("limit") ?? 20))) });
			if (path === "/me/player/recently-played") {
				const now = Date.now();
				return json(route, { items: empty ? [] : cat.tracks.slice(0, 50).map((t, i) => ({ track: t, played_at: new Date(now - i * 200_000).toISOString(), context: null })), next: null });
			}
			if (path === "/me/playlists") return json(route, paged(empty ? [] : cat.playlists.map((p) => p.meta), url, "/me/playlists"));
			if (seg[0] === "playlists" && seg.length === 2) {
				const p = cat.playlists.find((x) => x.meta.id === seg[1]);
				return p ? json(route, p.meta) : json(route, { error: { status: 404, message: "Resource not found" } }, 404);
			}
			if (seg[0] === "playlists" && (seg[2] === "items" || seg[2] === "tracks")) {
				if (s.legacyPlaylistEndpoint && seg[2] === "items") return json(route, { error: { status: 404, message: "Service not found" } }, 404);
				const p = cat.playlists.find((x) => x.meta.id === seg[1]);
				if (!p) return json(route, { error: { status: 404, message: "Resource not found" } }, 404);
				const items = p.trackIds.map((i, k) => ({ added_at: new Date(Date.UTC(2020, 0, 1) + k * 86_400_000).toISOString(), [seg[2] === "items" ? "item" : "track"]: track(i) }));
				return json(route, paged(items, url, `/playlists/${seg[1]}/${seg[2]}`, 100));
			}
			if (path === "/me/tracks") return json(route, paged(liked.map((l) => ({ added_at: l.added_at, track: trackByUri(l.uri) })), url, "/me/tracks"));
			if (path === "/me/library/contains") {
				const uris = (url.searchParams.get("uris") ?? "").split(",").filter(Boolean);
				if (!uris.length || uris.length > 40) return json(route, { error: { status: 400, message: "Too many ids requested" } }, 400);
				return json(route, uris.map((u) => liked.some((l) => l.uri === u)));
			}
			if (path === "/me/albums") return json(route, paged(empty ? [] : cat.tracks.slice(0, 12).map((t) => ({ added_at: "2024-01-01T00:00:00Z", album: t.album })), url, "/me/albums"));
			if (path === "/me/following") return json(route, { artists: { items: empty ? [] : cat.artists.slice(0, 10), next: null, cursors: {} } });
			if (seg[0] === "artists" && seg.length === 2) {
				const a = cat.artists.find((x) => x.id === seg[1]);
				return a ? json(route, a) : json(route, { error: { status: 404, message: "Resource not found" } }, 404);
			}
			if (seg[0] === "artists" && seg[2] === "albums") {
				// Like Spotify's Development Mode: page sizes over 10 are refused.
				if (Number(url.searchParams.get("limit") ?? 20) > 10) return json(route, { error: { status: 400, message: "Invalid limit" } }, 400);
				return json(route, { items: empty ? [] : cat.tracks.filter((t) => t.artists[0].id === seg[1]).slice(0, 5).map((t) => t.album), next: null });
			}
			if (seg[0] === "albums" && seg.length === 2) {
				const t = cat.tracks.find((x) => x.album.id === seg[1]);
				if (!t) return json(route, { error: { status: 404, message: "Resource not found" } }, 404);
				const tracksOnAlbum = cat.tracks.filter((x) => x.album.id === seg[1]).slice(0, 12).map(({ album: _a, ...rest }) => rest);
				return json(route, { ...t.album, tracks: { items: tracksOnAlbum, total: tracksOnAlbum.length } });
			}
			if (path === "/search") {
				const q = (url.searchParams.get("q") ?? "").toLowerCase();
				const hit = (n: string) => n.toLowerCase().includes(q);
				return json(route, {
					tracks: { items: empty ? [] : cat.tracks.filter((t) => hit(t.name)).slice(0, 10) },
					artists: { items: empty ? [] : cat.artists.filter((a) => hit(a.name)).slice(0, 10) },
					albums: { items: [] },
					playlists: { items: empty ? [] : [null, ...cat.playlists.map((p) => p.meta).filter((p) => hit(p.name))].slice(0, 10) },
				});
			}
			if (path === "/me/player") {
				if (empty || !player.uris.length) return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
				const t = cat.tracks.find((x) => x.uri === player.uris[player.index]);
				return json(route, {
					device: { ...devices.find((d) => d.id === player.device), is_restricted: false, volume_percent: player.volume, supports_volume: true },
					is_playing: player.playing,
					progress_ms: Math.min(position(), t?.duration_ms ?? Number.POSITIVE_INFINITY),
					shuffle_state: player.shuffle,
					repeat_state: player.repeat,
					item: t,
					context: null,
					actions: { disallows: {} },
				});
			}
			if (path === "/me/player/devices") return json(route, { devices: devices.map((d) => ({ ...d, is_restricted: false, volume_percent: 50 })) });
			if (path === "/me/player/queue") return json(route, { currently_playing: cat.tracks[0], queue: cat.tracks.slice(1, 6) });
			return json(route, { error: { status: 404, message: "Service not found" } }, 404);
		}

		// Liked Songs (the February 2026 library endpoint: URIs in the query string, 40 at most)
		if (path === "/me/library" && (method === "PUT" || method === "DELETE")) {
			if (s.noLibraryScope) return json(route, { error: { status: 403, message: "Insufficient client scope" } }, 403);
			const uris = (url.searchParams.get("uris") ?? "").split(",").filter(Boolean);
			if (!uris.length || uris.length > 40) return json(route, { error: { status: 400, message: "Too many ids requested" } }, 400);
			log.library.push({ method, uris });
			liked = liked.filter((l) => !uris.includes(l.uri));
			if (method === "PUT") liked.unshift(...uris.filter((u) => trackByUri(u)).map((uri) => ({ uri, added_at: new Date().toISOString() })));
			return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" } });
		}

		// New playlists, and songs added to playlists
		if (method === "POST" && path === "/me/playlists") {
			if (s.noPlaylistScope) return json(route, { error: { status: 403, message: "Insufficient client scope" } }, 403);
			const body = req.postDataJSON();
			const id = `made${log.created.length + 1}`;
			log.created.push({ id, name: body.name, description: body.description, public: body.public, uris: [] });
			return json(
				route,
				{ id, type: "playlist", name: body.name, description: body.description, public: body.public, collaborative: false, uri: `spotify:playlist:${id}`, snapshot_id: "s1", images: [], owner: { id: "me", display_name: "Test User" }, external_urls: { spotify: `https://open.spotify.com/playlist/${id}` }, items: { total: 0 } },
				201,
			);
		}
		const addTo = /^\/playlists\/([^/]+)\/items$/.exec(path);
		if (method === "POST" && addTo) {
			if (s.noPlaylistScope) return json(route, { error: { status: 403, message: "Insufficient client scope" } }, 403);
			const uris: string[] = req.postDataJSON().uris;
			const made = log.created.find((c) => c.id === addTo[1]);
			if (made) {
				made.uris.push(...uris);
				return json(route, { snapshot_id: "s2" }, 201);
			}
			const p = cat.playlists.find((x) => x.meta.id === addTo[1]);
			if (!p) return json(route, { error: { status: 404, message: "Not found" } }, 404);
			if (p.meta.owner.id !== "me" && !p.meta.collaborative) return json(route, { error: { status: 403, message: "You cannot add items to a playlist you don't own." } }, 403);
			log.added.push({ playlist: p.meta.id, uris });
			for (const uri of uris) {
				const t = trackByUri(uri);
				if (t) p.trackIds.push(cat.tracks.indexOf(t));
			}
			p.meta.items = { total: p.trackIds.length };
			return json(route, { snapshot_id: "s3" }, 201);
		}

		// Player mutations
		if (!s.premium) return json(route, { error: { status: 403, message: "Player command failed: Premium required", reason: "PREMIUM_REQUIRED" } }, 403);
		const active = devices.some((d) => d.is_active) || url.searchParams.get("device_id");
		if (path === "/me/player" && method === "PUT") {
			const body = req.postDataJSON();
			player.device = body.device_ids[0];
			devices.forEach((d) => (d.is_active = d.id === player.device));
			return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
		}
		if (!active) return json(route, { error: { status: 404, message: "Player command failed: No active device found", reason: "NO_ACTIVE_DEVICE" } }, 404);
		if (path === "/me/player/play") {
			const body = req.postData() ? req.postDataJSON() : {};
			log.playBodies.push(body);
			if (body.uris) {
				player.uris = body.uris;
				player.index = Math.max(0, body.uris.indexOf(body.offset?.uri));
			}
			setPosition(position());
			player.playing = true;
		} else if (path === "/me/player/pause") {
			setPosition(position());
			player.playing = false;
		} else if (path === "/me/player/next") {
			player.index = (player.index + 1) % Math.max(1, player.uris.length);
			if (s.clocked) setPosition(0);
		} else if (path === "/me/player/previous") {
			player.index = Math.max(0, player.index - 1);
			if (s.clocked) setPosition(0);
		}
		else if (path === "/me/player/shuffle") player.shuffle = url.searchParams.get("state") === "true";
		else if (path === "/me/player/repeat") player.repeat = url.searchParams.get("state") ?? "off";
		else if (path === "/me/player/volume") player.volume = Number(url.searchParams.get("volume_percent"));
		else if (path === "/me/player/seek") setPosition(Number(url.searchParams.get("position_ms")));
		return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
	});

	return log;
}
