import { ListPlus, Play } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { create } from "zustand";
import { errorMessage } from "../../lib/errors";
import { announce, toast } from "../../lib/notify";
import { usePlayer } from "../../player/store";
import { hasScope, PLAYLIST_SCOPE } from "../../spotify/auth";
import { SpotifyError } from "../../spotify/client";
import * as api from "../../spotify/endpoints";
import { queryClient } from "../../spotify/queries";
import { useSignIn } from "../../spotify/useSignIn";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";

/** Spotify adds at most this many in one playlist save here (and plays at most 100 at once). */
export const INSTANT_PLAYLIST_MAX = 100;

const isTrackUri = (uri: string | null | undefined): uri is string => typeof uri === "string" && /^spotify:track:[A-Za-z0-9]+$/.test(uri);

/** Spotify's 403 for a token that lacks a scope ("Insufficient client scope"). */
const missingScope = (err: unknown) => err instanceof SpotifyError && err.status === 403 && /scope/i.test(err.message);

/**
 * Saves still running, by playlist name and songs. A save outlives the page that started it (on
 * a slow connection you can leave and come back while it runs), and coming back must not offer
 * to save the same playlist a second time.
 */
const useSaving = create<{ keys: Record<string, true> }>(() => ({ keys: {} }));
const setSaving = (key: string, on: boolean) =>
	useSaving.setState((s) => {
		const keys = { ...s.keys };
		if (on) keys[key] = true;
		else delete keys[key];
		return { keys };
	});

/**
 * Turn a list from your stats into music: play it now, or save it as a private playlist in your
 * Spotify account. `title` names the list in buttons and messages; `playlistName` is what the
 * saved playlist is called.
 */
export function InstantPlaylist({ title, playlistName, uris }: { title: string; playlistName: string; uris: (string | null)[] }) {
	const playUris = usePlayer((s) => s.playUris);
	const navigate = useNavigate();
	const signIn = useSignIn();
	const [needsConsent, setNeedsConsent] = useState(false);
	// Unique, playable songs only (history can hold the same song twice, or none with a link).
	const tracks = useMemo(() => [...new Set(uris.filter(isTrackUri))].slice(0, INSTANT_PLAYLIST_MAX), [uris]);
	const none = tracks.length === 0;
	const key = `${playlistName}\n${tracks.join(" ")}`;
	const saving = useSaving((s) => Boolean(s.keys[key]));

	const save = async () => {
		if (useSaving.getState().keys[key]) return;
		if (!hasScope(PLAYLIST_SCOPE)) {
			setNeedsConsent(true);
			return;
		}
		setSaving(key, true);
		let created: { id: string; name: string } | null = null;
		try {
			const me = await api.getMe();
			created = await api.createPlaylist(playlistName, "Made with Statsify from your listening history.", me.id);
			await api.addPlaylistItems(created.id, tracks);
			const { id, name } = created;
			toast(`Saved “${name}” to your Spotify`, { tone: "success", description: `${tracks.length} ${tracks.length === 1 ? "song" : "songs"}, private`, action: { label: "Open", run: () => navigate(`/playlist/${id}`) } });
		} catch (err) {
			if (missingScope(err)) setNeedsConsent(true);
			else {
				const { title: problem, detail } = errorMessage(err);
				const made = created;
				toast(made ? `“${made.name}” was created, but its songs couldn't all be added` : "Couldn't save the playlist", {
					description: `${problem}. ${detail}`,
					tone: "error",
					action: made ? { label: "Open", run: () => navigate(`/playlist/${made.id}`) } : undefined,
				});
			}
		} finally {
			setSaving(key, false);
			if (created) void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === "playlists" });
		}
	};

	return (
		<>
			<div role="group" aria-label={`${title} as a playlist`} className="flex flex-wrap gap-1.5">
				<Button
					size="sm"
					variant="outline"
					icon={<Play aria-hidden className="size-3.5 fill-current" />}
					disabled={none}
					data-tip={none ? "None of these songs can be played (no Spotify link)" : `Play ${tracks.length} ${tracks.length === 1 ? "song" : "songs"} now`}
					onClick={() => void playUris(tracks, title.toLowerCase())}
				>
					Play<span className="sr-only"> {title.toLowerCase()}</span>
				</Button>
				<Button
					size="sm"
					variant="ghost"
					icon={<ListPlus aria-hidden className="size-4" />}
					disabled={none}
					// Not `disabled` while saving: that would throw keyboard focus off the button.
					aria-disabled={saving || undefined}
					aria-busy={saving || undefined}
					className="aria-disabled:cursor-wait aria-disabled:opacity-50"
					data-tip={`Save as a private playlist, “${playlistName}”`}
					onClick={() => {
						if (!saving) void save();
					}}
				>
					{saving ? "Saving…" : "Save to Spotify"}
					<span className="sr-only">: {title.toLowerCase()}</span>
				</Button>
			</div>
			<Dialog open={needsConsent} onClose={() => setNeedsConsent(false)} title="Allow Statsify to save playlists" description="Saving a playlist needs one more permission from Spotify: to create private playlists in your account.">
				<p className="text-sm text-muted">
					You signed in before Statsify could save playlists, so Spotify hasn't given it that permission yet. Sign in again and approve it; nothing
					else changes, and your stats stay as they are.
				</p>
				<div className="mt-5 flex flex-wrap justify-end gap-2">
					<Button variant="ghost" onClick={() => setNeedsConsent(false)}>
						Not now
					</Button>
					<Button
						onClick={() => {
							setNeedsConsent(false);
							announce("Opening Spotify to sign in again");
							signIn();
						}}
					>
						Sign in again
					</Button>
				</div>
			</Dialog>
		</>
	);
}
