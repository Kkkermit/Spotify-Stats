/**
 * Keeps a running log of plays from the Web API's "recently played" (last 50) so the app
 * builds up real history over time, even without an export.
 */
import { getRecentlyPlayed } from "../spotify/endpoints";
import type { RecentPlay } from "../spotify/types";
import { DatasetBuilder, FLAG, type Dataset } from "./dataset";
import { historySession, mutate, StaleSessionError } from "./store";

export function mergeRecentPlays(base: Dataset, plays: RecentPlay[]): { dataset: Dataset; added: number } {
	const music = plays.filter((p) => p.track.kind === "track" && Number.isFinite(Date.parse(p.playedAt)));
	if (music.length === 0) return { dataset: base, added: 0 };
	const earliest = Math.min(...music.map((p) => Date.parse(p.playedAt)));
	const builder = new DatasetBuilder(base, earliest - 2 * 3_600_000);
	for (const p of music) {
		builder.add({
			ts: Date.parse(p.playedAt),
			ms: p.track.durationMs,
			track: p.track.name,
			artist: p.track.artists[0]?.name ?? "Unknown artist",
			album: p.track.album.name,
			uri: p.track.uri || null,
			flags: FLAG.estimated,
			platform: null,
			country: null,
		});
	}
	if (builder.added === 0) return { dataset: base, added: 0 };
	const apiSource = builder.ds.sources.find((s) => s.kind === "api");
	if (apiSource) {
		apiSource.plays += builder.added;
		apiSource.importedAt = Date.now();
	} else {
		builder.addSource({ kind: "api", label: "Tracked by this app", plays: builder.added, importedAt: Date.now() });
	}
	const added = builder.added;
	return { dataset: builder.finish(), added };
}

let syncing = false;

/** Fetch recently played and merge it into `owner`'s history. Returns how many plays were new. */
export async function syncRecentPlays(owner: string): Promise<number> {
	if (syncing || owner === "demo") return 0;
	syncing = true;
	const session = historySession();
	try {
		const plays = await getRecentlyPlayed({ limit: 50 });
		let added = 0;
		await mutate(owner, (base) => {
			const result = mergeRecentPlays(base, plays);
			added = result.added;
			return result.added > 0 ? result.dataset : null;
		}, session);
		return added;
	} catch (err) {
		if (err instanceof StaleSessionError) return 0;
		throw err;
	} finally {
		syncing = false;
	}
}
