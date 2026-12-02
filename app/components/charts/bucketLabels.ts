import type { Bucket } from "../../analytics/history";
import { formatDate } from "../../lib/format";

const monthYear = new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit" });

/**
 * A month on an axis that spans years: "Oct ’23". Plain "Oct 23" reads as the 23rd of October,
 * which is how day axes are labelled ("Nov 25"), so the year gets its apostrophe where the
 * language puts the month first.
 */
export function monthTick(t: number | Date): string {
	const parts = monthYear.formatToParts(t);
	const month = parts.find((p) => p.type === "month");
	const year = parts.find((p) => p.type === "year");
	if (month && year && parts.indexOf(month) < parts.indexOf(year)) return `${month.value} ’${year.value}`;
	return monthYear.format(t);
}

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
	month: monthTick,
	year: (t) => String(new Date(t).getFullYear()),
};
