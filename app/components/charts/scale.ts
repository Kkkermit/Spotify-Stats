/** Clean, round tick values (0 / 50 / 100 ...). */
export function niceTicks(max: number, count = 4): number[] {
	if (max <= 0) return [0];
	const rough = max / count;
	const mag = Math.pow(10, Math.floor(Math.log10(rough)));
	const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? 10 * mag;
	const ticks: number[] = [];
	for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(Math.round(v * 1000) / 1000);
	if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
	return ticks;
}

/** Columns sit 2px apart. */
export const COLUMN_GAP = 2;
/** Rough width of one character of the 11px axis labels, and the space kept between two labels. */
export const LABEL_CHAR_PX = 6.6;
const LABEL_SPACE_PX = 10;

/**
 * Which columns get an axis label: every `labelEvery`th one, and fewer when the chart is too
 * narrow for those to fit on one line each (a phone, a sheet). Stays a multiple of `labelEvery`,
 * so hours keep landing on 12 AM, 3 AM, 6 AM...
 */
export function labelStep(labels: string[], width: number, labelEvery = 1): number {
	const every = Math.max(1, Math.round(labelEvery));
	if (!labels.length || width <= 0) return every;
	const column = (width - COLUMN_GAP * (labels.length - 1)) / labels.length + COLUMN_GAP;
	const widest = Math.max(...labels.map((l) => l.length)) * LABEL_CHAR_PX + LABEL_SPACE_PX;
	const needed = Math.max(1, Math.ceil(widest / Math.max(1, column)));
	return Math.ceil(needed / every) * every;
}
