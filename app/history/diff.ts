/**
 * What changed between two versions of a dataset, as play rows, so the desktop database can
 * save a sync of a few new plays without rewriting a 300k-play history.
 */
import type { Dataset } from "./dataset";

/** [endedAt, msPlayed, name, artist, album, uri, flags, platform, country, image, durationMs] */
export type PlayRow = [number, number, string, string, string, string | null, number, string | null, string | null, string | null, number | null];

export function rowAt(ds: Dataset, i: number): PlayRow {
	const t = ds.tracks[ds.track[i]];
	return [
		ds.ts[i],
		ds.ms[i],
		t.n,
		ds.artists[t.a] ?? "",
		ds.albums[t.al] ?? "",
		t.u,
		ds.flags[i],
		ds.platforms[ds.platform[i]] ?? null,
		ds.countries[ds.country[i]] ?? null,
		t.i ?? null,
		t.d ?? null,
	];
}

export function allRows(ds: Dataset, from = 0, to = ds.ts.length): PlayRow[] {
	const out: PlayRow[] = [];
	for (let i = from; i < to; i++) out.push(rowAt(ds, i));
	return out;
}

/** Song identity, matching the database's unique key (uri, name, artist, album). */
function trackKeys(ds: Dataset): string[] {
	return ds.tracks.map((t) => `${t.u ?? ""}\u0001${t.n}\u0001${ds.artists[t.a] ?? ""}\u0001${ds.albums[t.al] ?? ""}`);
}

/**
 * Plays to delete from `prev` and insert from `next`. Both are sorted by time, so this is a
 * single linear walk; plays sharing a timestamp are matched as a multiset.
 */
export function diffDatasets(prev: Dataset, next: Dataset): { insert: PlayRow[]; delete: PlayRow[] } {
	const pk = trackKeys(prev);
	const nk = trackKeys(next);
	const same = (i: number, j: number) =>
		prev.ms[i] === next.ms[j] &&
		prev.flags[i] === next.flags[j] &&
		pk[prev.track[i]] === nk[next.track[j]] &&
		(prev.platforms[prev.platform[i]] ?? null) === (next.platforms[next.platform[j]] ?? null) &&
		(prev.countries[prev.country[i]] ?? null) === (next.countries[next.country[j]] ?? null);
	const insert: PlayRow[] = [];
	const remove: PlayRow[] = [];
	let i = 0;
	let j = 0;
	const n1 = prev.ts.length;
	const n2 = next.ts.length;
	while (i < n1 && j < n2) {
		const a = prev.ts[i];
		const b = next.ts[j];
		if (a < b) remove.push(rowAt(prev, i++));
		else if (b < a) insert.push(rowAt(next, j++));
		else {
			let i2 = i;
			let j2 = j;
			while (i2 < n1 && prev.ts[i2] === a) i2++;
			while (j2 < n2 && next.ts[j2] === a) j2++;
			if (i2 - i === 1 && j2 - j === 1) {
				if (!same(i, j)) {
					remove.push(rowAt(prev, i));
					insert.push(rowAt(next, j));
				}
			} else {
				const used = new Uint8Array(j2 - j);
				for (let x = i; x < i2; x++) {
					let matched = false;
					for (let y = j; y < j2; y++) {
						if (!used[y - j] && same(x, y)) {
							used[y - j] = 1;
							matched = true;
							break;
						}
					}
					if (!matched) remove.push(rowAt(prev, x));
				}
				for (let y = j; y < j2; y++) if (!used[y - j]) insert.push(rowAt(next, y));
			}
			i = i2;
			j = j2;
		}
	}
	while (i < n1) remove.push(rowAt(prev, i++));
	while (j < n2) insert.push(rowAt(next, j++));
	return { insert, delete: remove };
}
