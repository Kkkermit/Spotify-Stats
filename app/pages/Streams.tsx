import { Activity, CalendarRange, Download, Disc3, Headphones, Mic2, Music2, SkipForward, Upload } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ColumnChart, StatTile, type Column } from "../components/charts/Charts";
import { ChartFrame } from "../components/charts/ChartFrame";
import { monthTick } from "../components/charts/bucketLabels";
import { SaveStatus } from "../components/history/SaveStatus";
import { HistorySkeleton } from "../components/history/HistorySkeleton";
import { useHistoryPhase } from "../components/history/useHistoryPhase";
import { EntityArt } from "../components/history/EntitySheet";
import { openEntity } from "../components/history/sheetStore";
import { Rankings } from "../components/history/Rankings";
import { Button, ButtonLink } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { EmptyState, ErrorState } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import {
	bucketFor,
	fromDateInput,
	playsInWindow,
	previousWindow,
	resolveWindow,
	STREAM_RANGES,
	streamSeries,
	toDateInput,
	windowTotals,
	type StreamBucket,
	type StreamRangeId,
	type Window,
} from "../analytics/streams";
import { toCsv, downloadText } from "../history/csv";
import type { Range } from "../analytics/history";
import type { Dataset } from "../history/dataset";
import { useHistory } from "../history/store";
import { cn } from "../lib/cn";
import {
	formatDate,
	formatDuration,
	formatListening,
	formatNumber,
	formatRelative,
	formatTime,
	pluralize,
} from "../lib/format";
import { useInterval } from "../lib/hooks";

const PAGE = 50;

const bucketLabel: Record<StreamBucket, (t: number) => string> = {
	hour: (t) => formatTime(t),
	day: (t) => formatDate(t, { weekday: "short", day: "numeric", month: "short" }),
	week: (t) => `Week of ${formatDate(t, { day: "numeric", month: "short" })}`,
	month: (t) => formatDate(t, { month: "long", year: "numeric" }),
};
const tickLabel: Record<StreamBucket, (t: number) => string> = {
	hour: (t) => formatDate(t, { hour: "numeric" }),
	day: (t) => formatDate(t, { day: "numeric", month: "short" }),
	week: (t) => formatDate(t, { day: "numeric", month: "short" }),
	// With the year: a year or more of months repeats their names.
	month: monthTick,
};

const isRangeId = (v: string | null): v is StreamRangeId => STREAM_RANGES.some((r) => r.id === v);

const DATE_INPUT = "h-9 rounded-full border border-line-strong bg-surface-2 px-3 text-fg [color-scheme:dark] [[data-theme=light]_&]:[color-scheme:light]";

function describeWindow(id: StreamRangeId, w: Window): string {
	const preset = STREAM_RANGES.find((r) => r.id === id);
	if (id !== "custom" && preset) return preset.label;
	const last = w.to - 1;
	const sameDay = toDateInput(w.from) === toDateInput(last);
	return sameDay
		? formatDate(w.from, { dateStyle: "medium" })
		: `${formatDate(w.from, { dateStyle: "medium" })} – ${formatDate(last, { dateStyle: "medium" })}`;
}

/** Every play in the period, newest first, a page at a time; each opens that song's details. */
function PlayLog({ ds, window: w, range, rangeLabel, now }: { ds: Dataset; window: Window; range: Range; rangeLabel: string; now: number }) {
	const [shown, setShown] = useState(PAGE);
	const plays = useMemo(() => playsInWindow(ds, w, shown), [ds, w, shown]);
	const when = (ts: number) =>
		now - ts < 86_400_000
			? formatRelative(ts, now)
			: formatDate(ts, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
	return (
		<section aria-labelledby="plays-heading" className="card mt-6 p-5 sm:p-6">
			<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
				<div>
					<h3 id="plays-heading" className="font-bold text-fg">
						Every play
					</h3>
					<p className="mt-1 text-sm text-muted">{pluralize(plays.total, "play")}, newest first</p>
				</div>
				<Button
					variant="outline"
					size="sm"
					icon={<Download aria-hidden className="size-4" />}
					onClick={() =>
						downloadText(
							`streams-${toDateInput(w.from)}-to-${toDateInput(w.to - 1)}.csv`,
							toCsv(ds, w.from, w.to),
						)
					}
				>
					Export CSV
				</Button>
			</div>
			<ol className="divide-y divide-line">
				{plays.items.map((play) => (
					<li key={play.index}>
						<button
							type="button"
							onClick={() =>
								openEntity({ ref: { kind: "track", track: ds.track[play.index] }, range, rangeLabel })
							}
							className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
						>
							<EntityArt
								row={{
									ref: { kind: "track", track: ds.track[play.index] },
									uri: play.uri,
									image: play.image,
									name: play.name,
								}}
							/>
							<div className="min-w-0 flex-1">
								<p className="truncate text-sm font-semibold text-fg">{play.name}</p>
								<p className="flex min-w-0 gap-1 text-xs text-muted">
									<span className="truncate">
										{play.artist}
										{play.album ? ` · ${play.album}` : ""}
									</span>
									{/* On phones the time joins this line, so the song's name keeps the row's width. */}
									<time dateTime={new Date(play.ts).toISOString()} className="shrink-0 whitespace-nowrap tabular-nums sm:hidden">
										· {when(play.ts)}
									</time>
								</p>
							</div>
							<div className="hidden shrink-0 items-center gap-2 text-xs text-muted sm:flex">
								{play.skipped ? (
									<span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5">
										<SkipForward aria-hidden className="size-3" /> Skipped
									</span>
								) : null}
								<span
									className="tabular-nums"
									data-tip={
										play.estimated
											? "Length of the song (Spotify doesn't say exactly how long it played)"
											: "Time played"
									}
								>
									{play.estimated ? "≈ " : ""}
									{formatDuration(play.ms)}
								</span>
							</div>
							<time
								dateTime={new Date(play.ts).toISOString()}
								className="hidden min-w-24 shrink-0 text-right text-xs whitespace-nowrap text-muted tabular-nums sm:block"
								data-tip={formatDate(play.ts, { dateStyle: "full", timeStyle: "short" })}
							>
								{when(play.ts)}
							</time>
						</button>
					</li>
				))}
			</ol>
			{plays.total > plays.items.length ? (
				<div className="mt-4 flex justify-center">
					<Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE * 4)}>
						Show more ({formatNumber(plays.total - plays.items.length)} left)
					</Button>
				</div>
			) : null}
		</section>
	);
}

function StreamsView({ ds }: { ds: Dataset }) {
	const [params, setParams] = useSearchParams();
	const rawRange = params.get("range");
	const rangeId: StreamRangeId = isRangeId(rawRange) ? rawRange : "1w";
	const customFrom = fromDateInput(params.get("from"));
	const customTo = fromDateInput(params.get("to"));
	// "Now" moves on every minute and whenever new plays are saved, so the last 24 hours stays current.
	const [tick, setTick] = useState(() => Date.now());
	useInterval(() => setTick(Date.now()), 60_000);
	const now = Math.max(tick, ds.updatedAt);
	// The play log starts over (first page only) whenever the range changes.
	const rangeKey = `${rangeId}|${customFrom}|${customTo}`;

	const firstPlay = ds.ts.length ? ds.ts[0] : null;
	const w = useMemo(
		() => resolveWindow(rangeId, now, { from: customFrom, to: customTo }, firstPlay),
		[rangeId, now, customFrom, customTo, firstPlay],
	);
	const deferred = useDeferredValue(w);
	const stale = deferred !== w;
	const range = useMemo(() => ({ from: deferred.from, to: deferred.to }), [deferred]);
	const data = useMemo(() => {
		const bucket = bucketFor(deferred);
		return {
			bucket,
			totals: windowTotals(ds, deferred),
			previous: windowTotals(ds, previousWindow(deferred)),
			series: streamSeries(ds, deferred, bucket),
		};
	}, [ds, deferred]);

	// Build on the address as it is now, not as of the last render: two quick changes (From,
	// then To) must not overwrite each other.
	const current = () => new URLSearchParams(window.location.search);
	const setRange = (id: StreamRangeId) => {
		const next = current();
		next.set("range", id);
		if (id === "custom" && (!customFrom || !customTo)) {
			const fallback = resolveWindow("custom", now);
			next.set("from", toDateInput(fallback.from));
			next.set("to", toDateInput(fallback.to - 1));
		}
		setParams(next, { replace: true });
	};
	const setCustom = (key: "from" | "to", value: string) => {
		if (!fromDateInput(value)) return;
		const next = current();
		next.set("range", "custom");
		next.set(key, value);
		setParams(next, { replace: true });
	};

	const t = data.totals;
	const p = data.previous;
	const delta = (a: number, b: number) =>
		b > 0 && rangeId !== "custom" && rangeId !== "all" ? { value: (a - b) / b, label: "vs the period before" } : null;
	const days = Math.max(1, (deferred.to - deferred.from) / 86_400_000);
	const columns: Column[] = data.series.map((pt, i) => ({
		key: String(pt.t),
		label: tickLabel[data.bucket](pt.t),
		value: pt.streams,
		tooltip: `${bucketLabel[data.bucket](pt.t)} · ${formatListening(pt.ms)}`,
		highlight: i === data.series.length - 1 && rangeId !== "custom",
	}));
	const labelEvery = Math.max(1, Math.ceil(columns.length / 8));
	const title = describeWindow(rangeId, deferred);

	return (
		<>
			<div className="mb-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
				<Segmented
					label="Time range"
					value={rangeId}
					onChange={setRange}
					options={STREAM_RANGES.map((r) => ({ value: r.id, label: r.short }))}
				/>
				{rangeId === "custom" ? (
					<fieldset className="flex flex-wrap items-center gap-2 text-sm">
						<legend className="sr-only">Custom date range</legend>
						<label className="flex items-center gap-2">
							<span className="text-muted">From</span>
							<input
								type="date"
								value={params.get("from") ?? ""}
								max={toDateInput(now)}
								onChange={(e) => setCustom("from", e.target.value)}
								className={DATE_INPUT}
							/>
						</label>
						<label className="flex items-center gap-2">
							<span className="text-muted">to</span>
							<input
								type="date"
								value={params.get("to") ?? ""}
								max={toDateInput(now)}
								onChange={(e) => setCustom("to", e.target.value)}
								className={DATE_INPUT}
							/>
						</label>
					</fieldset>
				) : null}
			</div>

			<div aria-busy={stale} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
				<h2 className="sr-only">{title}</h2>
				<section aria-label="Totals" className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-4">
					<StatTile
						label="Streams"
						icon={<Activity />}
						value={formatNumber(t.streams)}
						delta={delta(t.streams, p.streams)}
						sub={`${formatNumber(t.streams / days)} a day on average`}
					/>
					<StatTile
						label="Time listened"
						icon={<Headphones />}
						value={formatListening(t.ms)}
						delta={delta(t.ms, p.ms)}
						sub={`${formatNumber(t.ms / 60_000)} minutes`}
					/>
					<StatTile label="Songs" icon={<Music2 />} value={formatNumber(t.songs)} sub="different songs played" />
					<StatTile
						label="Artists"
						icon={<Mic2 />}
						value={formatNumber(t.artists)}
						sub={t.skipped ? `${pluralize(t.skipped, "skip")} in this period` : "different artists"}
					/>
				</section>

				{t.plays === 0 ? (
					<EmptyState icon={<CalendarRange />} title="No streams in this period" className="card mt-6">
						Nothing was played between {formatDate(deferred.from, { dateStyle: "medium", timeStyle: "short" })} and{" "}
						{formatDate(deferred.to, { dateStyle: "medium", timeStyle: "short" })}. Pick a longer range, or import your
						Spotify history to fill in the past.
					</EmptyState>
				) : (
					<>
						<ChartFrame
							title={`Streams · ${title}`}
							description={`Per ${data.bucket}. A stream is a play of 30 seconds or more, as Spotify counts them.`}
							className="mt-6"
							table={{
								columns: ["When", "Streams", "Time listened"],
								rows: data.series.map((pt) => [
									bucketLabel[data.bucket](pt.t),
									formatNumber(pt.streams),
									formatListening(pt.ms),
								]),
							}}
						>
							<ColumnChart
								columns={columns}
								label={`Streams per ${data.bucket}, ${title.toLowerCase()}`}
								formatValue={(v) => pluralize(v, "stream")}
								labelEvery={labelEvery}
								height={220}
							/>
						</ChartFrame>

						<Rankings ds={ds} range={range} rangeLabel={title} now={now} />

						<PlayLog key={rangeKey} ds={ds} window={deferred} range={range} rangeLabel={title} now={now} />
					</>
				)}
			</div>
		</>
	);
}

export default function Streams() {
	const dataset = useHistory((s) => s.dataset);
	const history = useHistoryPhase();
	const storageError = useHistory((s) => s.storageError);

	return (
		<Page title="Streams">
			<PageHeader
				eyebrow="Listening history"
				title="Streams"
				description="How much you've listened over any period. Every play is saved on this device: your imported Spotify history, plus new plays picked up while the app is open or in the tray."
			>
				<SaveStatus />
			</PageHeader>
			{history.phase === "error" ? (
				<ErrorState error={history.error} onRetry={history.retry} />
			) : history.phase === "loading" ? (
				<HistorySkeleton />
			) : dataset && dataset.ts.length > 0 ? (
				<StreamsView ds={dataset} />
			) : storageError ? null : (
				<EmptyState
					icon={<Disc3 />}
					title="No listening history yet"
					className="card"
					action={
						<ButtonLink to="/import" icon={<Upload aria-hidden className="size-4" />}>
							Import your Spotify history
						</ButtonLink>
					}
				>
					New plays are saved automatically while the app runs (Spotify shares your last 50). To see your full past,
					request your data from Spotify and import it.
				</EmptyState>
			)}
		</Page>
	);
}
