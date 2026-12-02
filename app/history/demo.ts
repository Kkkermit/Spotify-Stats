/**
 * Synthetic ~3-year listening history over the fictional demo catalogue, with realistic
 * daily rhythms, sessions, skips, shuffle, devices and changing tastes, so every insight
 * in demo mode has something to show.
 */
import { demoCatalog, mulberry32 } from "../spotify/demo/data";
import { DatasetBuilder, emptyDataset, FLAG, type Dataset } from "./dataset";

const PODCASTS = ["Morning Signal", "Field Notes Weekly", "The Long Commute"];

const HOUR_WEIGHTS = [0.3, 0.15, 0.08, 0.04, 0.03, 0.06, 0.4, 1.1, 1.6, 1.2, 0.9, 0.9, 1.3, 1.2, 0.9, 0.9, 1.1, 1.5, 1.8, 1.7, 1.6, 1.5, 1.1, 0.6];
const PLATFORMS: [string, number][] = [
	["Windows", 0.38],
	["Android", 0.3],
	["iOS", 0.1],
	["Speaker / Cast", 0.1],
	["Web player", 0.07],
	["Car", 0.05],
];
const COUNTRIES: [string, number][] = [
	["GB", 0.86],
	["ES", 0.05],
	["FR", 0.04],
	["US", 0.03],
	["NL", 0.02],
];

function weighted<T>(rng: () => number, items: [T, number][]): T {
	const total = items.reduce((n, [, w]) => n + w, 0);
	let r = rng() * total;
	for (const [item, w] of items) {
		r -= w;
		if (r <= 0) return item;
	}
	return items[items.length - 1][0];
}

export function generateDemoDataset(now = Date.now()): Dataset {
	const cat = demoCatalog();
	const rng = mulberry32(7);
	const builder = new DatasetBuilder(emptyDataset("demo"));
	const tracks = cat.tracks;

	// Four "eras" with different favourite artists, so tastes visibly drift over time.
	const eras = [0, 1, 2, 3].map((era) => {
		const r = mulberry32(100 + era);
		const artistBoost = new Map<string, number>();
		for (const a of cat.artists) artistBoost.set(a.id, r() < 0.18 ? 3 + r() * 5 : 0.3 + r());
		const weights = tracks.map((t) => (cat.affinity.get(t.id) ?? 0.01) * (artistBoost.get(t.artists[0].id) ?? 1) + 0.002);
		const cumulative = new Float64Array(weights.length);
		let sum = 0;
		weights.forEach((w, i) => {
			sum += w;
			cumulative[i] = sum;
		});
		return { cumulative, sum };
	});

	const pickTrack = (era: number) => {
		const { cumulative, sum } = eras[era];
		const target = rng() * sum;
		let lo = 0;
		let hi = cumulative.length - 1;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (cumulative[mid] < target) lo = mid + 1;
			else hi = mid;
		}
		return tracks[lo];
	};

	const prng = mulberry32(7_777);
	const DAY = 86_400_000;
	const days = 3 * 365 + 40;
	const start = new Date(now - days * DAY);
	start.setHours(0, 0, 0, 0);
	const hourTable: [number, number][] = HOUR_WEIGHTS.map((w, h) => [h, w]);

	// Up to and including today (plays after `now` are cut below), so the newest periods always have plays.
	for (let d = 0; d <= days; d++) {
		const dayStart = start.getTime() + d * DAY;
		if (dayStart > now) break;
		const date = new Date(dayStart);
		const weekend = date.getDay() === 0 || date.getDay() === 6;
		const season = 1 + 0.25 * Math.sin((date.getMonth() / 12) * Math.PI * 2);
		const growth = 0.7 + (d / days) * 0.6;
		// Podcasts on some weekday mornings and an audiobook at night, from their own random
		// stream so they don't change the generated music.
		if (!weekend && prng() < 0.4) {
			const show = PODCASTS[Math.floor(prng() * PODCASTS.length)];
			const ms = Math.floor((18 + prng() * 30) * 60_000);
			const end = dayStart + (8 + prng()) * 3_600_000;
			if (end <= now) builder.addPodcast(ms, end, show, "podcast");
		}
		if (d > days - 120 && prng() < 0.15) {
			const ms = Math.floor((20 + prng() * 25) * 60_000);
			const end = dayStart + (22 + prng()) * 3_600_000;
			if (end <= now) builder.addPodcast(ms, end, "The Quiet Orchard", "audiobook");
		}
		// A few days without music, but never the last two: "Last 24 hours" must never be empty.
		if (rng() < 0.06 && d < days - 1) continue;
		const era = Math.min(3, Math.floor((d / days) * 4));
		const sessions = 1 + Math.floor(rng() * (weekend ? 4 : 3));
		const platform = weighted(rng, PLATFORMS);
		const country = weighted(rng, COUNTRIES);

		for (let s = 0; s < sessions; s++) {
			const hour = weighted(rng, hourTable);
			let t = dayStart + hour * 3_600_000 + Math.floor(rng() * 3_600_000);
			const length = Math.max(2, Math.round((4 + rng() * 14) * season * growth * (weekend ? 1.2 : 1)));
			const shuffle = rng() < 0.45;
			const sessionPlatform = rng() < 0.75 ? platform : weighted(rng, PLATFORMS);
			let obsession = rng() < 0.03 ? pickTrack(era) : null;
			for (let k = 0; k < length; k++) {
				const track = obsession && rng() < 0.6 ? obsession : pickTrack(era);
				if (obsession && rng() < 0.1) obsession = null;
				const skipped = rng() < (shuffle ? 0.24 : 0.13);
				const ms = skipped ? 4000 + Math.floor(rng() * 40_000) : rng() < 0.9 ? track.duration_ms : Math.floor(track.duration_ms * (0.5 + rng() * 0.4));
				t += ms + Math.floor(rng() * 4000);
				if (t > now) break;
				let flags = 0;
				if (skipped) flags |= FLAG.skipped;
				if (shuffle) flags |= FLAG.shuffle;
				if (!skipped && ms === track.duration_ms) flags |= FLAG.completed;
				if (rng() < 0.04) flags |= FLAG.offline;
				builder.add({
					ts: t,
					ms,
					track: track.name,
					artist: track.artists[0].name,
					album: track.album.name,
					uri: track.uri,
					flags,
					platform: sessionPlatform,
					country,
				});
			}
		}
	}
	builder.addSource({ kind: "demo", label: "Sample data", plays: builder.added, importedAt: now });
	return builder.finish();
}
