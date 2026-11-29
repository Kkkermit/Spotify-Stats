import { findTrack } from "../../analytics/entities";
import { useHistory } from "../../history/store";
import { toast } from "../../lib/notify";
import { openEntity, type SheetEntry } from "./sheetStore";

/**
 * Open a Spotify song's details from your listening history (streams, first and last listen...),
 * found by its link, else by name and artist. Says so when it hasn't been played yet.
 */
export function openTrackStats(track: { uri: string | null; name: string; artists: { name: string }[] }, extra: Omit<SheetEntry, "ref"> = {}): boolean {
	const ds = useHistory.getState().dataset;
	const ref = ds ? findTrack(ds, track.uri || null, track.name, track.artists[0]?.name) : null;
	if (ref) {
		openEntity({ ref, ...extra });
		return true;
	}
	toast("Not in your listening history yet", { description: "Plays are saved while the app runs, or import your Spotify history to see everything." });
	return false;
}
