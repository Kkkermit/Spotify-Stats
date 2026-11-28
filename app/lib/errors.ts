import { SpotifyError } from "../spotify/client";

/** Friendly title + explanation for any error the UI shows. */
export function errorMessage(error: unknown): { title: string; detail: string } {
	if (error instanceof SpotifyError) {
		switch (error.code) {
			case "network":
				return { title: "You're offline", detail: "Can't reach Spotify. Check your connection and try again." };
			case "rate_limited":
				return { title: "Spotify asked us to slow down", detail: "Too many requests in a short time. Wait a moment, then retry." };
			case "forbidden":
				return {
					title: "Spotify didn't allow this",
					detail:
						"Since 2026, Spotify limits development apps: some data (like other people's playlists) is only available for playlists you own or collaborate on, and your account must be added under User Management in your Spotify app.",
				};
			case "not_found":
				return { title: "Not found", detail: "Spotify couldn't find this. It may have been removed or made private." };
			case "unauthorized":
				return { title: "Session expired", detail: "Please sign in again." };
			default:
				return { title: "Spotify had a problem", detail: error.message };
		}
	}
	return { title: "Something went wrong", detail: error instanceof Error ? error.message : String(error) };
}
