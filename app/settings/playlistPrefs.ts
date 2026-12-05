import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";

const PLAYLIST_SORTS = ["position", "title", "artist", "album", "added", "duration"] as const;
export type PlaylistSort = (typeof PLAYLIST_SORTS)[number];

interface Prefs {
	sort: PlaylistSort;
	desc: boolean;
}

/** How many playlists' choices are kept (oldest forgotten first). */
const MAX = 300;

interface Store {
	byId: Record<string, Prefs & { at: number }>;
	set: (id: string, prefs: Prefs) => void;
}

/** The sort order picked for each playlist, remembered across visits and restarts. */
const usePlaylistPrefs = create<Store>()(
	persist(
		(set) => ({
			byId: {},
			set: (id, prefs) =>
				set((s) => {
					const byId = { ...s.byId, [id]: { ...prefs, at: Date.now() } };
					const ids = Object.keys(byId);
					if (ids.length > MAX) ids.sort((a, b) => byId[a].at - byId[b].at).slice(0, ids.length - MAX).forEach((k) => delete byId[k]);
					return { byId };
				}),
		}),
		{
			name: "ss.playlist-sort",
			version: 1,
			migrate: anyVersion,
			storage: createJSONStorage(() => appStorage),
			partialize: (s) => ({ byId: s.byId }),
			// Storage can hold anything: keep only well-formed entries.
			merge: (persisted, current) => {
				const raw = (persisted as { byId?: unknown } | undefined)?.byId;
				const byId: Store["byId"] = {};
				if (raw && typeof raw === "object") {
					for (const [id, v] of Object.entries(raw as Record<string, Partial<Prefs & { at: number }>>)) {
						// Assigned, "__proto__" would replace the object's prototype rather than add a playlist.
						if (id !== "__proto__" && v && PLAYLIST_SORTS.includes(v.sort as PlaylistSort) && typeof v.desc === "boolean") byId[id] = { sort: v.sort as PlaylistSort, desc: v.desc, at: Number(v.at) || 0 };
					}
				}
				return { ...current, byId };
			},
		},
	),
);
followOtherTabs(usePlaylistPrefs);

export function usePlaylistSort(id: string | undefined): { sort: PlaylistSort; desc: boolean; setSort: (sort: PlaylistSort) => void; setDesc: (desc: boolean) => void } {
	const prefs = usePlaylistPrefs((s) => (id ? s.byId[id] : undefined));
	const save = usePlaylistPrefs((s) => s.set);
	const sort = prefs?.sort ?? "position";
	const desc = prefs?.desc ?? false;
	return {
		sort,
		desc,
		setSort: (next) => {
			if (id) save(id, { sort: next, desc });
		},
		setDesc: (next) => {
			if (id) save(id, { sort, desc: next });
		},
	};
}
