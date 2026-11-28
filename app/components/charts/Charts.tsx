import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import { formatCompact } from "../../lib/format";
import { ChartTooltip } from "./ChartFrame";
import { niceTicks } from "./scale";

/* ------------------------------------------------------------------ */
/* Stat tile                                                           */
/* ------------------------------------------------------------------ */

export function StatTile({
	label,
	value,
	sub,
	icon,
	delta,
	className,
}: {
	label: string;
	value: ReactNode;
	sub?: ReactNode;
	icon?: ReactNode;
	delta?: { value: number; label: string } | null;
	className?: string;
}) {
	return (
		<div className={cn("card card-interactive flex min-w-0 flex-col gap-2 p-5", className)}>
			<div className="flex items-center justify-between gap-2">
				<p className="text-sm font-medium text-muted">{label}</p>
				{icon ? <span aria-hidden className="text-accent-text [&_svg]:size-4">{icon}</span> : null}
			</div>
			<p className="truncate text-3xl font-extrabold tracking-tight text-fg">{value}</p>
			{delta ? (
				<p className="text-sm text-muted">
					<span className={cn("font-semibold", delta.value >= 0 ? "text-accent-text" : "text-fg")}>
						{delta.value >= 0 ? "▲" : "▼"} {Math.abs(Math.round(delta.value * 100))}%
					</span>{" "}
					{delta.label}
				</p>
			) : sub ? (
				<p className="truncate text-sm text-muted">{sub}</p>
			) : null}
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Ranked horizontal bars (one hue, value at the tip)                  */
/* ------------------------------------------------------------------ */

export interface BarItem {
	key: string;
	label: string;
	sublabel?: string;
	value: number;
	display: string;
	href?: string;
	leading?: ReactNode;
}

export function BarList({ items, max, label }: { items: BarItem[]; max?: number; label: string }) {
	const top = max ?? Math.max(1, ...items.map((i) => i.value));
	return (
		<ol aria-label={label} className="space-y-1">
			{items.map((item, idx) => {
				const pct = Math.max(1.5, (item.value / top) * 100);
				const content = (
					<>
						<span className="w-5 shrink-0 text-right text-xs text-subtle tabular-nums">{idx + 1}</span>
						{item.leading}
						<span className="min-w-0 flex-1">
							<span className="flex items-baseline justify-between gap-3">
								<span className="truncate text-sm font-semibold text-fg">{item.label}</span>
								<span className="shrink-0 text-sm text-muted tabular-nums">{item.display}</span>
							</span>
							{item.sublabel ? <span className="block truncate text-xs text-muted">{item.sublabel}</span> : null}
							<span aria-hidden className="mt-1.5 block h-1.5 rounded-full bg-surface-3">
								<span className="block h-1.5 rounded-full bg-chart transition-[width] duration-500" style={{ width: `${pct}%` }} />
							</span>
						</span>
					</>
				);
				return (
					<li key={item.key}>
						{item.href ? (
							<Link to={item.href} className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2">
								{content}
							</Link>
						) : (
							<div className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2">{content}</div>
						)}
					</li>
				);
			})}
		</ol>
	);
}

/* ------------------------------------------------------------------ */
/* Scales                                                              */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Area chart (single series, crosshair + tooltip, keyboard support)   */
/* ------------------------------------------------------------------ */

export interface Point {
	t: number;
	v: number;
}

export function AreaChart({
	points,
	formatX,
	formatTick,
	formatValue,
	label,
	height = 240,
}: {
	points: Point[];
	formatX: (t: number) => string;
	formatTick?: (t: number) => string;
	formatValue: (v: number) => string;
	label: string;
	height?: number;
}) {
	const gradientId = useId();
	const ref = useRef<HTMLDivElement>(null);
	const [active, setActive] = useState<number | null>(null);
	const [width, setWidth] = useState(640);
	const pad = { top: 12, right: 12, bottom: 28, left: 44 };

	const measure = (el: HTMLDivElement | null) => {
		ref.current = el;
		if (el && Math.abs(el.clientWidth - width) > 2) setWidth(el.clientWidth);
	};

	const maxV = Math.max(1, ...points.map((p) => p.v));
	const ticks = niceTicks(maxV);
	const top = ticks[ticks.length - 1];
	const innerW = Math.max(10, width - pad.left - pad.right);
	const innerH = height - pad.top - pad.bottom;
	const x = (i: number) => pad.left + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
	const y = (v: number) => pad.top + innerH - (v / top) * innerH;

	const { line, area } = useMemo(() => {
		if (!points.length) return { line: "", area: "" };
		const l = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
		return { line: l, area: `${l}L${x(points.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z` };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [points, width, height, top]);

	const xTickCount = Math.max(2, Math.min(6, Math.floor(innerW / 110)));
	const xTicks = points.length
		? Array.from({ length: Math.min(xTickCount, points.length) }, (_, k) => Math.round((k / Math.max(1, Math.min(xTickCount, points.length) - 1)) * (points.length - 1)))
		: [];

	const onMove = (clientX: number) => {
		const rect = ref.current?.getBoundingClientRect();
		if (!rect || !points.length) return;
		const rel = (clientX - rect.left - pad.left) / innerW;
		setActive(Math.max(0, Math.min(points.length - 1, Math.round(rel * (points.length - 1)))));
	};

	const onKey = (e: KeyboardEvent) => {
		if (!points.length) return;
		if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
			e.preventDefault();
			setActive((a) => Math.max(0, Math.min(points.length - 1, (a ?? points.length - 1) + (e.key === "ArrowRight" ? 1 : -1))));
		} else if (e.key === "Home") setActive(0);
		else if (e.key === "End") setActive(points.length - 1);
	};

	const last = points[points.length - 1];
	const peak = points.reduce((best, p) => (p.v > best.v ? p : best), points[0] ?? { t: 0, v: 0 });

	return (
		<div
			ref={measure}
			className="relative w-full touch-pan-y select-none focus-visible:outline-offset-4"
			tabIndex={0}
			role="img"
			aria-label={`${label}. ${points.length} points. Peak ${formatValue(peak.v)} on ${formatX(peak.t)}. Latest ${last ? formatValue(last.v) : "none"}. Use left and right arrow keys to explore.`}
			onPointerMove={(e) => onMove(e.clientX)}
			onPointerLeave={() => setActive(null)}
			onBlur={() => setActive(null)}
			onKeyDown={onKey}
		>
			<svg width="100%" height={height} aria-hidden className="block overflow-visible">
				<defs>
					<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
						<stop offset="0" stopColor="var(--chart-1)" stopOpacity="0.22" />
						<stop offset="1" stopColor="var(--chart-1)" stopOpacity="0.02" />
					</linearGradient>
				</defs>
				{ticks.map((t) => (
					<g key={t}>
						<line x1={pad.left} x2={pad.left + innerW} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" strokeWidth="1" />
						<text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-subtle text-[11px] tabular-nums">
							{formatValue(t)}
						</text>
					</g>
				))}
				{xTicks.map((i) => (
					<text key={i} x={x(i)} y={height - 8} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} className="fill-subtle text-[11px]">
						{(formatTick ?? formatX)(points[i].t)}
					</text>
				))}
				<path d={area} fill={`url(#${gradientId})`} />
				<path d={line} fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
				{active !== null && points[active] ? (
					<g>
						<line x1={x(active)} x2={x(active)} y1={pad.top} y2={pad.top + innerH} stroke="var(--border-strong)" strokeWidth="1" />
						<circle cx={x(active)} cy={y(points[active].v)} r="5" fill="var(--chart-1)" stroke="var(--surface-1)" strokeWidth="2" />
					</g>
				) : last ? (
					<circle cx={x(points.length - 1)} cy={y(last.v)} r="4" fill="var(--chart-1)" stroke="var(--surface-1)" strokeWidth="2" />
				) : null}
			</svg>
			{active !== null && points[active] ? (
				<ChartTooltip
					x={x(active)}
					y={y(points[active].v)}
					align={x(active) < 90 ? "left" : x(active) > width - 90 ? "right" : "center"}
					value={formatValue(points[active].v)}
					label={formatX(points[active].t)}
				/>
			) : null}
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Column chart (ordered categories: hours, weekdays, decades)         */
/* ------------------------------------------------------------------ */

export interface Column {
	key: string;
	label: string;
	value: number;
	tooltip: string;
	highlight?: boolean;
}

export function ColumnChart({
	columns,
	label,
	formatValue,
	height = 200,
	labelEvery = 1,
}: {
	columns: Column[];
	label: string;
	formatValue: (v: number) => string;
	height?: number;
	labelEvery?: number;
}) {
	const [active, setActive] = useState<number | null>(null);
	const max = Math.max(1, ...columns.map((c) => c.value));
	const peak = columns.reduce((b, c, i) => (c.value > columns[b].value ? i : b), 0);
	const plotH = height - 24;
	return (
		<div
			role="img"
			aria-label={`${label}. Highest: ${columns[peak]?.label} with ${formatValue(columns[peak]?.value ?? 0)}.`}
			className="relative"
			onPointerLeave={() => setActive(null)}
		>
			<div className="flex items-end gap-[2px] border-b border-line" style={{ height: plotH }}>
				{columns.map((c, i) => (
					<div
						key={c.key}
						className="group relative flex h-full flex-1 items-end justify-center"
						onPointerEnter={() => setActive(i)}
					>
						<div
							className={cn(
								"w-full max-w-6 rounded-t-[4px] transition-[height,background-color] duration-500",
								c.highlight || active === i ? "bg-accent" : "bg-chart",
							)}
							style={{ height: `${Math.max(c.value > 0 ? 2 : 0, (c.value / max) * 100)}%`, opacity: active === null || active === i ? 1 : 0.55 }}
						/>
					</div>
				))}
			</div>
			<div aria-hidden className="mt-2 flex gap-[2px]">
				{columns.map((c, i) => (
					<div key={c.key} className="flex-1 text-center text-[11px] text-subtle">
						{i % labelEvery === 0 ? c.label : ""}
					</div>
				))}
			</div>
			{active !== null ? (
				<ChartTooltip
					x={`${((active + 0.5) / columns.length) * 100}%`}
					y={plotH - (columns[active].value / max) * plotH}
					value={formatValue(columns[active].value)}
					label={columns[active].tooltip}
					align={active < 2 ? "left" : active > columns.length - 3 ? "right" : "center"}
				/>
			) : null}
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Heatmap (weekday x hour, sequential green)                          */
/* ------------------------------------------------------------------ */

const HEAT_STEPS = ["var(--heat-0)", "var(--heat-1)", "var(--heat-2)", "var(--heat-3)", "var(--heat-4)", "var(--heat-5)"];

export function Heatmap({
	grid,
	rowLabels,
	colLabel,
	formatValue,
	label,
}: {
	grid: number[][];
	rowLabels: string[];
	colLabel: (col: number) => string;
	formatValue: (v: number) => string;
	label: string;
}) {
	const [active, setActive] = useState<{ r: number; c: number } | null>(null);
	const max = Math.max(1, ...grid.flat());
	const step = (v: number) => (v <= 0 ? 0 : Math.min(5, 1 + Math.floor((v / max) * 4.999)));
	let peak = { r: 0, c: 0 };
	grid.forEach((row, r) => row.forEach((v, c) => {
		if (v > grid[peak.r][peak.c]) peak = { r, c };
	}));
	const cols = grid[0]?.length ?? 24;
	return (
		<div>
			<div role="region" aria-label={`${label} (scrollable)`} tabIndex={0} className="relative overflow-x-auto pb-1" onPointerLeave={() => setActive(null)}>
				<div
					role="img"
					aria-label={`${label}. Busiest: ${rowLabels[peak.r]} at ${colLabel(peak.c)}, ${formatValue(grid[peak.r]?.[peak.c] ?? 0)}.`}
					className="grid min-w-[34rem] gap-[3px]"
					style={{ gridTemplateColumns: `2.5rem repeat(${cols}, minmax(0, 1fr))` }}
				>
					{grid.map((row, r) => (
						<div key={r} className="contents">
							<div className="flex items-center text-[11px] text-subtle">{rowLabels[r]}</div>
							{row.map((v, c) => (
								<div
									key={c}
									onPointerEnter={() => setActive({ r, c })}
									className={cn("aspect-square rounded-[4px] transition-transform", active?.r === r && active?.c === c && "scale-110 ring-2 ring-fg")}
									style={{ background: HEAT_STEPS[step(v)] }}
								/>
							))}
						</div>
					))}
					<div />
					{Array.from({ length: cols }, (_, c) => (
						<div key={c} className="pt-1 text-center text-[10px] text-subtle">
							{c % 3 === 0 ? colLabel(c) : ""}
						</div>
					))}
				</div>
			</div>
			<div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
				<p aria-live="polite" className="min-h-4 tabular-nums">
					{active ? (
						<>
							<span className="font-semibold text-fg">{formatValue(grid[active.r][active.c])}</span> · {rowLabels[active.r]} {colLabel(active.c)}
						</>
					) : (
						"Hover a square for details"
					)}
				</p>
				<div aria-hidden className="flex items-center gap-1.5">
					<span>Less</span>
					{HEAT_STEPS.map((c) => (
						<span key={c} className="size-3 rounded-[3px]" style={{ background: c }} />
					))}
					<span>More</span>
				</div>
			</div>
		</div>
	);
}

/* ------------------------------------------------------------------ */
/* Meter & segmented bar                                               */
/* ------------------------------------------------------------------ */

export function Meter({ value, label, valueText }: { value: number; label: string; valueText: string }) {
	const pct = Math.max(0, Math.min(1, value)) * 100;
	return (
		<div>
			<div className="mb-2 flex items-baseline justify-between gap-3 text-sm">
				<span className="font-medium text-fg">{label}</span>
				<span className="text-muted tabular-nums">{valueText}</span>
			</div>
			<div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-valuetext={valueText} className="h-2 rounded-full bg-surface-3">
				<div className="h-2 rounded-full bg-chart transition-[width] duration-700" style={{ width: `${pct}%` }} />
			</div>
		</div>
	);
}

/** Tall segmented bar for a whole split into a few parts (green vs neutral). */
export function SplitBar({ parts, label }: { parts: { label: string; value: number; tone: "accent" | "muted" }[]; label: string }) {
	const total = parts.reduce((n, p) => n + p.value, 0) || 1;
	return (
		<div>
			<div role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(", ")}`} className="flex h-7 gap-[2px] overflow-hidden rounded-[4px]">
				{parts.map((p) =>
					p.value > 0 ? (
						<div
							key={p.label}
							className={cn("flex items-center px-2 text-xs font-bold", p.tone === "accent" ? "bg-chart text-[#0b0b0b]" : "bg-chart-muted text-fg")}
							style={{ width: `${(p.value / total) * 100}%` }}
						>
							{p.value / total >= 0.12 ? `${Math.round((p.value / total) * 100)}%` : ""}
						</div>
					) : null,
				)}
			</div>
			<ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
				{parts.map((p) => (
					<li key={p.label} className="flex items-center gap-2">
						<span aria-hidden className={cn("size-2.5 rounded-[3px]", p.tone === "accent" ? "bg-chart" : "bg-chart-muted")} />
						{p.label} <span className="tabular-nums">{formatCompact(p.value)}</span>
					</li>
				))}
			</ul>
		</div>
	);
}
