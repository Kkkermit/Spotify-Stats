import { ListPlus, Play } from "lucide-react";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import { create } from "zustand";
import { errorMessage } from "../../lib/errors";
import { toast } from "../../lib/notify";
import { usePlayer } from "../../player/store";
import { currentSession, PLAYLIST_SCOPE } from "../../spotify/auth";
import { askConsent, ensureScopes, isMissingScope } from "../../spotify/consent";
import * as api from "../../spotify/endpoints";
import { queryClient } from "../../spotify/queries";
import { Button } from "../ui/Button";

/** Spotify adds at most this many in one playlist save here (and plays at most 100 at once). */
const INSTANT_PLAYLIST_MAX = 100;

const isTrackUri = (uri: string | null | undefined): uri is string => typeof uri === "string" && /^spotify:track:[A-Za-z0-9]+$/.test(uri);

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
	// Unique, playable songs only (history can hold the same song twice, or none with a link).
	const tracks = useMemo(() => [...new Set(uris.filter(isTrackUri))].slice(0, INSTANT_PLAYLIST_MAX), [uris]);
	const none = tracks.length === 0;
	const key = `${playlistName}\n${tracks.join(" ")}`;
	const saving = useSaving((s) => Boolean(s.keys[key]));

	const save = async () => {
		if (useSaving.getState().keys[key]) return;
		if (!ensureScopes([PLAYLIST_SCOPE], "playlists")) return;
		setSaving(key, true);
		let created: { id: string; name: string } | null = null;
		// The songs come from this session's history: if another account signs in meanwhile (in
		// another tab), stop rather than make the playlist in that account.
		const session = currentSession();
		const stale = () => currentSession() !== session;
		try {
			const me = await api.getMe();
			if (stale()) return;
			created = await api.createPlaylist(playlistName, "Made with Statsify from your listening history.", me.id);
			if (stale()) return;
			await api.addPlaylistItems(created.id, tracks);
			if (stale()) return;
			const { id, name } = created;
			toast(`Saved “${name}” to your Spotify`, { tone: "success", description: `${tracks.length} ${tracks.length === 1 ? "song" : "songs"}, private`, action: { label: "Open", run: () => navigate(`/playlist/${id}`) } });
		} catch (err) {
			if (stale()) return;
			if (isMissingScope(err)) askConsent("playlists");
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
			if (created && !stale()) void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === "playlists" });
		}
	};

	return (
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
	);
}
