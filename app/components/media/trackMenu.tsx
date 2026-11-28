import { ChartNoAxesColumn, Copy, Disc3, ExternalLink, Headphones, ListPlus, Mic2 } from "lucide-react";
import { findTrack } from "../../analytics/entities";
import { useHistory } from "../../history/store";
import { useNavigate } from "react-router";
import { toast } from "../../lib/notify";
import { openExternal } from "../../lib/platform";
import { usePreview } from "../../player/preview";
import { usePlayer } from "../../player/store";
import type { Track } from "../../spotify/types";
import { openEntity } from "../history/entitySheet";
import type { MenuItem } from "../ui/Menu";

/** Actions offered in every track's "more" menu. */
export function useTrackMenuItems(track: Track): MenuItem[] {
	const navigate = useNavigate();
	const addToQueue = usePlayer((s) => s.addToQueue);
	const preview = usePreview((s) => s.open);
	const hasHistory = useHistory((s) => Boolean(s.dataset?.ts.length));
	const showStats = () => {
		const ds = useHistory.getState().dataset;
		const ref = ds ? findTrack(ds, track.uri, track.name, track.artists[0]?.name) : null;
		if (ref) openEntity({ ref });
		else toast("Not in your listening history yet", { description: "Plays are saved while the app runs, or import your Spotify history." });
	};
	return [
		...(hasHistory && track.kind === "track" ? [{ label: "Your listening stats", icon: <ChartNoAxesColumn />, onSelect: showStats }] : []),
		{ label: "Play 30-second preview", icon: <Headphones />, onSelect: () => preview(track) },
		{ label: "Add to queue", icon: <ListPlus />, onSelect: () => void addToQueue(track), disabled: !track.uri || track.isLocal },
		...(track.artists[0]?.id && track.kind === "track"
			? [{ label: "Go to artist", icon: <Mic2 />, onSelect: () => navigate(`/artist/${track.artists[0].id}`) }]
			: []),
		...(track.album.id && track.kind === "track" ? [{ label: "Go to album", icon: <Disc3 />, onSelect: () => navigate(`/album/${track.album.id}`) }] : []),
		{ label: "Open in Spotify", icon: <ExternalLink />, onSelect: () => void openExternal(track.uri || track.url), disabled: !track.uri && !track.url },
		{
			label: "Copy link",
			icon: <Copy />,
			onSelect: () => {
				void navigator.clipboard?.writeText(track.url).then(() => toast("Link copied", { tone: "success" }));
			},
			disabled: !track.url,
		},
	];
}

