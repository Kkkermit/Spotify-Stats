/**
 * The desktop app's listening-history database (`src-tauri/src/history.rs`) for the fake desktop
 * (`fake-desktop.ts`). It is kept in the test, outside the page, so it outlasts reloads the way
 * the real file outlasts the WebView, and it answers like the shell:
 *
 * - `history_load`: the account's history in the binary load format ("SSH1", docs/DATABASE.md,
 *   `decodeHistory` in app/history/sqlite.ts), or nothing when there is none;
 * - `history_apply`: a whole history (`replace`, with the parts `history_stage` held back) or a
 *   difference, refused with "history_changed" unless the account holds what it was computed
 *   from (`expect`);
 * - `history_stage`: part of a rewrite, dropped by the next first part or a finish that doesn't
 *   match (it is the shell's process that keeps them, so a reload doesn't);
 * - `history_delete` and `history_info`.
 */

/** A play as the UI sends it (`PlayRow` in app/history/diff.ts). */
export type PlayRow = [
	endedAt: number,
	msPlayed: number,
	name: string,
	artist: string,
	album: string,
	uri: string | null,
	flags: number,
	platform: string | null,
	country: string | null,
	image: string | null,
	durationMs: number | null,
];

export interface HistoryMeta {
	sources: unknown[];
	podcastMs: number;
	podcastPlays: number;
	updatedAt: number;
	extras?: Record<string, unknown>;
}

interface Change {
	replace: boolean;
	insert: PlayRow[];
	delete: PlayRow[];
	meta: HistoryMeta;
	staged?: { id: string; plays: number };
	expect?: { plays: number; updatedAt: number };
}

interface StoredPlay {
	/** Insertion order: plays sharing a time load in the order they were saved. */
	id: number;
	row: PlayRow;
}

interface Account extends HistoryMeta {
	plays: StoredPlay[];
	extras: Record<string, unknown>;
}

/** The shell's answers to a finish whose parts aren't all there, and to a stale difference. */
export const INTERRUPTED = "The save was interrupted before all of it arrived. It starts again with the next save.";
export const CHANGED = "history_changed";

const UNKNOWN = 255;

const songKey = (r: PlayRow) => `${r[5] || ""}\u0001${r[2]}\u0001${r[3]}\u0001${r[4]}`;
/** What identifies one play, as the shell deletes them. */
const playKey = (r: PlayRow) =>
	`${Math.trunc(r[0])}\u0002${Math.trunc(r[1])}\u0002${songKey(r)}\u0002${r[6]}\u0002${r[7] || ""}\u0002${r[8] || ""}`;

export class FakeHistoryDb {
	private accounts = new Map<string, Account>();
	private songs = new Map<string, { image: string | null; duration: number | null }>();
	private staging: { owner: string; id: string; rows: PlayRow[] } | null = null;
	private nextId = 1;
	/** Accounts whose history the database answers damaged (`setCorrupt`). */
	private corrupt = new Set<string>();

	constructor(initial: Record<string, PlayRow[]> = {}) {
		for (const [owner, rows] of Object.entries(initial)) this.set(owner, rows);
	}

	/** Store `rows` as `owner`'s whole history, as if the app had saved it. */
	set(owner: string, rows: PlayRow[], meta: Partial<HistoryMeta> = {}): void {
		this.accounts.set(owner, {
			sources: [{ kind: "api", label: "Tracked by this app", plays: rows.length, importedAt: 1 }],
			podcastMs: 0,
			podcastPlays: 0,
			updatedAt: 1_700_000_000_000,
			extras: {},
			...meta,
			plays: [],
		});
		this.insert(this.accounts.get(owner)!, rows);
	}

	/**
	 * Saves (`history_apply`, `history_stage`) that are made but answered with an error, as if the
	 * answer never reached the page: the next `n`.
	 */
	lostAnswers = 0;

	/** Answer `owner`'s history damaged (cut short) from now on, or as it is again. */
	setCorrupt(owner: string, corrupt: boolean): void {
		if (corrupt) this.corrupt.add(owner);
		else this.corrupt.delete(owner);
	}

	/** `owner`'s plays as stored, oldest first, or null when the account has no history. */
	plays(owner: string): PlayRow[] | null {
		const account = this.accounts.get(owner);
		return account ? sorted(account.plays).map((p) => p.row) : null;
	}

	meta(owner: string): HistoryMeta | null {
		const account = this.accounts.get(owner);
		if (!account) return null;
		const { sources, podcastMs, podcastPlays, updatedAt, extras } = account;
		return { sources, podcastMs, podcastPlays, updatedAt, extras };
	}

	load(owner: string): number[] {
		const account = this.accounts.get(owner);
		if (!account) return [];
		const bytes = this.encode(account);
		return Array.from(this.corrupt.has(owner) ? bytes.subarray(0, bytes.length - 3) : bytes);
	}

	apply(owner: string, change: Change): number {
		if (change.staged && !change.replace) throw "Only a full rewrite can finish staged plays.";
		let account = this.accounts.get(owner);
		if (change.expect) {
			const holds =
				account &&
				account.plays.length === change.expect.plays &&
				(account.updatedAt <= 0 || Math.trunc(account.updatedAt) === Math.trunc(change.expect.updatedAt));
			if (!holds) throw CHANGED;
		}
		let staged: PlayRow[] = [];
		if (change.staged) {
			const s = this.staging;
			this.staging = null;
			if (!s || s.owner !== owner || s.id !== change.staged.id || s.rows.length !== change.staged.plays)
				throw INTERRUPTED;
			staged = s.rows;
		}
		const extras = change.meta.extras;
		account ??= { sources: [], podcastMs: 0, podcastPlays: 0, updatedAt: 0, extras: {}, plays: [] };
		account.sources = change.meta.sources;
		account.podcastMs = Math.max(0, change.meta.podcastMs);
		account.podcastPlays = Math.max(0, change.meta.podcastPlays);
		account.updatedAt = change.meta.updatedAt;
		if (extras && typeof extras === "object") account.extras = extras;
		if (change.replace) account.plays = [];
		else {
			for (const row of change.delete) {
				const key = playKey(row);
				const i = account.plays.findIndex((p) => playKey(p.row) === key);
				if (i !== -1) account.plays.splice(i, 1);
			}
		}
		this.insert(account, [...staged, ...change.insert]);
		this.accounts.set(owner, account);
		return account.plays.length;
	}

	stage(owner: string, part: { id: string; first: boolean; insert: PlayRow[] }): number {
		if (part.first) this.staging = { owner, id: part.id, rows: [] };
		else if (!this.staging || this.staging.owner !== owner || this.staging.id !== part.id) throw INTERRUPTED;
		this.staging!.rows.push(...part.insert);
		return this.staging!.rows.length;
	}

	delete(owner: string): void {
		this.staging = null;
		this.accounts.delete(owner);
	}

	info(): { plays: number; songs: number; bytes: number } {
		let plays = 0;
		const songs = new Set<string>();
		for (const account of this.accounts.values()) {
			plays += account.plays.length;
			for (const p of account.plays) songs.add(songKey(p.row));
		}
		return { plays, songs: songs.size, bytes: 4096 + plays * 64 };
	}

	private insert(account: Account, rows: PlayRow[]) {
		for (const row of rows) {
			const song = this.songs.get(songKey(row)) ?? { image: null, duration: null };
			// The latest artwork and length a save knows win; unknown ones keep what is stored.
			song.image = row[9] || song.image;
			song.duration = row[10] && row[10] > 0 ? row[10] : song.duration;
			this.songs.set(songKey(row), song);
			account.plays.push({ id: this.nextId++, row: [...row] as PlayRow });
		}
	}

	/** `history_load`'s answer for an account (`load` and `encode` in history.rs). */
	private encode(account: Account): Uint8Array {
		const plays = sorted(account.plays);
		const tracks: [string, number, number, string | null, string | null, number | null][] = [];
		const trackOf = new Map<string, number>();
		const table = () => {
			const names: string[] = [];
			const index = new Map<string, number>();
			return {
				names,
				intern(name: string) {
					if (!index.has(name)) index.set(name, names.push(name) - 1);
					return index.get(name)!;
				},
				byte(name: string | null) {
					if (!name || (names.length >= UNKNOWN && !index.has(name))) return UNKNOWN;
					return this.intern(name);
				},
			};
		};
		const artists = table();
		const albums = table();
		const platforms = table();
		const countries = table();
		const n = plays.length;
		const ts = new Float64Array(n);
		const ms = new Uint32Array(n);
		const track = new Uint32Array(n);
		const flags = new Uint8Array(n);
		const platform = new Uint8Array(n);
		const country = new Uint8Array(n);
		plays.forEach(({ row }, i) => {
			const key = songKey(row);
			let t = trackOf.get(key);
			if (t === undefined) {
				const song = this.songs.get(key);
				t =
					tracks.push([
						row[2],
						artists.intern(row[3]),
						albums.intern(row[4]),
						row[5] || null,
						song?.image ?? null,
						song?.duration ?? null,
					]) - 1;
				trackOf.set(key, t);
			}
			ts[i] = Math.trunc(row[0]);
			ms[i] = Math.trunc(row[1]);
			track[i] = t;
			flags[i] = row[6];
			platform[i] = platforms.byte(row[7]);
			country[i] = countries.byte(row[8]);
		});
		const header = JSON.stringify({
			n,
			tracks,
			artists: artists.names,
			albums: albums.names,
			platforms: platforms.names,
			countries: countries.names,
			sources: account.sources,
			podcastMs: account.podcastMs,
			podcastPlays: account.podcastPlays,
			updatedAt: account.updatedAt,
			extras: account.extras,
		});
		const json = new TextEncoder().encode(header);
		const headerLength = Math.ceil((8 + json.length) / 8) * 8 - 8;
		const out = new Uint8Array(8 + headerLength + n * 19);
		out.set(new TextEncoder().encode("SSH1"));
		new DataView(out.buffer).setUint32(4, headerLength, true);
		out.fill(0x20, 8, 8 + headerLength);
		out.set(json, 8);
		let off = 8 + headerLength;
		for (const column of [ts, ms, track, flags, platform, country]) {
			out.set(new Uint8Array(column.buffer), off);
			off += column.byteLength;
		}
		return out;
	}
}

function sorted(plays: StoredPlay[]): StoredPlay[] {
	return [...plays].sort((a, b) => a.row[0] - b.row[0] || a.id - b.id);
}
