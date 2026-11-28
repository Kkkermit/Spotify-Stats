import { FLAG, rangeIndices, type Dataset } from "./dataset";

/** Neutralise spreadsheet formulas (CSV injection) and quote fields that need it. */
export function csvField(raw: string): string {
	const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
	return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Plays as CSV, optionally only those that ended in [from, to). */
export function toCsv(ds: Dataset, from?: number, to?: number): string {
	const [s, e] = rangeIndices(ds, from, to);
	const lines = ["played_at,track,artist,album,ms_played,spotify_uri,skipped,shuffle,platform,country"];
	for (let i = s; i < e; i++) {
		const t = ds.tracks[ds.track[i]];
		lines.push(
			[
				new Date(ds.ts[i]).toISOString(),
				csvField(t.n),
				csvField(ds.artists[t.a]),
				csvField(ds.albums[t.al]),
				ds.ms[i],
				csvField(t.u ?? ""),
				ds.flags[i] & FLAG.skipped ? 1 : 0,
				ds.flags[i] & FLAG.shuffle ? 1 : 0,
				csvField(ds.platforms[ds.platform[i]] ?? ""),
				csvField(ds.countries[ds.country[i]] ?? ""),
			].join(","),
		);
	}
	return lines.join("\n");
}

export function downloadText(name: string, text: string, type = "text/csv;charset=utf-8"): void {
	const url = URL.createObjectURL(new Blob([text], { type }));
	const a = document.createElement("a");
	a.href = url;
	a.download = name;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
