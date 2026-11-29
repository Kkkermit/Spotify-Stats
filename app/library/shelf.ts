/**
 * Your own organising of playlists: folders, and up to four pins (playlists or folders) in the
 * sidebar. Kept on this device, per Spotify account (and separately for the demo), because
 * Spotify's Web API doesn't expose the folders you make in the Spotify app.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { followOtherTabs } from "../lib/storage";
import { useAuth } from "../spotify/auth";
import { useMe } from "../spotify/queries";
import type { Playlist } from "../spotify/types";

export const MAX_PINS = 4;
const MAX_FOLDERS = 50;
const MAX_NAME = 60;

export interface PinRef {
	kind: "playlist" | "folder";
	id: string;
}

export interface Folder {
	id: string;
	name: string;
	/** Playlist ids, in the order they were added. */
	playlists: string[];
}

/** What the sidebar needs to show a pinned playlist without loading your whole library. */
export interface PlaylistLabel {
	name: string;
	image?: string;
}

/** The parts of a playlist the shelf works with. */
export type PlaylistLike = Pick<Playlist, "id" | "name" | "images">;

export interface Shelf {
	pins: PinRef[];
	folders: Folder[];
	labels: Record<string, PlaylistLabel>;
}

const EMPTY: Shelf = { pins: [], folders: [], labels: {} };

export type PinResult = "pinned" | "unpinned" | "full";

interface Store {
	byAccount: Record<string, Shelf>;
	togglePin: (account: string, pin: PinRef, label?: PlaylistLabel) => PinResult;
	movePin: (account: string, pin: PinRef, by: -1 | 1) => void;
	/** Put a pin at this position (0 is the top), shifting the others. */
	movePinTo: (account: string, pin: PinRef, index: number) => void;
	createFolder: (account: string, name: string, playlists?: string[], labels?: Record<string, PlaylistLabel>) => Folder | null;
	renameFolder: (account: string, id: string, name: string) => void;
	deleteFolder: (account: string, id: string) => void;
	setInFolder: (account: string, folderId: string, playlistId: string, inFolder: boolean, label?: PlaylistLabel) => void;
	rememberLabels: (account: string, playlists: PlaylistLike[]) => void;
}

const samePin = (a: PinRef, b: PinRef) => a.kind === b.kind && a.id === b.id;
const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

/** The name, and the smallest picture that is still sharp at sidebar size. */
function labelOf(p: Pick<Playlist, "name" | "images">): PlaylistLabel {
	const bySize = [...p.images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
	return { name: p.name, image: bySize.find((i) => (i.width ?? 64) >= 64)?.url ?? p.images[0]?.url };
}

function newId(): string {
	return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
}

/** Storage can hold anything: keep only well-formed data. */
export function sanitizeShelf(raw: unknown): Shelf {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const str = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
	const folders: Folder[] = (Array.isArray(r.folders) ? r.folders : [])
		.filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object")
		.filter((f) => str(f.id, 40) && str(f.name, MAX_NAME))
		.slice(0, MAX_FOLDERS)
		.map((f) => ({ id: f.id as string, name: f.name as string, playlists: [...new Set((Array.isArray(f.playlists) ? f.playlists : []).filter((p): p is string => str(p, 64)))].slice(0, 1000) }));
	const folderIds = new Set(folders.map((f) => f.id));
	const pins: PinRef[] = [];
	for (const p of Array.isArray(r.pins) ? r.pins : []) {
		const pin = p as Partial<PinRef>;
		if (!(pin && (pin.kind === "playlist" || pin.kind === "folder") && str(pin.id, 64))) continue;
		const ref: PinRef = { kind: pin.kind, id: pin.id };
		if (ref.kind === "folder" && !folderIds.has(ref.id)) continue;
		if (!pins.some((x) => samePin(x, ref)) && pins.length < MAX_PINS) pins.push(ref);
	}
	const labels: Record<string, PlaylistLabel> = {};
	if (r.labels && typeof r.labels === "object") {
		for (const [id, l] of Object.entries(r.labels as Record<string, Partial<PlaylistLabel>>).slice(0, 2000)) {
			if (str(id, 64) && l && str(l.name, 300)) labels[id] = { name: l.name, image: str(l.image, 2000) && /^https:\/\//.test(l.image) ? l.image : undefined };
		}
	}
	return { pins, folders, labels };
}

export const useShelfStore = create<Store>()(
	persist(
		(set, get) => {
			const update = (account: string, fn: (s: Shelf) => Shelf) => set((st) => ({ byAccount: { ...st.byAccount, [account]: fn(st.byAccount[account] ?? EMPTY) } }));
			return {
				byAccount: {},
				togglePin: (account, pin, label) => {
					const shelf = get().byAccount[account] ?? EMPTY;
					if (shelf.pins.some((p) => samePin(p, pin))) {
						update(account, (s) => ({ ...s, pins: s.pins.filter((p) => !samePin(p, pin)) }));
						return "unpinned";
					}
					if (shelf.pins.length >= MAX_PINS) return "full";
					update(account, (s) => ({ ...s, pins: [...s.pins, pin], labels: label && pin.kind === "playlist" ? { ...s.labels, [pin.id]: label } : s.labels }));
					return "pinned";
				},
				movePin: (account, pin, by) =>
					update(account, (s) => {
						const i = s.pins.findIndex((p) => samePin(p, pin));
						const j = i + by;
						if (i < 0 || j < 0 || j >= s.pins.length) return s;
						const pins = [...s.pins];
						[pins[i], pins[j]] = [pins[j], pins[i]];
						return { ...s, pins };
					}),
				movePinTo: (account, pin, index) =>
					update(account, (s) => {
						const from = s.pins.findIndex((p) => samePin(p, pin));
						const to = Math.max(0, Math.min(s.pins.length - 1, Math.round(index)));
						if (from < 0 || from === to) return s;
						const pins = [...s.pins];
						const [moved] = pins.splice(from, 1);
						pins.splice(to, 0, moved);
						return { ...s, pins };
					}),
				createFolder: (account, name, playlists = [], labels = {}) => {
					const clean = cleanName(name);
					const shelf = get().byAccount[account] ?? EMPTY;
					if (!clean || shelf.folders.length >= MAX_FOLDERS) return null;
					const folder: Folder = { id: newId(), name: clean, playlists: [...new Set(playlists)] };
					update(account, (s) => ({ ...s, folders: [...s.folders, folder], labels: { ...s.labels, ...labels } }));
					return folder;
				},
				renameFolder: (account, id, name) => {
					const clean = cleanName(name);
					if (clean) update(account, (s) => ({ ...s, folders: s.folders.map((f) => (f.id === id ? { ...f, name: clean } : f)) }));
				},
				deleteFolder: (account, id) =>
					update(account, (s) => ({ ...s, folders: s.folders.filter((f) => f.id !== id), pins: s.pins.filter((p) => !(p.kind === "folder" && p.id === id)) })),
				setInFolder: (account, folderId, playlistId, inFolder, label) =>
					update(account, (s) => ({
						...s,
						labels: label ? { ...s.labels, [playlistId]: label } : s.labels,
						folders: s.folders.map((f) => (f.id !== folderId ? f : { ...f, playlists: inFolder ? [...new Set([...f.playlists, playlistId])] : f.playlists.filter((p) => p !== playlistId) })),
					})),
				rememberLabels: (account, playlists) => {
					const shelf = get().byAccount[account] ?? EMPTY;
					// Only playlists the shelf shows (pinned, or in a folder), and only when something changed.
					const wanted = new Set([...shelf.pins.filter((p) => p.kind === "playlist").map((p) => p.id), ...shelf.folders.flatMap((f) => f.playlists)]);
					const changed: Record<string, PlaylistLabel> = {};
					for (const p of playlists) {
						if (!wanted.has(p.id)) continue;
						const next = labelOf(p);
						const prev = shelf.labels[p.id];
						if (!prev || prev.name !== next.name || prev.image !== next.image) changed[p.id] = next;
					}
					if (Object.keys(changed).length) update(account, (s) => ({ ...s, labels: { ...s.labels, ...changed } }));
				},
			};
		},
		{
			name: "ss.playlist-shelf",
			version: 1,
			storage: createJSONStorage(() => localStorage),
			partialize: (s) => ({ byAccount: s.byAccount }),
			merge: (persisted, current) => {
				const raw = (persisted as { byAccount?: unknown } | undefined)?.byAccount;
				const byAccount: Record<string, Shelf> = {};
				if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) if (k.length <= 64) byAccount[k] = sanitizeShelf(v);
				return { ...current, byAccount };
			},
		},
	),
);
followOtherTabs(useShelfStore);

/** Which account's shelf to use: the demo's, the signed-in user's, or none yet. */
function useShelfAccount(): string | null {
	const status = useAuth((s) => s.status);
	const { data: me } = useMe();
	if (status === "demo") return "demo";
	return status === "signed-in" && me?.id ? `user:${me.id}` : null;
}

/** The current account's shelf, and its actions bound to that account (no-ops until there is one). */
export function useShelf() {
	const account = useShelfAccount();
	const shelf = useShelfStore((s) => (account ? s.byAccount[account] : undefined)) ?? EMPTY;
	const store = useShelfStore.getState();
	const forAccount = <R>(action: (account: string) => R, fallback: R): R => (account ? action(account) : fallback);
	return {
		account,
		...shelf,
		isPinned: (pin: PinRef) => shelf.pins.some((p) => samePin(p, pin)),
		foldersWith: (playlistId: string) => shelf.folders.filter((f) => f.playlists.includes(playlistId)),
		togglePin: (pin: PinRef, playlist?: Pick<Playlist, "name" | "images">) =>
			forAccount<PinResult>((a) => store.togglePin(a, pin, playlist ? labelOf(playlist) : undefined), "full"),
		movePin: (pin: PinRef, by: -1 | 1) => forAccount((a) => store.movePin(a, pin, by), undefined),
		movePinTo: (pin: PinRef, index: number) => forAccount((a) => store.movePinTo(a, pin, index), undefined),
		createFolder: (name: string, playlists: PlaylistLike[] = []) =>
			forAccount(
				(a) =>
					store.createFolder(
						a,
						name,
						playlists.map((p) => p.id),
						Object.fromEntries(playlists.map((p) => [p.id, labelOf(p)])),
					),
				null,
			),
		renameFolder: (id: string, name: string) => forAccount((a) => store.renameFolder(a, id, name), undefined),
		deleteFolder: (id: string) => forAccount((a) => store.deleteFolder(a, id), undefined),
		setInFolder: (folderId: string, playlist: PlaylistLike, inFolder: boolean) =>
			forAccount((a) => store.setInFolder(a, folderId, playlist.id, inFolder, labelOf(playlist)), undefined),
		rememberLabels: (playlists: PlaylistLike[]) => forAccount((a) => store.rememberLabels(a, playlists), undefined),
	};
}
