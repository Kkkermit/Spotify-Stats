import { Check, Folder as FolderIcon, FolderPlus, Pin, PinOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useShelf, type Folder } from "../../library/shelf";
import { usePinToggle } from "../../library/usePinToggle";
import { announce, toast } from "../../lib/notify";
import type { Playlist } from "../../spotify/types";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Menu, type MenuItem } from "../ui/Menu";

type PlaylistLike = Pick<Playlist, "id" | "name" | "images">;

/** A small form for a folder's name, used to create and to rename. */
function FolderNameForm({ initial, submitLabel, onSubmit }: { initial?: string; submitLabel: string; onSubmit: (name: string) => void }) {
	const [name, setName] = useState(initial ?? "");
	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (name.trim()) onSubmit(name);
	};
	return (
		<form onSubmit={submit} className="flex gap-2">
			<label className="min-w-0 flex-1">
				<span className="sr-only">Folder name</span>
				<input
					// Focused as its dialog opens (data-autofocus), or as it appears in one already open
					// (autoFocus: "New folder" in Add to folder).
					autoFocus
					data-autofocus
					value={name}
					maxLength={60}
					onChange={(e) => setName(e.target.value)}
					placeholder="Folder name"
					className="h-10 w-full rounded-xl border border-line bg-surface-2 px-3 text-sm text-fg placeholder:text-subtle focus:border-fg focus:outline-none"
				/>
			</label>
			<Button type="submit" disabled={!name.trim()}>
				{submitLabel}
			</Button>
		</form>
	);
}

/** Create a folder, or rename one. */
export function FolderNameDialog({ open, onClose, folder }: { open: boolean; onClose: () => void; folder?: Folder }) {
	const shelf = useShelf();
	return (
		<Dialog open={open} onClose={onClose} title={folder ? "Rename folder" : "New folder"} description={folder ? undefined : "Group playlists your way. Folders live in Statsify, on this device."}>
			{open ? (
				<FolderNameForm
					initial={folder?.name}
					submitLabel={folder ? "Rename" : "Create"}
					onSubmit={(name) => {
						if (folder) {
							shelf.renameFolder(folder.id, name);
							announce(`Renamed to ${name.trim()}`);
						} else {
							const created = shelf.createFolder(name);
							if (!created) toast("Couldn't create the folder", { description: "You have the most folders Statsify keeps (50).", tone: "error" });
							else toast(`Created ${created.name}`, { tone: "success" });
						}
						onClose();
					}}
				/>
			) : null}
		</Dialog>
	);
}

/** Tick the folders a playlist belongs in, or make a new one for it. */
export function AddToFolderDialog({ playlist, open, onClose }: { playlist: PlaylistLike | null; open: boolean; onClose: () => void }) {
	const shelf = useShelf();
	const [creating, setCreating] = useState(false);
	if (!playlist) return null;
	const close = () => {
		setCreating(false);
		onClose();
	};
	return (
		<Dialog open={open} onClose={close} title="Add to folder" description={playlist.name}>
			{shelf.folders.length ? (
				<ul aria-label="Folders" className="-mx-2 mb-4 max-h-72 space-y-0.5 overflow-y-auto">
					{shelf.folders.map((f) => {
						const inside = f.playlists.includes(playlist.id);
						return (
							<li key={f.id}>
								<button
									type="button"
									role="checkbox"
									aria-checked={inside}
									onClick={() => {
										shelf.setInFolder(f.id, playlist, !inside);
										announce(inside ? `Removed from ${f.name}` : `Added to ${f.name}`);
									}}
									className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:-outline-offset-2"
								>
									<FolderIcon aria-hidden className="size-4 shrink-0 text-muted" />
									<span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
									<span className="text-xs text-subtle tabular-nums">{f.playlists.length}</span>
									<span aria-hidden className={inside ? "grid size-5 place-items-center rounded-md bg-accent text-accent-ink" : "size-5 rounded-md border-2 border-line-strong"}>
										{inside ? <Check className="size-3.5" /> : null}
									</span>
								</button>
							</li>
						);
					})}
				</ul>
			) : (
				<p className="mb-4 text-sm text-muted">No folders yet. Make the first one:</p>
			)}
			{creating || !shelf.folders.length ? (
				<FolderNameForm
					submitLabel="Create"
					onSubmit={(name) => {
						const created = shelf.createFolder(name, [playlist]);
						if (created) toast(`Added to ${created.name}`, { tone: "success" });
						setCreating(false);
					}}
				/>
			) : (
				<Button variant="outline" size="sm" icon={<FolderPlus aria-hidden className="size-4" />} onClick={() => setCreating(true)}>
					New folder
				</Button>
			)}
		</Dialog>
	);
}

/** The ⋯ menu on a playlist card: pin, folders, and (inside a folder) remove from it. */
export function PlaylistCardMenu({ playlist, folder, onAddToFolder }: { playlist: PlaylistLike; folder?: Folder; onAddToFolder: () => void }) {
	const shelf = useShelf();
	const togglePin = usePinToggle();
	const pinned = shelf.isPinned({ kind: "playlist", id: playlist.id });
	const items: MenuItem[] = [
		{ label: pinned ? "Unpin from sidebar" : "Pin to sidebar", icon: pinned ? <PinOff /> : <Pin />, onSelect: () => togglePin({ kind: "playlist", playlist }) },
		{ label: "Add to folder…", icon: <FolderPlus />, onSelect: onAddToFolder },
		...(folder ? [{ label: `Remove from ${folder.name}`, icon: <FolderIcon />, onSelect: () => shelf.setInFolder(folder.id, playlist, false) }] : []),
	];
	// Its whole look (plain): over the artwork it stays dark in every theme, where the menu's own grey
	// hover would turn the white icon invisible on Light (cn() doesn't merge, so it can't be overridden).
	return (
		<Menu
			plain
			label={`More for ${playlist.name}`}
			items={items}
			className="inline-grid size-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/75 aria-expanded:bg-black/75"
		/>
	);
}
