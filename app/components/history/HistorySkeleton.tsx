import { useHistory } from "../../history/store";
import { useNow } from "../../lib/hooks";
import { ChartFrameSkeleton } from "../charts/ChartFrame";
import { StatTileSkeleton } from "../charts/Charts";

/** How long opening the saved history may take before the page says it is slow. */
const SLOW_MS = 8_000;

/**
 * A history page on its way: the row of stat tiles and the first chart it opens with, in their
 * own grid, so the page doesn't jump from a list of rows to cards when the history opens.
 */
export function HistorySkeleton({ label = "Loading your history" }: { label?: string }) {
	const since = useHistory((s) => (s.status === "loading" ? s.loadingSince : null));
	const now = useNow(1_000, since !== null);
	// A database another program holds, or a busy or sleeping disk: say why the page waits, and
	// that waiting loses nothing.
	const slow = since !== null && now - since >= SLOW_MS;
	return (
		<div role="status" aria-label={label}>
			{slow ? (
				<p className="mb-4 text-sm text-muted">
					Opening your listening history is taking longer than usual: another program may be using it, or the disk may
					be busy. New plays are saved as soon as it opens.
				</p>
			) : null}
			<div className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-4">
				{Array.from({ length: 4 }, (_, i) => (
					<StatTileSkeleton key={i} />
				))}
			</div>
			<ChartFrameSkeleton className="mt-6" />
		</div>
	);
}
