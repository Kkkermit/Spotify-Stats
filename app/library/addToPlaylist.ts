/**
 * Adding a song to one of the user's playlists, or to a new one. Statsify only ever appends: it
 * never removes, reorders or renames anything in an existing playlist.
 */
import { create } from "zustand";
import { currentSession, PLAYLIST_SCOPE, PUBLIC_PLAYLIST_SCOPE, useAuth } from "../spotify/auth";
import { ensureScopes } from "../spotify/consent";
import * as api from "../spotify/endpoints";
import { queryClient, sessionScope } from "../spotify/queries";
import type { Playlist, PlaylistItem, Track, User } from "../spotify/types";

/**
 * Both playlist scopes, asked for together before the dialog opens: which one a playlist needs
 * depends on whether it is public, and one sign-in grants both.
 */
const ADD_SCOPES = [PLAYLIST_SCOPE, PUBLIC_PLAYLIST_SCOPE];

/** Songs and podcast episodes can go in a playlist; local files have no Spotify URI to add. */
export const canAddToPlaylist = (track: Track | null | undefined): track is Track =>
	Boolean(track && !track.isLocal && /^spotify:(track|episode):[A-Za-z0-9]+$/.test(track.uri));

/** The song the "Add to playlist" dialog is open for (null: closed). */
export const useAddToPlaylist = create<{ track: Track | null }>(() => ({ track: null }));

/** Open the dialog for `track`, or ask to sign in again first if the permission is missing. */
export function openAddToPlaylist(track: Track): void {
	if (!canAddToPlaylist(track) || !ensureScopes(ADD_SCOPES, "add")) return;
	useAddToPlaylist.setState({ track });
}

export function closeAddToPlaylist(): void {
	useAddToPlaylist.setState({ track: null });
}

// The dialog belongs to the account that opened it.
useAuth.subscribe((state, previous) => {
	if (state.status !== previous.status || state.session !== previous.session) closeAddToPlaylist();
});

/**
 * Playlists a song can be added to: the user's own, and collaborative ones. Spotify refuses
 * additions to anyone else's (and Development Mode apps can't even list their songs).
 */
export function addablePlaylists(playlists: Playlist[], me: Pick<User, "id"> | null | undefined): Playlist[] {
	if (!me?.id) return [];
	return playlists.filter((p) => p.owner.id === me.id || p.collaborative);
}

/**
 * Whether the playlist already has the song, judged only from songs Statsify has already loaded
 * (null when it hasn't loaded them: fetching a whole playlist just to check isn't worth it).
 */
export function knownToContain(playlistId: string, uri: string): boolean | null {
	const items = queryClient.getQueryData<PlaylistItem[]>([sessionScope(), "playlist-items", playlistId]);
	return items ? items.some((i) => i.track.uri === uri) : null;
}

/** Put the change into the cached playlist, its songs and the playlist list, without reloading them. */
function noteAdded(scope: string, playlistId: string, track: Track) {
	const bump = (p: Playlist): Playlist =>
		p.id === playlistId && p.trackCount !== null ? { ...p, trackCount: p.trackCount + 1 } : p;
	queryClient.setQueryData<PlaylistItem[]>([scope, "playlist-items", playlistId], (old) =>
		old ? [...old, { addedAt: new Date().toISOString(), track }] : old,
	);
	queryClient.setQueryData<Playlist>([scope, "playlist", playlistId], (old) => (old ? bump(old) : old));
	queryClient.setQueryData<Playlist[]>([scope, "playlists"], (old) => old?.map(bump));
}

/**
 * Append the song to a playlist (Spotify allows a song twice; the dialog warns when it knows).
 * Resolves false if the session changed meanwhile, so the caller shows nothing.
 */
export async function addToPlaylist(playlist: Playlist, track: Track): Promise<boolean> {
	const session = currentSession();
	const scope = sessionScope();
	await api.addPlaylistItems(playlist.id, [track.uri]);
	if (currentSession() !== session) return false;
	noteAdded(scope, playlist.id, track);
	return true;
}

/** Thrown when the playlist was made but the song couldn't be added to it. */
export class PartlyCreatedError extends Error {
	constructor(
		public readonly playlist: Playlist,
		public readonly reason: unknown,
	) {
		super("The playlist was created, but the song couldn't be added");
		this.name = "PartlyCreatedError";
	}
}

/** A new private playlist named `name`, holding the song. Null if the session changed meanwhile. */
export async function createPlaylistWith(name: string, track: Track, meId: string): Promise<Playlist | null> {
	const session = currentSession();
	const scope = sessionScope();
	const created = await api.createPlaylist(name.trim(), "", meId);
	if (currentSession() !== session) return null;
	try {
		await api.addPlaylistItems(created.id, [track.uri]);
	} catch (err) {
		throw new PartlyCreatedError(created, err);
	} finally {
		if (currentSession() === session) void queryClient.invalidateQueries({ queryKey: [scope, "playlists"] });
	}
	return currentSession() === session ? { ...created, trackCount: 1 } : null;
}
