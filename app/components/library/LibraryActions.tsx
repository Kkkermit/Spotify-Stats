import { CirclePlus, Heart } from "lucide-react";
import { cn } from "../../lib/cn";
import { canAddToPlaylist, openAddToPlaylist } from "../../library/addToPlaylist";
import { useLiked } from "../../library/liked";
import type { Track } from "../../spotify/types";
import { Button } from "../ui/Button";

/**
 * The heart: whether the song is in Liked Songs, and a click to change that. A toggle, so its name
 * stays "Like" and `aria-pressed` says whether it is on. Nothing for episodes or local files.
 */
export function LikeButton({
	track,
	size = "sm",
	className,
}: {
	track: Track;
	size?: "sm" | "md";
	className?: string;
}) {
	const { likable, liked, checking, toggle } = useLiked(track);
	if (!likable) return null;
	return (
		<button
			type="button"
			aria-label="Like"
			aria-pressed={liked === true}
			// While Spotify is asked whether the song is liked. A press meanwhile saves it, which is
			// harmless if it already was.
			aria-busy={checking || undefined}
			data-tip={liked ? "In your Liked Songs" : "Save to Liked Songs"}
			onClick={toggle}
			className={cn(
				"inline-grid shrink-0 place-items-center rounded-full transition-[background-color,color,transform] duration-200 hover:bg-surface-2 active:scale-90",
				size === "sm" ? "size-8" : "size-10",
				liked ? "text-accent-text" : "text-muted hover:text-fg",
				className,
			)}
		>
			<Heart aria-hidden className={cn(size === "sm" ? "size-4" : "size-5", liked && "fill-current")} />
		</button>
	);
}

/** Opens the "Add to playlist" dialog for the song. */
export function AddToPlaylistButton({ track }: { track: Track }) {
	if (!canAddToPlaylist(track)) return null;
	return (
		<Button
			variant="outline"
			size="sm"
			icon={<CirclePlus aria-hidden className="size-4" />}
			aria-haspopup="dialog"
			onClick={() => openAddToPlaylist(track)}
		>
			Add to playlist
		</Button>
	);
}
