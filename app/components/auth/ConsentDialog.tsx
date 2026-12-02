import { announce } from "../../lib/notify";
import { closeConsent, useConsent, type ConsentFeature } from "../../spotify/consent";
import { useSignIn } from "../../spotify/useSignIn";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";

const COPY: Record<ConsentFeature, { title: string; description: string; could: string }> = {
	playlists: {
		title: "Allow Statsify to save playlists",
		description:
			"Saving a playlist needs one more permission from Spotify: to create private playlists in your account.",
		could: "save playlists",
	},
	like: {
		title: "Allow Statsify to like songs",
		description:
			"Liking a song needs one more permission from Spotify: to add songs to your Liked Songs and remove them.",
		could: "like songs",
	},
	add: {
		title: "Allow Statsify to add to your playlists",
		description:
			"Adding a song needs one more permission from Spotify: to add songs to playlists you own or collaborate on.",
		could: "add songs to your playlists",
	},
	browser: {
		title: "Allow Statsify to play in this browser",
		description:
			"Spotify's web player needs one more permission: your account's email address, which it checks and Statsify never reads.",
		could: "play in this browser",
	},
};

/**
 * Asks to sign in again when the current sign-in lacks a permission a feature needs. One for the
 * whole app (in the app shell), opened through `askConsent` / `ensureScopes`.
 */
export function ConsentDialog() {
	const feature = useConsent((s) => s.feature);
	const signIn = useSignIn();
	const copy = feature ? COPY[feature] : COPY.playlists;
	return (
		<Dialog open={feature !== null} onClose={closeConsent} title={copy.title} description={copy.description}>
			<p className="text-sm text-muted">
				You signed in before Statsify could {copy.could}, so Spotify hasn't given it that permission yet. Sign in again
				and approve it; nothing else changes, and your stats stay as they are.
			</p>
			<div className="mt-5 flex flex-wrap justify-end gap-2">
				<Button variant="ghost" onClick={closeConsent}>
					Not now
				</Button>
				<Button
					onClick={() => {
						closeConsent();
						announce("Opening Spotify to sign in again");
						signIn();
					}}
				>
					Sign in again
				</Button>
			</div>
		</Dialog>
	);
}
