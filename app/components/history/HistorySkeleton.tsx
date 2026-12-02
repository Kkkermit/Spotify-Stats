import { ChartFrameSkeleton } from "../charts/ChartFrame";
import { StatTileSkeleton } from "../charts/Charts";

/**
 * A history page on its way: the row of stat tiles and the first chart it opens with, in their
 * own grid, so the page doesn't jump from a list of rows to cards when the history opens.
 */
export function HistorySkeleton({ label = "Loading your history" }: { label?: string }) {
	return (
		<div role="status" aria-label={label}>
			<div className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-4">
				{Array.from({ length: 4 }, (_, i) => (
					<StatTileSkeleton key={i} />
				))}
			</div>
			<ChartFrameSkeleton className="mt-6" />
		</div>
	);
}
