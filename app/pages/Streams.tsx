import { Activity, CalendarRange, Download, Disc3, Headphones, Mic2, Music2, SkipForward, Upload } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BarList, ColumnChart, StatTile, type Column } from "../components/charts/Charts";
import { ChartFrame } from "../components/charts/ChartFrame";
import { SaveStatus } from "../components/history/SaveStatus";
import { Artwork } from "../components/media/Artwork";
import { Button } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { EmptyState, SkeletonRows } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import * as H from "../analytics/history";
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
import type { Dataset } from "../history/dataset";
import { useHistory } from "../history/store";
import { cn } from "../lib/cn";
import { formatDate, formatDuration, formatListening, formatNumber, formatRelative, formatTime, pluralize } from "../lib/format";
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
	month: (t) => formatDate(t, { month: "short" }),
};

const rangeIds = STREAM_RANGES.map((r) => r.id);
const isRangeId = (v: string | null): v is StreamRangeId => rangeIds.includes(v as StreamRangeId);

function art(url: string | null | undefined, size: number) {
	return <Artwork images={url ? [{ url, width: 300, height: 300 }] : undefined} size={size} className="size-10 shrink-0 rounded-md" />;
}

function describeWindow(id: StreamRangeId, w: Window): string {
	if (id !== "custom") return STREAM_RANGES.find((r) => r.id === id)!.label;
	const last = w.to - 1;
	const sameDay = toDateInput(w.from) === toDateInput(last);
	return sameDay ? formatDate(w.from, { dateStyle: "medium" }) : `${formatDate(w.from, { dateStyle: "medium" })} – ${formatDate(last, { dateStyle: "medium" })}`;
}

function StreamsView({ ds }: { ds: Dataset }) {
	const [params, setParams] = useSearchParams();
	const rangeId: StreamRangeId = isRangeId(params.get("range")) ? (params.get("range") as StreamRangeId) : "1w";
	const customFrom = fromDateInput(params.get("from"));
	const customTo = fromDateInput(params.get("to"));
	// "Now" moves on every minute and whenever new plays are saved, so the last 24 hours stays current.
	const [tick, setTick] = useState(() => Date.now());
	useInterval(() => setTick(Date.now()), 60_000);
	const now = Math.max(tick, ds.updatedAt);
	// How many plays the log shows; starts over when the range changes.
	const rangeKey = `${rangeId}|${customFrom}|${customTo}`;
	const [more, setMore] = useState({ key: rangeKey, shown: PAGE });
	const shown = more.key === rangeKey ? more.shown : PAGE;
	const setShown = (update: (n: number) => number) => setMore({ key: rangeKey, shown: update(shown) });

	const w = useMemo(() => resolveWindow(rangeId, now, { from: customFrom, to: customTo }), [rangeId, now, customFrom, customTo]);
	const deferred = useDeferredValue(w);
	const stale = deferred !== w;
	const data = useMemo(() => {
		const range = { from: deferred.from, to: deferred.to };
		const bucket = bucketFor(deferred);
		return {
			bucket,
			totals: windowTotals(ds, deferred),
			previous: windowTotals(ds, previousWindow(deferred)),
			series: streamSeries(ds, deferred, bucket),
			songs: H.topTracks(ds, range, "plays", 10),
			artists: H.topArtists(ds, range, "plays", 10),
			albums: H.topAlbums(ds, range, "plays", 10),
		};
	}, [ds, deferred]);
	const plays = useMemo(() => playsInWindow(ds, deferred, shown), [ds, deferred, shown]);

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
	const delta = (a: number, b: number) => (b > 0 && rangeId !== "custom" ? { value: (a - b) / b, label: "vs the period before" } : null);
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
				<Segmented label="Time range" value={rangeId} onChange={setRange} options={STREAM_RANGES.map((r) => ({ value: r.id, label: r.short }))} />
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
								className="h-9 rounded-full border border-line-strong bg-surface-2 px-3 text-fg [color-scheme:dark] [[data-theme=light]_&]:[color-scheme:light]"
							/>
						</label>
						<label className="flex items-center gap-2">
							<span className="text-muted">to</span>
							<input
								type="date"
								value={params.get("to") ?? ""}
								max={toDateInput(now)}
								onChange={(e) => setCustom("to", e.target.value)}
								className="h-9 rounded-full border border-line-strong bg-surface-2 px-3 text-fg [color-scheme:dark] [[data-theme=light]_&]:[color-scheme:light]"
							/>
						</label>
					</fieldset>
				) : null}
			</div>

			<div aria-busy={stale} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
				<h2 className="sr-only">{title}</h2>
				<section aria-label="Totals" className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-4">
					<StatTile label="Streams" icon={<Activity />} value={formatNumber(t.streams)} delta={delta(t.streams, p.streams)} sub={`${formatNumber(t.streams / days)} a day on average`} />
					<StatTile label="Time listened" icon={<Headphones />} value={formatListening(t.ms)} delta={delta(t.ms, p.ms)} sub={`${formatNumber(t.ms / 60_000)} minutes`} />
					<StatTile label="Songs" icon={<Music2 />} value={formatNumber(t.songs)} sub="different songs played" />
					<StatTile label="Artists" icon={<Mic2 />} value={formatNumber(t.artists)} sub={t.skipped ? `${pluralize(t.skipped, "skip")} in this period` : "different artists"} />
				</section>

				{t.plays === 0 ? (
					<EmptyState icon={<CalendarRange />} title="No streams in this period" className="card mt-6">
						Nothing was played between {formatDate(deferred.from, { dateStyle: "medium", timeStyle: "short" })} and {formatDate(deferred.to, { dateStyle: "medium", timeStyle: "short" })}. Pick a longer range, or import your Spotify history to fill in the past.
					</EmptyState>
				) : (
					<>
						<ChartFrame
							title={`Streams · ${title}`}
							description={`Per ${data.bucket}. A stream is a play of 30 seconds or more, as Spotify counts them.`}
							className="mt-6"
							table={{
								columns: ["When", "Streams", "Time listened"],
								rows: data.series.map((pt) => [bucketLabel[data.bucket](pt.t), formatNumber(pt.streams), formatListening(pt.ms)]),
							}}
						>
							<ColumnChart columns={columns} label={`Streams per ${data.bucket}, ${title.toLowerCase()}`} formatValue={(v) => pluralize(v, "stream")} labelEvery={labelEvery} height={220} />
						</ChartFrame>

						<div className="mt-6 grid gap-6 lg:grid-cols-3">
							<ChartFrame title="Top songs" description="By streams in this period">
								<BarList
									label="Top songs"
									items={data.songs.map((s) => ({
										key: String(s.index),
										label: s.name,
										sublabel: s.artist,
										value: s.plays,
										display: formatNumber(s.plays),
										leading: art(ds.tracks[s.index]?.i, 40),
									}))}
								/>
							</ChartFrame>
							<ChartFrame title="Top artists" description="By streams in this period">
								<BarList label="Top artists" items={data.artists.map((a) => ({ key: a.name, label: a.name, sublabel: pluralize(a.tracks, "song"), value: a.plays, display: formatNumber(a.plays) }))} />
							</ChartFrame>
							<ChartFrame title="Top albums" description="By streams in this period">
								<BarList label="Top albums" items={data.albums.map((a) => ({ key: a.name, label: a.name, sublabel: pluralize(a.tracks, "song"), value: a.plays, display: formatNumber(a.plays) }))} />
							</ChartFrame>
						</div>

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
									onClick={() => downloadText(`streams-${toDateInput(deferred.from)}-to-${toDateInput(deferred.to - 1)}.csv`, toCsv(ds, deferred.from, deferred.to))}
								>
									Export CSV
								</Button>
							</div>
							<ol className="divide-y divide-line">
								{plays.items.map((play) => (
									<li key={play.index} className="flex items-center gap-3 py-2.5">
										{art(play.image, 40)}
										<div className="min-w-0 flex-1">
											<p className="truncate text-sm font-semibold text-fg">{play.name}</p>
											<p className="truncate text-xs text-muted">
												{play.artist}
												{play.album ? ` · ${play.album}` : ""}
											</p>
										</div>
										<div className="hidden shrink-0 items-center gap-2 text-xs text-muted sm:flex">
											{play.skipped ? (
												<span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5">
													<SkipForward aria-hidden className="size-3" /> Skipped
												</span>
											) : null}
											<span className="tabular-nums" data-tip={play.estimated ? "Length of the song (Spotify doesn't say exactly how long it played)" : "Time played"}>
												{play.estimated ? "≈ " : ""}
												{formatDuration(play.ms)}
											</span>
										</div>
										<time dateTime={new Date(play.ts).toISOString()} className="w-24 shrink-0 text-right text-xs text-muted tabular-nums" data-tip={formatDate(play.ts, { dateStyle: "full", timeStyle: "short" })}>
											{now - play.ts < 86_400_000 ? formatRelative(play.ts, now) : formatDate(play.ts, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
										</time>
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
					</>
				)}
			</div>
		</>
	);
}

export default function StreamsPage() {
	const dataset = useHistory((s) => s.dataset);
	const status = useHistory((s) => s.status);
	const storageError = useHistory((s) => s.storageError);
	const loading = status !== "ready";

	return (
		<Page title="Streams">
			<PageHeader
				eyebrow="Listening history"
				title="Streams"
				description="How much you've listened over any period. Every play is saved on this device: your imported Spotify history, plus new plays picked up while the app is open or in the tray."
			>
				<SaveStatus />
			</PageHeader>
			{loading ? (
				<SkeletonRows rows={6} />
			) : dataset && dataset.ts.length > 0 ? (
				<StreamsView ds={dataset} />
			) : storageError ? null : (
				<EmptyState
					icon={<Disc3 />}
					title="No listening history yet"
					className="card"
					action={
						<Link to="/import">
							<Button icon={<Upload aria-hidden className="size-4" />} tabIndex={-1}>
								Import your Spotify history
							</Button>
						</Link>
					}
				>
					New plays are saved automatically while the app runs (Spotify shares your last 50). To see your full past, request your data from Spotify and import it.
				</EmptyState>
			)}
		</Page>
	);
}
