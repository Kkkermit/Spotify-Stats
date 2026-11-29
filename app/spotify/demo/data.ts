/**
 * Deterministic, fictional demo catalogue in raw Spotify JSON shape. Every artist, album
 * and track here is invented and artwork is generated SVG, so the demo ships no
 * copyrighted content and needs no network.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw Spotify JSON shapes
type Raw = any;

/** The catalogue's "today", so dates in it never change between runs. */
const DEMO_NOW = Date.UTC(2026, 10, 27, 18, 30);

export function mulberry32(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const ADJ = ["Neon", "Velvet", "Golden", "Hollow", "Silver", "Midnight", "Paper", "Electric", "Quiet", "Wild", "Lunar", "Glass", "Crimson", "Northern", "Static", "Saffron", "Echo", "Wandering", "Cobalt", "Faded", "Little", "Solar", "Coastal", "Feral", "Analog", "Distant", "Lucky", "Secret", "Tidal", "Violet"];
const NOUN = ["Harbor", "Parade", "Foxes", "Satellites", "Gardens", "Signals", "Rivers", "Engines", "Hearts", "Lanterns", "Waves", "Comets", "Ghosts", "Pines", "Cities", "Machines", "Tigers", "Horizons", "Arcade", "Atlas", "Season", "Orchard", "Mirrors", "Highway", "Bloom", "Static", "Orbit", "Canyon", "Riot", "Choir"];
const FIRST = ["Mara", "Jonah", "Elio", "Sade", "Kiri", "Noor", "Theo", "Ines", "Rafe", "Lumi", "Odile", "Cass", "Juno", "Wren", "Ezra", "Talia", "Remy", "Isla", "Arlo", "Vera"];
const LAST = ["Vale", "North", "Okoro", "Lindqvist", "Reyes", "Hart", "Sato", "Delacroix", "Moss", "Quinn", "Adeyemi", "Frost", "Marlowe", "Kaur", "Bishop"];
const TITLE_A = ["Running", "Falling", "Dancing", "Waiting", "Burning", "Drifting", "Holding", "Chasing", "Calling", "Breaking", "Floating", "Fading", "Shining", "Turning", "Counting"];
const TITLE_B = ["Lights", "Home", "Gold", "Rain", "Static", "Stars", "Slow", "Forever", "Tonight", "Away", "Again", "Blue", "Fire", "Daylight", "Water", "Echoes", "Signals", "Nowhere", "Overtime", "Satellite"];
const TITLE_SOLO = ["Afterglow", "Paper Planes", "Undertow", "Glasshouse", "Kerosene", "Low Tide", "Polaroid", "Heatwave", "Northbound", "Soft Machine", "Overpass", "Moonlit", "Wildflower", "Night Bus", "Basement Tapes", "Skylines", "Cold Coffee", "Satellite Hearts", "Velvet Room", "Ferris Wheel", "Static Bloom", "Orange Sky", "Thunderhead", "Mirrorball", "Sunday Light", "Slow Motion", "Seventeen", "Highway Hymn", "Cherry Cola", "Lighthouse"];
const ALBUM_WORDS = ["Chapters", "Tapes", "Sessions", "Season", "Diaries", "Postcards", "Hours", "Weather", "Rooms", "Maps", "Fever", "Bloom", "Signals", "Archive", "Blueprints"];
const GENRES = ["indie pop", "synthwave", "alt rock", "neo soul", "lo-fi beats", "uk garage", "deep house", "dream pop", "hip hop", "afrobeats", "jazz fusion", "drum and bass", "folk", "electropop", "post-punk", "r&b", "ambient", "math rock", "city pop", "trip hop"];
const PLAYLIST_NAMES = [
	["Late Night Drive", "Neon highways and slow city lights."],
	["Focus Flow", "Instrumentals to get deep work done."],
	["Gym Rotation", "High-energy tracks for heavy sets."],
	["Sunday Morning", "Coffee, sunlight and soft vocals."],
	["Throwback Archive", "Everything from the early years."],
	["Rainy Day Indie", "Guitars and grey skies."],
	["Dance Floor Fillers", "Guaranteed to start a party."],
	["Chill Electronic", "Downtempo and ambient textures."],
	["Road Trip 2026", "Windows down, volume up."],
	["Deep Cuts", "B-sides and hidden gems."],
	["Study Beats", "Lo-fi loops for long sessions."],
	["Summer Anthems", "Sun-soaked singalongs."],
	["Everything I've Ever Liked", "The giant all-in-one mix."],
	["Discover Mix (Demo)", "Fresh finds picked for you."],
];

const pick = <T>(rng: () => number, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

function makeId(rng: () => number): string {
	const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
	let id = "";
	for (let i = 0; i < 22; i++) id += chars[Math.floor(rng() * chars.length)];
	return id;
}

/** Abstract generated cover art. */
function coverArt(seed: number, shape: "square" | "portrait" = "square"): string {
	const rng = mulberry32(seed * 7919 + 17);
	const h1 = Math.floor(rng() * 360);
	const h2 = (h1 + 40 + Math.floor(rng() * 140)) % 360;
	const s = 45 + Math.floor(rng() * 40);
	const l1 = 22 + Math.floor(rng() * 25);
	const l2 = 45 + Math.floor(rng() * 25);
	const variant = Math.floor(rng() * 4);
	const shapes: string[] = [];
	if (shape === "portrait") {
		shapes.push(`<circle cx='50' cy='40' r='18' fill='hsl(${h2} ${s}% ${l2 + 15}%)' opacity='.9'/>`);
		shapes.push(`<ellipse cx='50' cy='92' rx='34' ry='28' fill='hsl(${h2} ${s}% ${l2 + 5}%)' opacity='.85'/>`);
	} else if (variant === 0) {
		for (let i = 0; i < 5; i++) {
			const x = 14 + i * 17;
			const hgt = 20 + rng() * 55;
			shapes.push(`<rect x='${x}' y='${86 - hgt}' width='9' height='${hgt}' rx='4.5' fill='hsl(${h2} ${s}% ${l2 + 15}%)' opacity='.92'/>`);
		}
	} else if (variant === 1) {
		shapes.push(`<circle cx='${30 + rng() * 40}' cy='${30 + rng() * 40}' r='${18 + rng() * 18}' fill='hsl(${h2} ${s}% ${l2 + 10}%)' opacity='.9'/>`);
		shapes.push(`<circle cx='${20 + rng() * 60}' cy='${20 + rng() * 60}' r='${8 + rng() * 12}' fill='hsl(${h1} ${s}% ${l2 + 25}%)' opacity='.8'/>`);
	} else if (variant === 2) {
		for (let i = 0; i < 4; i++) {
			shapes.push(`<circle cx='50' cy='50' r='${12 + i * 10}' fill='none' stroke='hsl(${h2} ${s}% ${l2 + 15}%)' stroke-width='3' opacity='${0.9 - i * 0.18}'/>`);
		}
	} else {
		shapes.push(`<path d='M0 ${60 + rng() * 20} Q 25 ${35 + rng() * 20} 50 ${55 + rng() * 15} T 100 ${45 + rng() * 20} V100 H0Z' fill='hsl(${h2} ${s}% ${l2}%)' opacity='.9'/>`);
		shapes.push(`<circle cx='${25 + rng() * 50}' cy='28' r='10' fill='hsl(${h1 + 30} 90% 75%)' opacity='.9'/>`);
	}
	const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='hsl(${h1} ${s}% ${l1}%)'/><stop offset='1' stop-color='hsl(${h2} ${s}% ${l1 + 18}%)'/></linearGradient></defs><rect width='100' height='100' fill='url(#g)'/>${shapes.join("")}</svg>`;
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const img = (url: string) => [{ url, width: 640, height: 640 }];

export interface DemoCatalog {
	user: Raw;
	artists: Raw[];
	albums: Raw[];
	tracks: Raw[];
	/** track id -> affinity used to rank tops and weight history. */
	affinity: Map<string, number>;
	playlists: { meta: Raw; trackIds: string[]; addedAt: string[] }[];
	saved: { trackId: string; addedAt: string }[];
	savedAlbums: string[];
	followed: string[];
	top: Record<"short_term" | "medium_term" | "long_term", { tracks: string[]; artists: string[] }>;
}

let cached: DemoCatalog | null = null;

export function demoCatalog(): DemoCatalog {
	if (cached) return cached;
	const rng = mulberry32(20260211);
	const usedNames = new Set<string>();
	const artistName = () => {
		for (;;) {
			const r = rng();
			const name =
				r < 0.35
					? `${pick(rng, FIRST)} ${pick(rng, LAST)}`
					: r < 0.75
						? `The ${pick(rng, ADJ)} ${pick(rng, NOUN)}`
						: `${pick(rng, ADJ)} ${pick(rng, NOUN)}`;
			if (!usedNames.has(name)) {
				usedNames.add(name);
				return name;
			}
		}
	};

	const artists: Raw[] = [];
	for (let i = 0; i < 64; i++) {
		const id = makeId(rng);
		const g1 = pick(rng, GENRES);
		const genres = Array.from(new Set([g1, pick(rng, GENRES), ...(rng() < 0.4 ? [pick(rng, GENRES)] : [])]));
		artists.push({
			id,
			type: "artist",
			name: artistName(),
			uri: `spotify:artist:${id}`,
			genres,
			popularity: Math.floor(18 + rng() * 78),
			followers: { total: Math.floor(Math.pow(rng(), 3) * 4_000_000) + 1200 },
			images: img(coverArt(i + 1000, "portrait")),
			external_urls: { spotify: `https://open.spotify.com/artist/${id}` },
		});
	}

	const albums: Raw[] = [];
	const tracks: Raw[] = [];
	const affinity = new Map<string, number>();
	const artistWeight = artists.map(() => Math.pow(rng(), 2.2));
	artists.forEach((artist, ai) => {
		const albumCount = 1 + Math.floor(rng() * 3);
		for (let k = 0; k < albumCount; k++) {
			const albumId = makeId(rng);
			const year = Math.floor(1978 + Math.pow(rng(), 0.45) * 48);
			const month = String(1 + Math.floor(rng() * 12)).padStart(2, "0");
			const isSingle = rng() < 0.25;
			const trackCount = isSingle ? 1 + Math.floor(rng() * 2) : 6 + Math.floor(rng() * 8);
			const albumName = isSingle ? pick(rng, TITLE_SOLO) : `${pick(rng, ADJ)} ${pick(rng, ALBUM_WORDS)}`;
			const albumRaw = {
				id: albumId,
				type: "album",
				album_type: isSingle ? "single" : "album",
				name: albumName,
				uri: `spotify:album:${albumId}`,
				release_date: `${year}-${month}-${String(1 + Math.floor(rng() * 27)).padStart(2, "0")}`,
				release_date_precision: "day",
				total_tracks: trackCount,
				images: img(coverArt(albums.length + 1)),
				artists: [{ id: artist.id, name: artist.name, uri: artist.uri, type: "artist" }],
				external_urls: { spotify: `https://open.spotify.com/album/${albumId}` },
				label: `${pick(rng, NOUN)} Records`,
				popularity: Math.floor(10 + rng() * 80),
				_trackIds: [] as string[],
			};
			albums.push(albumRaw);
			for (let t = 0; t < trackCount; t++) {
				const id = makeId(rng);
				const feat = rng() < 0.12 ? artists[Math.floor(rng() * artists.length)] : null;
				const name = isSingle && t === 0 ? albumName : rng() < 0.5 ? pick(rng, TITLE_SOLO) : `${pick(rng, TITLE_A)} ${pick(rng, TITLE_B)}`;
				const trackArtists = [{ id: artist.id, name: artist.name, uri: artist.uri, type: "artist" }];
				if (feat && feat.id !== artist.id) trackArtists.push({ id: feat.id, name: feat.name, uri: feat.uri, type: "artist" });
				const raw = {
					id,
					type: "track",
					name,
					uri: `spotify:track:${id}`,
					duration_ms: Math.floor(128_000 + rng() * 200_000),
					explicit: rng() < 0.22,
					popularity: Math.floor(Math.min(100, artist.popularity * (0.55 + rng() * 0.6))),
					preview_url: null,
					track_number: t + 1,
					is_local: false,
					artists: trackArtists,
					album: { ...albumRaw, _trackIds: undefined },
					external_urls: { spotify: `https://open.spotify.com/track/${id}` },
				};
				albumRaw._trackIds.push(id);
				tracks.push(raw);
				affinity.set(id, artistWeight[ai] * (0.3 + rng()));
			}
		}
	});

	const byAffinity = [...tracks].sort((a, b) => (affinity.get(b.id) ?? 0) - (affinity.get(a.id) ?? 0));
	const rankWithNoise = (noise: number, seed: number) => {
		const r = mulberry32(seed);
		return [...tracks]
			.map((t) => ({ id: t.id, score: (affinity.get(t.id) ?? 0) * (1 - noise + r() * noise * 2) }))
			.sort((a, b) => b.score - a.score)
			.map((x) => x.id);
	};
	const artistRank = (trackOrder: string[]) => {
		const score = new Map<string, number>();
		trackOrder.slice(0, 200).forEach((id, i) => {
			const t = tracks.find((x) => x.id === id);
			for (const a of t?.artists ?? []) score.set(a.id, (score.get(a.id) ?? 0) + 1 / (i + 4));
		});
		return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
	};
	const short = rankWithNoise(0.9, 11);
	const medium = rankWithNoise(0.45, 22);
	const long = rankWithNoise(0.2, 33);

	const iso = (msAgo: number) => new Date(DEMO_NOW - msAgo).toISOString();
	const day = 86_400_000;

	const playlists = PLAYLIST_NAMES.map(([name, description], i) => {
		const id = makeId(rng);
		const size = i === 12 ? 1250 : 18 + Math.floor(rng() * 70);
		const pool = i === 12 ? tracks : byAffinity.slice(0, 260);
		const ids: string[] = [];
		const used = new Set<string>();
		while (ids.length < Math.min(size, pool.length)) {
			const t = pool[Math.floor(rng() * pool.length)];
			if (used.has(t.id)) continue;
			used.add(t.id);
			ids.push(t.id);
		}
		const addedAt = ids.map((_, k) => iso(Math.floor((ids.length - k) * (i === 12 ? 1.1 : 9) * day * (0.6 + rng() * 0.8))));
		const owned = i !== 13 && i !== 9;
		return {
			meta: {
				id,
				type: "playlist",
				name,
				description,
				collaborative: i === 6,
				public: i % 3 !== 0,
				uri: `spotify:playlist:${id}`,
				snapshot_id: makeId(rng),
				images: img(coverArt(5000 + i)),
				owner: owned
					? { id: "demo-listener", display_name: "Demo Listener", type: "user" }
					: { id: "stats-curators", display_name: "Stats Curators", type: "user" },
				external_urls: { spotify: `https://open.spotify.com/playlist/${id}` },
				items: { total: ids.length },
			},
			trackIds: ids,
			addedAt,
		};
	});

	const saved = byAffinity.slice(0, 420).map((t, k) => ({ trackId: t.id, addedAt: iso(k * 1.7 * day + rng() * day) }));
	const savedAlbums = albums.filter((a) => a.album_type === "album").slice(0, 24).map((a) => a.id);
	const followed = artistRank(long).slice(0, 22);

	cached = {
		user: {
			id: "demo-listener",
			display_name: "Demo Listener",
			type: "user",
			uri: "spotify:user:demo-listener",
			images: img(coverArt(42, "portrait")),
			followers: { total: 128 },
			external_urls: { spotify: "https://open.spotify.com" },
		},
		artists,
		albums,
		tracks,
		affinity,
		playlists,
		saved,
		savedAlbums,
		followed,
		top: {
			short_term: { tracks: short.slice(0, 50), artists: artistRank(short).slice(0, 50) },
			medium_term: { tracks: medium.slice(0, 50), artists: artistRank(medium).slice(0, 50) },
			long_term: { tracks: long.slice(0, 50), artists: artistRank(long).slice(0, 50) },
		},
	};
	return cached;
}
