/**
 * Listening history, stored column-wise for low memory use.
 *
 * A heavy listener's lifetime export can hold 200k+ plays. As objects that is ~40 MB of heap;
 * as typed arrays plus interned string tables it is ~4 MB, and full-history analytics run in
 * a few milliseconds because they are tight loops over contiguous memory.
 * Plays are kept sorted by `ts` so date ranges are a binary search away.
 */

export const FLAG = {
	skipped: 1,
	shuffle: 2,
	offline: 4,
	incognito: 8,
	/** Play came from the Web API (recently played): ms played is the track length, an estimate. */
	estimated: 16,
	/** Track played to the end. */
	completed: 32,
} as const;

export const UNKNOWN = 255;

export interface TrackMeta {
	/** name */
	n: string;
	/** artist index */
	a: number;
	/** album index */
	al: number;
	/** spotify:track: URI when known */
	u: string | null;
}

export type SourceKind = "extended" | "account" | "api" | "demo";

export interface SourceInfo {
	kind: SourceKind;
	label: string;
	plays: number;
	importedAt: number;
}

export interface Dataset {
	version: 1;
	owner: string;
	tracks: TrackMeta[];
	artists: string[];
	albums: string[];
	platforms: string[];
	countries: string[];
	/** Epoch ms when the play ended. Sorted ascending. */
	ts: Float64Array;
	ms: Uint32Array;
	track: Uint32Array;
	flags: Uint8Array;
	platform: Uint8Array;
	country: Uint8Array;
	sources: SourceInfo[];
	podcastMs: number;
	podcastPlays: number;
	updatedAt: number;
}

export interface RawPlay {
	ts: number;
	ms: number;
	track: string;
	artist: string;
	album: string;
	uri: string | null;
	flags: number;
	platform: string | null;
	country: string | null;
}

export function emptyDataset(owner: string): Dataset {
	return {
		version: 1,
		owner,
		tracks: [],
		artists: [],
		albums: [],
		platforms: [],
		countries: [],
		ts: new Float64Array(0),
		ms: new Uint32Array(0),
		track: new Uint32Array(0),
		flags: new Uint8Array(0),
		platform: new Uint8Array(0),
		country: new Uint8Array(0),
		sources: [],
		podcastMs: 0,
		podcastPlays: 0,
		updatedAt: Date.now(),
	};
}

export function playCount(ds: Dataset): number {
	return ds.ts.length;
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Incrementally merges new plays into a dataset. De-duplicates plays of the same track that
 * end within the same minute (the same play exported twice, or present in both the account
 * and extended exports) and API plays that overlap exported ones.
 */
export class DatasetBuilder {
	private trackIndex = new Map<string, number>();
	private artistIndex = new Map<string, number>();
	private albumIndex = new Map<string, number>();
	private platformIndex = new Map<string, number>();
	private countryIndex = new Map<string, number>();
	private seen = new Set<string>();
	private ts: number[] = [];
	private ms: number[] = [];
	private track: number[] = [];
	private flags: number[] = [];
	private platform: number[] = [];
	private country: number[] = [];
	readonly ds: Dataset;
	added = 0;
	duplicates = 0;

	/**
	 * @param dedupeFrom only plays at or after this time are indexed for duplicate checks.
	 * Small incremental merges (recently played) pass a recent cut-off to stay cheap.
	 */
	constructor(base: Dataset, dedupeFrom = Number.NEGATIVE_INFINITY) {
		this.ds = {
			...base,
			tracks: base.tracks.map((t) => ({ ...t })),
			artists: [...base.artists],
			albums: [...base.albums],
			platforms: [...base.platforms],
			countries: [...base.countries],
			sources: [...base.sources],
		};
		this.ds.artists.forEach((a, i) => this.artistIndex.set(norm(a), i));
		this.ds.albums.forEach((a, i) => this.albumIndex.set(norm(a), i));
		this.ds.platforms.forEach((p, i) => this.platformIndex.set(p, i));
		this.ds.countries.forEach((c, i) => this.countryIndex.set(c, i));
		this.ds.tracks.forEach((t, i) => this.trackIndex.set(`${norm(t.n)}\u0001${norm(this.ds.artists[t.a] ?? "")}`, i));
		for (let i = 0; i < base.ts.length; i++) {
			this.ts.push(base.ts[i]);
			this.ms.push(base.ms[i]);
			this.track.push(base.track[i]);
			this.flags.push(base.flags[i]);
			this.platform.push(base.platform[i]);
			this.country.push(base.country[i]);
			if (base.ts[i] >= dedupeFrom) this.seen.add(`${base.track[i]}:${Math.floor(base.ts[i] / 60_000)}`);
		}
	}

	private intern(map: Map<string, number>, list: string[], value: string, key = norm(value)): number {
		let idx = map.get(key);
		if (idx === undefined) {
			idx = list.length;
			list.push(value.trim());
			map.set(key, idx);
		}
		return idx;
	}

	private small(map: Map<string, number>, list: string[], value: string | null): number {
		if (!value) return UNKNOWN;
		let idx = map.get(value);
		if (idx === undefined) {
			if (list.length >= UNKNOWN) return UNKNOWN;
			idx = list.length;
			list.push(value);
			map.set(value, idx);
		}
		return idx;
	}

	private trackId(p: RawPlay): number {
		const key = `${norm(p.track)}\u0001${norm(p.artist)}`;
		let idx = this.trackIndex.get(key);
		if (idx === undefined) {
			idx = this.ds.tracks.length;
			this.ds.tracks.push({
				n: p.track.trim(),
				a: this.intern(this.artistIndex, this.ds.artists, p.artist || "Unknown artist"),
				al: this.intern(this.albumIndex, this.ds.albums, p.album || "Unknown album"),
				u: p.uri,
			});
			this.trackIndex.set(key, idx);
		} else if (p.uri && !this.ds.tracks[idx].u) {
			this.ds.tracks[idx].u = p.uri;
		}
		return idx;
	}

	/** Returns true when the play was added (not a duplicate). */
	add(p: RawPlay): boolean {
		if (!p.track || !Number.isFinite(p.ts)) return false;
		const t = this.trackId(p);
		const minute = Math.floor(p.ts / 60_000);
		const window = p.flags & FLAG.estimated ? Math.ceil(p.ms / 60_000) + 2 : 1;
		for (let d = -window; d <= window; d++) {
			if (this.seen.has(`${t}:${minute + d}`)) {
				this.duplicates++;
				return false;
			}
		}
		this.seen.add(`${t}:${minute}`);
		this.ts.push(p.ts);
		this.ms.push(Math.max(0, Math.min(p.ms, 0xffffffff)));
		this.track.push(t);
		this.flags.push(p.flags);
		this.platform.push(this.small(this.platformIndex, this.ds.platforms, p.platform));
		this.country.push(this.small(this.countryIndex, this.ds.countries, p.country));
		this.added++;
		return true;
	}

	addPodcast(ms: number): void {
		this.ds.podcastMs += ms;
		this.ds.podcastPlays += 1;
	}

	addSource(source: SourceInfo): void {
		this.ds.sources.push(source);
	}

	finish(): Dataset {
		const n = this.ts.length;
		const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => this.ts[a] - this.ts[b]);
		const ds = this.ds;
		ds.ts = new Float64Array(n);
		ds.ms = new Uint32Array(n);
		ds.track = new Uint32Array(n);
		ds.flags = new Uint8Array(n);
		ds.platform = new Uint8Array(n);
		ds.country = new Uint8Array(n);
		for (let i = 0; i < n; i++) {
			const j = order[i];
			ds.ts[i] = this.ts[j];
			ds.ms[i] = this.ms[j];
			ds.track[i] = this.track[j];
			ds.flags[i] = this.flags[j];
			ds.platform[i] = this.platform[j];
			ds.country[i] = this.country[j];
		}
		ds.updatedAt = Date.now();
		return ds;
	}
}

/** Index of the first play with ts >= t (binary search; plays are sorted). */
export function lowerBound(ts: Float64Array, t: number): number {
	let lo = 0;
	let hi = ts.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (ts[mid] < t) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

export function rangeIndices(ds: Dataset, from?: number, to?: number): [number, number] {
	const start = from === undefined ? 0 : lowerBound(ds.ts, from);
	const end = to === undefined ? ds.ts.length : lowerBound(ds.ts, to);
	return [start, end];
}
