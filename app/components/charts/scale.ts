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
