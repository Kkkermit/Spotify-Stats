import { CalendarDays as CalendarIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { dayStart, localDay, type CalendarDays, type HeatmapDetail } from "../../analytics/history";
import { toDateInput } from "../../analytics/streams";
import { cn } from "../../lib/cn";
import { formatDate, formatListening, formatNumber, hourLabel, pluralize } from "../../lib/format";
import { Segmented } from "../ui/Controls";

/** Five steps of the accent colour, faintest to strongest. Empty cells are drawn hollow instead. */
const STEPS = ["var(--heat-1)", "var(--heat-2)", "var(--heat-3)", "var(--heat-4)", "var(--heat-5)"];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WEEKDAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PARTS = [
	{ label: "Night", from: 0 },
	{ label: "Morning", from: 6 },
	{ label: "Afternoon", from: 12 },
	{ label: "Evening", from: 18 },
];

/** No listening: an outlined square with a faint fill, clearly different from the faintest step. */
const EMPTY_CELL = "bg-[color-mix(in_srgb,var(--text)_4%,transparent)] shadow-[inset_0_0_0_1px_var(--border-strong)]";

function hourRange(h: number): string {
	return `${hourLabel(h)}–${hourLabel((h + 1) % 24)}`;
}

/** Arrow keys move a cell in a rows x cols grid. Returns null for other keys. */
function moveCell(e: KeyboardEvent, r: number, c: number, rows: number, cols: number): { r: number; c: number } | null {
	const k = e.key;
	if (k === "ArrowRight") return { r, c: Math.min(cols - 1, c + 1) };
	if (k === "ArrowLeft") return { r, c: Math.max(0, c - 1) };
	if (k === "ArrowDown") return { r: Math.min(rows - 1, r + 1), c };
	if (k === "ArrowUp") return { r: Math.max(0, r - 1), c };
	if (k === "Home") return { r, c: 0 };
	if (k === "End") return { r, c: cols - 1 };
	return null;
}

/** Short amounts for the key: "12 min", "1.5 h". */
function short(ms: number): string {
	const min = Math.round(ms / 60_000);
	if (min < 60) return `${min} min`;
	const h = min / 60;
	return `${h < 10 ? Math.round(h * 2) / 2 : Math.round(h)} h`;
}

function Swatch({ color }: { color: string | null }) {
	return (
		<span
			aria-hidden
			className={cn("size-3 shrink-0 rounded-[3px]", color ? null : EMPTY_CELL)}
			style={color ? { background: color } : undefined}
		/>
	);
}

/** "No listening" plus a Less → More scale, or labelled steps when amounts are given. */
function Legend({ steps }: { steps?: string[] }) {
	return (
		<ul aria-label="Key" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
			<li className="inline-flex items-center gap-1.5">
				<Swatch color={null} />
				No listening
			</li>
			{steps ? (
				steps.map((label, i) => (
					<li key={label} className="inline-flex items-center gap-1.5 tabular-nums">
						<Swatch color={STEPS[i]} />
						{label}
					</li>
				))
			) : (
				<li className="inline-flex items-center gap-1.5">
					Less
					<span className="flex gap-[3px]">
						{STEPS.map((c) => (
							<Swatch key={c} color={c} />
						))}
					</span>
					More
				</li>
			)}
		</ul>
	);
}

/**
 * When you listen: weekdays down the side, hours of the day across, with the parts of the day
 * marked above. Hollow squares had no listening. Totals per day on the right and per hour below.
 */
export function WeekHeatmap({ detail, label }: { detail: HeatmapDetail; label: string }) {
	const { ms, plays, weekdayCount } = detail;
	const [active, setActive] = useState<{ r: number; c: number } | null>(null);
	const stats = useMemo(() => {
		let max = 0;
		let peak = { r: 0, c: 0 };
		let total = 0;
		const rowTotals = ms.map((row) => row.reduce((a, b) => a + b, 0));
		const colTotals = Array.from({ length: 24 }, (_, c) => ms.reduce((a, row) => a + row[c], 0));
		ms.forEach((row, r) =>
			row.forEach((v, c) => {
				total += v;
				if (v > max) {
					max = v;
					peak = { r, c };
				}
			}),
		);
		const busiestDay = rowTotals.indexOf(Math.max(...rowTotals));
		const busiestHour = colTotals.indexOf(Math.max(...colTotals));
		return { max, peak, total, rowTotals, colTotals, colMax: Math.max(1, ...colTotals), busiestDay, busiestHour };
	}, [ms]);
	const step = (v: number) => (v <= 0 ? -1 : Math.min(4, Math.floor((v / Math.max(1, stats.max)) * 4.999)));
	const describe = (r: number, c: number) => {
		const v = ms[r][c];
		if (!v) return `${WEEKDAYS[r]}, ${hourRange(c)}: no listening`;
		const avg = weekdayCount[r] > 1 ? `, about ${formatListening(v / weekdayCount[r])} a week` : "";
		return `${WEEKDAYS[r]}, ${hourRange(c)}: ${formatListening(v)}, ${pluralize(plays[r][c], "play")}${avg}`;
	};
	// On a phone the grid scrolls sideways: keep the cell the arrow keys reach in view.
	const region = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const el = region.current;
		if (active && el?.contains(document.activeElement))
			el.querySelector(`[data-cell="${active.r}-${active.c}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [active]);
	const onKey = (e: KeyboardEvent) => {
		const next = moveCell(e, active?.r ?? stats.peak.r, active?.c ?? stats.peak.c, 7, 24);
		if (!next) return;
		e.preventDefault();
		setActive(next);
	};

	return (
		<div>
			<div
				ref={region}
				role="region"
				aria-label={`${label}. Use the arrow keys to read each hour.`}
				tabIndex={0}
				onKeyDown={onKey}
				onFocus={() => setActive((a) => a ?? stats.peak)}
				onBlur={() => setActive(null)}
				onPointerLeave={() => setActive(null)}
				className="relative overflow-x-auto rounded-lg pb-1 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-text"
			>
				<div
					role="img"
					aria-label={`${label}. Busiest: ${WEEKDAYS[stats.peak.r]} ${hourRange(stats.peak.c)}, ${formatListening(stats.max)}.`}
					className="grid min-w-[40rem] gap-[3px]"
					style={{ gridTemplateColumns: `2.75rem repeat(24, minmax(0, 1fr)) 4rem` }}
				>
					<div />
					{PARTS.map((p) => (
						<div key={p.label} className="col-span-6 border-b border-line pb-1 text-[11px] font-semibold text-subtle">
							{p.label}
						</div>
					))}
					<div />
					<div />
					{Array.from({ length: 8 }, (_, b) => (
						<div
							key={b}
							className={cn(
								"col-span-3 pt-1 pb-0.5 text-[11px] whitespace-nowrap tabular-nums transition-colors",
								active && Math.floor(active.c / 3) === b ? "font-bold text-fg" : "text-subtle",
							)}
						>
							{hourLabel(b * 3)}
						</div>
					))}
					<div className="pt-1 text-right text-[11px] font-semibold text-subtle">Total</div>

					{ms.map((row, r) => (
						<div key={r} className="contents">
							<div
								className={cn(
									"flex items-center text-xs transition-colors",
									active?.r === r ? "font-bold text-fg" : "text-muted",
								)}
							>
								{WEEKDAYS_SHORT[r]}
							</div>
							{row.map((v, c) => {
								const st = step(v);
								const on = active?.r === r && active?.c === c;
								return (
									<div
										key={c}
										data-tip={describe(r, c).replace(": ", "\n")}
										data-cell={`${r}-${c}`}
										onPointerEnter={() => setActive({ r, c })}
										className={cn(
											"aspect-square rounded-[4px] transition-transform duration-150",
											st < 0 && EMPTY_CELL,
											on && "z-10 scale-[1.18] ring-2 ring-fg",
										)}
										style={st >= 0 ? { background: STEPS[st] } : undefined}
									/>
								);
							})}
							<div
								className={cn(
									"flex items-center justify-end text-xs tabular-nums",
									r === stats.busiestDay ? "font-bold text-fg" : "text-muted",
								)}
							>
								{stats.rowTotals[r] ? formatListening(stats.rowTotals[r]) : "–"}
							</div>
						</div>
					))}

					<div className="flex items-end pt-1 text-[11px] text-subtle">All</div>
					{stats.colTotals.map((v, c) => (
						<div key={c} className="flex h-8 items-end pt-1">
							<div
								className={cn(
									"w-full rounded-t-[3px] transition-colors",
									active?.c === c || (!active && c === stats.busiestHour) ? "bg-chart" : "bg-chart-muted",
								)}
								style={{ height: `${Math.max(v ? 8 : 0, (v / stats.colMax) * 100)}%` }}
							/>
						</div>
					))}
					<div />
				</div>
			</div>

			<div className="mt-4 flex flex-wrap items-start justify-between gap-3">
				<p aria-live="polite" className="min-h-10 text-sm text-muted tabular-nums">
					{active ? (
						<>
							<span className="font-semibold whitespace-nowrap text-fg">
								{WEEKDAYS[active.r]}, {hourRange(active.c)}
							</span>
							<br />
							{ms[active.r][active.c] ? (
								<>
									{formatListening(ms[active.r][active.c])} · {pluralize(plays[active.r][active.c], "play")}
									{stats.total
										? ` · ${Math.max(1, Math.round((ms[active.r][active.c] / stats.total) * 100))}% of your listening`
										: ""}
								</>
							) : (
								"No listening at this hour"
							)}
						</>
					) : (
						<>
							{/* Hours and dates never break across lines: "7 PM–" then "8 PM" reads as two things. */}
							Busiest hour:{" "}
							<span className="font-semibold whitespace-nowrap text-fg">
								{WEEKDAYS[stats.peak.r]}s, {hourRange(stats.peak.c)}
							</span>
							<br />
							Busiest day: <span className="font-semibold text-fg">{WEEKDAYS[stats.busiestDay]}</span> · busiest time of
							day: <span className="font-semibold whitespace-nowrap text-fg">{hourRange(stats.busiestHour)}</span>
						</>
					)}
				</p>
				<Legend />
			</div>
		</div>
	);
}

interface Thresholds {
	/** Upper bounds (ms) of the first four colour steps; anything above is the fifth. */
	bounds: number[];
}

/** Colour steps from the spread of active days, so one marathon day doesn't wash out the rest. */
function thresholds(values: Float64Array): Thresholds {
	const nonZero = Array.from(values)
		.filter((v) => v > 0)
		.sort((a, b) => a - b);
	if (!nonZero.length) return { bounds: [1, 1, 1, 1] };
	const q = (p: number) => nonZero[Math.min(nonZero.length - 1, Math.floor(p * nonZero.length))];
	// Round so the key reads cleanly: 5 minutes under an hour, half hours above.
	const round = (v: number) => {
		const unit = v < 3_600_000 ? 5 * 60_000 : 30 * 60_000;
		return Math.max(5 * 60_000, Math.round(v / unit) * unit);
	};
	const bounds = [q(0.2), q(0.45), q(0.7), q(0.9)].map(round);
	for (let i = 1; i < bounds.length; i++)
		if (bounds[i] <= bounds[i - 1]) bounds[i] = bounds[i - 1] + (bounds[i - 1] < 3_600_000 ? 5 * 60_000 : 30 * 60_000);
	return { bounds };
}

function levelOf(v: number, t: Thresholds): number {
	if (v <= 0) return -1;
	for (let i = 0; i < t.bounds.length; i++) if (v < t.bounds[i]) return i;
	return 4;
}

/** Monday-based weekday (0 = Monday) of a local day number. */
const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;

/**
 * Every day of the period as a square, a column per week (GitHub-style), with month names
 * on top. Hollow squares are days without listening. Click a day to see its plays.
 */
export function CalendarHeatmap({ days, label, now }: { days: CalendarDays; label: string; now: number }) {
	const navigate = useNavigate();
	const lastDay = days.firstDay + days.ms.length - 1;
	const years = useMemo(() => {
		const first = new Date(dayStart(days.firstDay)).getFullYear();
		const last = new Date(dayStart(lastDay)).getFullYear();
		return Array.from({ length: last - first + 1 }, (_, i) => last - i);
	}, [days.firstDay, lastDay]);
	// Up to about a year fits in one view; longer spans are shown a year at a time.
	const multiYear = lastDay - days.firstDay > 370;
	const [yearPick, setYear] = useState<number | null>(null);
	const year = multiYear ? (yearPick !== null && years.includes(yearPick) ? yearPick : years[0]) : null;

	const view = useMemo(() => {
		let from = days.firstDay;
		let to = lastDay;
		if (year !== null) {
			from = Math.max(days.firstDay, localDay(new Date(year, 0, 1).getTime()));
			to = Math.min(lastDay, localDay(new Date(year, 11, 31, 12).getTime()));
		}
		const slice = days.ms.subarray(from - days.firstDay, to - days.firstDay + 1);
		const t = thresholds(slice);
		const gridStart = from - weekdayOf(from);
		const weeks = Math.ceil((to - gridStart + 1) / 7);
		let active = 0;
		let total = 0;
		let best = -1;
		for (let d = from; d <= to; d++) {
			const v = days.ms[d - days.firstDay];
			total += v;
			if (v > 0) active++;
			if (best < 0 || v > days.ms[best - days.firstDay]) best = d;
		}
		// Month labels: on the first week column that holds the 1st of a month (or the first column).
		const months: { col: number; text: string }[] = [];
		let lastMonth = -1;
		for (let col = 0; col < weeks; col++) {
			for (let r = 0; r < 7; r++) {
				const d = gridStart + col * 7 + r;
				if (d < from || d > to) continue;
				const date = new Date(dayStart(d));
				if (date.getMonth() !== lastMonth && (date.getDate() <= 7 || months.length === 0)) {
					lastMonth = date.getMonth();
					months.push({ col, text: formatDate(date, { month: "short" }) });
				}
				break;
			}
		}
		// Drop a label crowded by the next one.
		const spaced = months.filter((m, i) => !months[i + 1] || months[i + 1].col - m.col >= 3);
		return { from, to, t, gridStart, weeks, active, total, best, months: spaced, span: to - from + 1 };
	}, [days, lastDay, year]);

	const [focus, setFocus] = useState<number | null>(null);
	const today = localDay(now);
	// Where the calendar is wider than the screen (phones), the latest weeks are the ones to see
	// first: start the latest year scrolled to its end, not on January.
	const scroller = useRef<HTMLDivElement>(null);
	const latest = year === null || year === years[0];
	useLayoutEffect(() => {
		const el = scroller.current;
		if (el) el.scrollLeft = latest ? el.scrollWidth : 0;
		}, [latest, view.weeks]);
		// ...and keep the day the arrow keys reach in view.
		useEffect(() => {
		if (focus !== null) scroller.current?.querySelector(`[data-day="${focus}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
		}, [focus]);
	const dayText = (d: number) =>
		formatDate(dayStart(d), { weekday: "short", day: "numeric", month: "short", year: "numeric" });
	const describe = (d: number) => {
		const k = d - days.firstDay;
		const v = days.ms[k];
		return v
			? `${dayText(d)}\n${formatListening(v)} · ${pluralize(days.plays[k], "play")}`
			: `${dayText(d)}\nNo listening`;
	};
	const openDay = (d: number) => {
		const date = toDateInput(dayStart(d));
		navigate(`/streams?range=custom&from=${date}&to=${date}`);
	};
	const onKey = (e: KeyboardEvent) => {
		const current = focus ?? (view.best >= 0 ? view.best : view.to);
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			openDay(current);
			return;
		}
		const col = Math.floor((current - view.gridStart) / 7);
		const row = weekdayOf(current);
		const next = moveCell(e, row, col, 7, view.weeks);
		if (!next) return;
		e.preventDefault();
		const d = view.gridStart + next.c * 7 + next.r;
		setFocus(Math.min(view.to, Math.max(view.from, d)));
	};
	const b = view.t.bounds;
	const legend = [
		`Under ${short(b[0])}`,
		`${short(b[0])}–${short(b[1])}`,
		`${short(b[1])}–${short(b[2])}`,
		`${short(b[2])}–${short(b[3])}`,
		`${short(b[3])}+`,
	];

	return (
		<div>
			<div className="mb-3 flex flex-wrap items-center justify-between gap-3">
				<p className="text-sm text-muted">
					<span className="font-semibold text-fg tabular-nums">{formatNumber(view.active)}</span> of{" "}
					{pluralize(view.span, "day")} with listening
					{view.best >= 0 && days.ms[view.best - days.firstDay] > 0 ? (
						<>
							{" "}
							· best day{" "}
							<span className="font-semibold whitespace-nowrap text-fg">
								{formatDate(dayStart(view.best), { day: "numeric", month: "short", year: "numeric" })}
							</span>{" "}
							<span className="whitespace-nowrap">({formatListening(days.ms[view.best - days.firstDay])})</span>
						</>
					) : null}
				</p>
				{multiYear ? (
					years.length <= 6 ? (
						<Segmented
							size="sm"
							label="Year"
							value={String(year)}
							onChange={(v) => setYear(Number(v))}
							options={years.map((y) => ({ value: String(y), label: String(y) }))}
						/>
					) : (
						<label className="inline-flex items-center gap-2 text-sm text-muted">
							Year
							<select
								value={String(year)}
								onChange={(e) => setYear(Number(e.target.value))}
								className="h-9 rounded-full border border-line bg-surface-2 px-3 text-sm font-semibold text-fg [color-scheme:dark] [[data-scheme=light]_&]:[color-scheme:light]"
							>
								{years.map((y) => (
									<option key={y} value={y}>
										{y}
									</option>
								))}
							</select>
						</label>
					)
				) : null}
			</div>
			<div
				ref={scroller}
				role="region"
				aria-label={`${label}. Use the arrow keys to move between days and Enter to see a day's plays.`}
				tabIndex={0}
				onKeyDown={onKey}
				onFocus={() => setFocus((f) => f ?? (view.best >= 0 ? view.best : view.to))}
				onBlur={() => setFocus(null)}
				className="overflow-x-auto rounded-lg pb-1 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-text"
			>
				{/* Read by keyboard through the region above and as a table under "Show as table". */}
				<div
					aria-hidden
					className="grid gap-[3px]"
					style={{
						gridTemplateColumns: `2rem repeat(${view.weeks}, minmax(0.75rem, 1.5rem))`,
						minWidth: `calc(${view.weeks} * (0.75rem + 3px) + 2rem)`,
					}}
				>
					<div />
					{Array.from({ length: view.weeks }, (_, col) => {
						const m = view.months.find((x) => x.col === col);
						return (
							<div key={col} className="h-4 overflow-visible text-[11px] whitespace-nowrap text-subtle">
								{m?.text ?? ""}
							</div>
						);
					})}
					{Array.from({ length: 7 }, (_, r) => (
						<div key={r} className="contents">
							<div className="flex items-center text-[11px] text-subtle">{r % 2 === 0 ? WEEKDAYS_SHORT[r] : ""}</div>
							{Array.from({ length: view.weeks }, (_, col) => {
								const d = view.gridStart + col * 7 + r;
								if (d < view.from || d > view.to) return <div key={col} aria-hidden />;
								const v = days.ms[d - days.firstDay];
								const level = levelOf(v, view.t);
								return (
									<button
										type="button"
										tabIndex={-1}
										key={col}
										data-tip={describe(d)}
										data-day={d}
										onClick={() => openDay(d)}
										className={cn(
											"aspect-square w-full rounded-[3px] transition-transform duration-150 hover:z-10 hover:scale-[1.25]",
											level < 0 && EMPTY_CELL,
											d === today && "ring-1 ring-fg/70",
											focus === d && "z-10 scale-[1.25] ring-2 ring-fg",
										)}
										style={level >= 0 ? { background: STEPS[level] } : undefined}
									/>
								);
							})}
						</div>
					))}
				</div>
			</div>
			<div className="mt-4 flex flex-wrap items-start justify-between gap-3">
				<p aria-live="polite" className="min-h-10 text-sm text-muted tabular-nums">
					{focus !== null ? (
						<>
							<span className="font-semibold text-fg">{dayText(focus)}</span>
							<br />
							{days.ms[focus - days.firstDay]
								? `${formatListening(days.ms[focus - days.firstDay])} · ${pluralize(days.plays[focus - days.firstDay], "play")} · Enter to see them`
								: "No listening this day"}
						</>
					) : (
						<span className="inline-flex items-center gap-1.5">
							<CalendarIcon aria-hidden className="size-4" />
							Select a day to see what you played.
						</span>
					)}
				</p>
				<Legend steps={legend} />
			</div>
		</div>
	);
}
