import type { Bucket } from "../../analytics/history";
import { formatDate } from "../../lib/format";

/** How one bucket of a listening-history series reads in tooltips and tables: "Week of 3 Mar 2026". */
export const BUCKET_LABEL: Record<Bucket, (t: number) => string> = {
	day: (t) => formatDate(t, { day: "numeric", month: "short", year: "numeric" }),
	week: (t) => `Week of ${formatDate(t, { day: "numeric", month: "short", year: "numeric" })}`,
	month: (t) => formatDate(t, { month: "long", year: "numeric" }),
	year: (t) => String(new Date(t).getFullYear()),
};

/** The shorter form, for axis labels. */
export const BUCKET_TICK: Record<Bucket, (t: number) => string> = {
	day: (t) => formatDate(t, { day: "numeric", month: "short" }),
	week: (t) => formatDate(t, { day: "numeric", month: "short" }),
	month: (t) => formatDate(t, { month: "short", year: "2-digit" }),
	year: (t) => String(new Date(t).getFullYear()),
};
