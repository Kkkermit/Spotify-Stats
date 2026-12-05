/**
 * Keeps a running log of plays from the Web API's "recently played" (last 50) so the app
 * builds up real history over time, even without an export.
 */
import { create } from "zustand";
import { getRecentlyPlayed } from "../spotify/endpoints";
import { pickImage } from "../lib/images";
import type { RecentPlay } from "../spotify/types";
import { DatasetBuilder, FLAG, UNKNOWN_ARTIST, type Dataset } from "./dataset";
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
			artist: p.track.artists[0]?.name ?? UNKNOWN_ARTIST,
			album: p.track.album.name,
			uri: p.track.uri || null,
			flags: FLAG.estimated,
			platform: null,
			country: null,
			image: pickImage(p.track.album.images, 300) ?? null,
			duration: p.track.durationMs,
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

export interface SyncStatus {
	/** When plays were last fetched and saved successfully. */
	lastSync: number | null;
	/** New plays found by the last sync. */
	lastAdded: number;
	syncing: boolean;
	error: string | null;
	/** The error came from saving the plays (the database), not from asking Spotify for them. */
	saveFailed: boolean;
}

/** For the save status ("New plays saved 2 minutes ago", "Save new plays now"). Reset on every session change. */
export const useSyncStatus = create<SyncStatus>(() => ({ lastSync: null, lastAdded: 0, syncing: false, error: null, saveFailed: false }));

export function resetSyncStatus(): void {
	useSyncStatus.setState({ lastSync: null, lastAdded: 0, syncing: false, error: null, saveFailed: false });
}

/** The sync in flight and the history session it belongs to (one at a time per session). */
let inFlight: { session: number; promise: Promise<number> } | null = null;

/**
 * Fetch recently played and merge it into `owner`'s history. Returns how many plays were new.
 * Spotify only shares the last 50 plays, so this runs on start-up, every few minutes and after
 * each song while the app is open (including in the tray), and a history export fills older gaps.
 */
export function syncRecentPlays(owner: string): Promise<number> {
	if (owner === "demo") return Promise.resolve(0);
	const session = historySession();
	// Asked again while one runs ("Save new plays now" during an automatic sync): its answer is
	// this one's too, not "nothing new". One still finishing for the previous account doesn't hold
	// up the new one's: it can only end in StaleSessionError.
	if (inFlight?.session === session) return inFlight.promise;
	const promise = runSync(owner, session).finally(() => {
		if (inFlight?.promise === promise) inFlight = null;
	});
	inFlight = { session, promise };
	return promise;
}

async function runSync(owner: string, session: number): Promise<number> {
	useSyncStatus.setState({ syncing: true });
	let saving = false;
	try {
		const plays = await getRecentlyPlayed();
		let added = 0;
		saving = true;
		await mutate(owner, (base) => {
			const result = mergeRecentPlays(base, plays);
			added = result.added;
			return result.added > 0 ? result.dataset : null;
		}, session);
		if (historySession() === session) useSyncStatus.setState({ lastSync: Date.now(), lastAdded: added, error: null, saveFailed: false });
		return added;
	} catch (err) {
		if (err instanceof StaleSessionError) return 0;
		if (historySession() === session) useSyncStatus.setState({ error: err instanceof Error ? err.message : String(err), saveFailed: saving });
		throw err;
	} finally {
		if (historySession() === session) useSyncStatus.setState({ syncing: false });
	}
}
