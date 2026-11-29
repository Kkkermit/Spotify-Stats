import { announce, toast } from "../lib/notify";
import { MAX_PINS, useShelf, type Folder, type PlaylistLike } from "./shelf";

/** Pin or unpin, and say what happened (including when the sidebar is already full). */
export function usePinToggle() {
	const shelf = useShelf();
	return (pin: { kind: "playlist"; playlist: PlaylistLike } | { kind: "folder"; folder: Folder }) => {
		const ref = pin.kind === "playlist" ? { kind: "playlist" as const, id: pin.playlist.id } : { kind: "folder" as const, id: pin.folder.id };
		const name = pin.kind === "playlist" ? pin.playlist.name : pin.folder.name;
		const result = shelf.togglePin(ref, pin.kind === "playlist" ? pin.playlist : undefined);
		if (result === "full") toast(`The sidebar holds ${MAX_PINS} pins`, { description: "Unpin one to make room.", tone: "info" });
		else announce(result === "pinned" ? `Pinned ${name} to the sidebar` : `Unpinned ${name}`);
		return result;
	};
}

