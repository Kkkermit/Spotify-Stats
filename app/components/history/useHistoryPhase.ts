import { useHistory } from "../../history/store";
import { useAuth } from "../../spotify/auth";
import { useMe } from "../../spotify/queries";

export type HistoryPhase =
	{ phase: "ready" } | { phase: "loading" } | { phase: "error"; error: unknown; retry: () => void };

/**
 * Whether the saved listening history can be shown yet. It is kept per account, so it opens once
 * Spotify has said who is signed in. When that request fails (offline, an outage) the history
 * can't open at all, and pages say so, with a retry, instead of loading for ever.
 */
export function useHistoryPhase(): HistoryPhase {
	const status = useHistory((s) => s.status);
	const demo = useAuth((s) => s.status === "demo");
	const me = useMe();
	if (status === "ready") return { phase: "ready" };
	if (status === "idle" && !demo && me.isError && !me.isFetching) {
		return { phase: "error", error: me.error, retry: () => void me.refetch() };
	}
	return { phase: "loading" };
}
