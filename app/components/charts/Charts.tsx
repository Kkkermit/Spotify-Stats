import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import { formatCompact } from "../../lib/format";
import { Skeleton } from "../ui/Feedback";
import { ChartStatus, ChartTooltip } from "./ChartFrame";
import { COLUMN_GAP, LABEL_CHAR_PX, labelStep, niceTicks } from "./scale";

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
			{/* Two lines before an ellipsis: a top artist cut to "The Analog S…" says too little. */}
			<p className="line-clamp-2 text-3xl font-extrabold tracking-tight break-words text-fg">{value}</p>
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

/** A stat tile on its way: StatTile's card, padding and line heights, so nothing moves when it fills in. */
export function StatTileSkeleton({ className }: { className?: string }) {
	return (
		<div aria-hidden className={cn("card flex min-w-0 flex-col gap-2 p-5", className)}>
			<Skeleton className="my-0.5 h-4 w-1/2" />
			<Skeleton className="my-1 h-7 w-2/3" />
			<Skeleton className="my-0.5 h-4 w-3/5" />
		</div>
	);
}

interface BarItem {
	key: string;
	label: string;
	sublabel?: string;
	value: number;
	display: string;
	href?: string;
	/** Opens details (a button instead of a link). */
	onSelect?: () => void;
	leading?: ReactNode;
}

/**
 * Ranked horizontal bars in one hue, the value at the end of each row. Bars are measured against
 * the longest one (or `max`), so shares as small as 0.08 still read apart. `ranked={false}` drops
 * the position numbers for lists in another order (years, oldest last).
 */
export function BarList({ items, max, label, ranked = true }: { items: BarItem[]; max?: number; label: string; ranked?: boolean }) {
	const top = max ?? (Math.max(0, ...items.map((i) => i.value)) || 1);
	return (
		<ol aria-label={label} className="space-y-1">
			{items.map((item, idx) => {
				const pct = Math.max(1.5, (item.value / top) * 100);
				const content = (
					<>
						{ranked ? <span className="w-5 shrink-0 text-right text-xs text-subtle tabular-nums">{idx + 1}</span> : null}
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
						) : item.onSelect ? (
							<button
								type="button"
								onClick={item.onSelect}
								className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
							>
								{content}
							</button>
						) : (
							<div className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2">{content}</div>
						)}
					</li>
				);
			})}
		</ol>
	);
}

interface Point {
	t: number;
	v: number;
}

const PAD = { top: 12, right: 12, bottom: 28, left: 44 };

/** Tracks an element's width as it resizes (window, sidebar, container). */
function useWidth(ref: RefObject<HTMLElement | null>, initial: number): number {
	const [width, setWidth] = useState(initial);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const measure = () => setWidth((w) => (Math.abs(el.clientWidth - w) > 2 ? el.clientWidth : w));
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [ref]);
	return width;
}

function linearScales(count: number, innerW: number, innerH: number, top: number) {
	return {
		x: (i: number) => PAD.left + (count <= 1 ? innerW / 2 : (i / (count - 1)) * innerW),
		y: (v: number) => PAD.top + innerH - (v / top) * innerH,
	};
}

/** Top of the value axis: the last round tick at or above the highest point. */
function axisTop(points: Point[]): number {
	const ticks = niceTicks(Math.max(1, ...points.map((p) => p.v)));
	return ticks[ticks.length - 1];
}

function areaPaths(points: Point[], innerW: number, innerH: number): { line: string; area: string } {
	if (!points.length) return { line: "", area: "" };
	const { x, y } = linearScales(points.length, innerW, innerH, axisTop(points));
	const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
	return { line, area: `${line}L${x(points.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z` };
}

/** One series over time, with a crosshair and tooltip that follow the pointer or the arrow keys. */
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
	const width = useWidth(ref, 640);

	const ticks = niceTicks(Math.max(1, ...points.map((p) => p.v)));
	const innerW = Math.max(10, width - PAD.left - PAD.right);
	const innerH = height - PAD.top - PAD.bottom;
	const { x, y } = linearScales(points.length, innerW, innerH, ticks[ticks.length - 1]);
	// Memoised so hovering (a re-render per pointer move) doesn't rebuild long paths.
	const { line, area } = useMemo(() => areaPaths(points, innerW, innerH), [points, innerW, innerH]);

	const xTickCount = Math.max(2, Math.min(6, Math.floor(innerW / 110)));
	const xTicks = points.length
		? Array.from({ length: Math.min(xTickCount, points.length) }, (_, k) => Math.round((k / Math.max(1, Math.min(xTickCount, points.length) - 1)) * (points.length - 1)))
		: [];

	const onMove = (clientX: number) => {
		const rect = ref.current?.getBoundingClientRect();
		if (!rect || !points.length) return;
		const rel = (clientX - rect.left - PAD.left) / innerW;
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
		// The tooltip is the chart's live region, so it sits beside the image: an image's contents
		// are hidden from screen readers, and what changes there is never read out.
		<div className="relative w-full">
			<div
				ref={ref}
				className="w-full touch-pan-y select-none focus-visible:outline-offset-4"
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
							<line x1={PAD.left} x2={PAD.left + innerW} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" strokeWidth="1" />
							<text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-subtle text-[11px] tabular-nums">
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
							<line x1={x(active)} x2={x(active)} y1={PAD.top} y2={PAD.top + innerH} stroke="var(--border-strong)" strokeWidth="1" />
							<circle cx={x(active)} cy={y(points[active].v)} r="5" fill="var(--chart-1)" stroke="var(--surface-1)" strokeWidth="2" />
						</g>
					) : last ? (
						<circle cx={x(points.length - 1)} cy={y(last.v)} r="4" fill="var(--chart-1)" stroke="var(--surface-1)" strokeWidth="2" />
					) : null}
				</svg>
			</div>
			{active !== null && points[active] ? (
				<ChartTooltip
					x={x(active)}
					y={y(points[active].v)}
					align={x(active) < 90 ? "left" : x(active) > width - 90 ? "right" : "center"}
					value={formatValue(points[active].v)}
					label={formatX(points[active].t)}
				/>
			) : null}
			<ChartStatus>{active !== null && points[active] ? `${formatX(points[active].t)}: ${formatValue(points[active].v)}` : ""}</ChartStatus>
		</div>
	);
}

export interface Column {
	key: string;
	label: string;
	value: number;
	tooltip: string;
	highlight?: boolean;
}

/**
 * Ordered categories as columns (hours, weekdays, decades, days of a period). Hover, or focus and
 * the arrow keys, show each one's value.
 */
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
	const ref = useRef<HTMLDivElement>(null);
	const width = useWidth(ref, 0);
	const [active, setActive] = useState<number | null>(null);
	const max = Math.max(1, ...columns.map((c) => c.value));
	const peak = columns.reduce((b, c, i) => (c.value > columns[b].value ? i : b), 0);
	const plotH = height - 24;
	// The data can change under a hovered column (fewer columns): show no tooltip then.
	const hovered = active !== null ? columns[active] : undefined;
	const step = labelStep(
		columns.map((c) => c.label),
		width,
		labelEvery,
	);
	const columnWidth = columns.length ? (width - COLUMN_GAP * (columns.length - 1)) / columns.length : 0;

	const onKey = (e: KeyboardEvent) => {
		if (!columns.length) return;
		const last = columns.length - 1;
		const next =
			e.key === "ArrowRight"
				? Math.min(last, (active ?? peak - 1) + 1)
				: e.key === "ArrowLeft"
					? Math.max(0, (active ?? peak + 1) - 1)
					: e.key === "Home"
						? 0
						: e.key === "End"
							? last
							: null;
		if (next === null) return;
		e.preventDefault();
		setActive(next);
	};

	return (
		// As in AreaChart, the tooltip (a live region) sits beside the image, not inside it.
		<div className="relative" onPointerLeave={() => setActive(null)}>
			<div
				ref={ref}
				role="img"
				tabIndex={0}
				aria-label={`${label}. Highest: ${columns[peak]?.label} with ${formatValue(columns[peak]?.value ?? 0)}. Use left and right arrow keys to explore.`}
				className="rounded-sm focus-visible:outline-offset-4"
				onBlur={() => setActive(null)}
				onKeyDown={onKey}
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
				{/* One line of labels, each centred under its column but kept inside the chart: a label
				    may be wider than its column, never wider than the gap to the next label. */}
				<div aria-hidden className="relative mt-2 h-4 text-[11px] whitespace-nowrap text-subtle">
					{columns.map((c, i) => {
						if (i % step !== 0) return null;
						const centre = i * (columnWidth + COLUMN_GAP) + columnWidth / 2;
						const half = (c.label.length * LABEL_CHAR_PX) / 2;
						const edge = width > 0 && centre - half < 0 ? "start" : width > 0 && centre + half > width ? "end" : "centre";
						return (
							<span
								key={c.key}
								className="absolute top-0"
								style={
									edge === "start"
										? { left: 0 }
										: edge === "end"
											? { right: 0 }
											: { left: width > 0 ? centre : `${((i + 0.5) / columns.length) * 100}%`, transform: "translateX(-50%)" }
								}
							>
								{c.label}
							</span>
						);
					})}
				</div>
			</div>
			{active !== null && hovered ? (
				<ChartTooltip
					x={`${((active + 0.5) / columns.length) * 100}%`}
					y={plotH - (hovered.value / max) * plotH}
					value={formatValue(hovered.value)}
					label={hovered.tooltip}
					align={active < 2 ? "left" : active > columns.length - 3 ? "right" : "center"}
				/>
			) : null}
			<ChartStatus>{hovered ? `${hovered.tooltip}: ${formatValue(hovered.value)}` : ""}</ChartStatus>
		</div>
	);
}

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

/** Tall segmented bar for a whole split into a few parts (accent vs neutral). */
export function SplitBar({ parts, label }: { parts: { label: string; value: number; tone: "accent" | "muted" }[]; label: string }) {
	const total = parts.reduce((n, p) => n + p.value, 0) || 1;
	return (
		<div>
			<div role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(", ")}`} className="flex h-7 gap-[2px] overflow-hidden rounded-[4px]">
				{parts.map((p) =>
					p.value > 0 ? (
						<div
							key={p.label}
							className={cn("flex items-center px-2 text-xs font-bold", p.tone === "accent" ? "bg-chart text-[var(--chart-ink)]" : "bg-chart-muted text-fg")}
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
