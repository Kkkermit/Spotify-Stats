/**
 * Keeps a running log of plays from the Web API's "recently played" (last 50) so the app
 * builds up real history over time, even without an export.
 */
import { getRecentlyPlayed } from "../spotify/endpoints";
import type { RecentPlay } from "../spotify/types";
import { DatasetBuilder, emptyDataset, FLAG, type Dataset } from "./dataset";
import { useHistory } from "./store";

export function mergeRecentPlays(base: Dataset, plays: RecentPlay[]): { dataset: Dataset; added: number } {
	const music = plays.filter((p) => p.track.kind === "track");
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

export async function syncRecentPlays(owner: string): Promise<number> {
	if (syncing || owner === "demo") return 0;
	syncing = true;
	try {
		const store = useHistory.getState();
		if (store.owner !== owner || store.status !== "ready") await store.load(owner);
		const base = useHistory.getState().dataset ?? emptyDataset(owner);
		const plays = await getRecentlyPlayed({ limit: 50 });
		const { dataset, added } = mergeRecentPlays(base, plays);
		if (added > 0) await useHistory.getState().replace(dataset);
		return added;
	} finally {
		syncing = false;
	}
}
