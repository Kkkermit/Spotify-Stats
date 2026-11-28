import {
	Award,
	BookOpen,
	CalendarDays,
	Clock3,
	Compass,
	Disc3,
	Flame,
	Headphones,
	Mic2,
	Music2,
	Podcast,
	Repeat,
	SkipForward,
	Sparkles,
	Timer,
	TrendingDown,
	TrendingUp,
	Upload,
} from "lucide-react";
import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { entityRows, findEntity, sortEntities, type EntityRef, type EntityRow } from "../analytics/entities";
import * as H from "../analytics/history";
import { popularityExtremes, tasteShift } from "../analytics/topLists";
import { ChartFrame } from "../components/charts/ChartFrame";
import { EntityArt } from "../components/history/EntitySheet";
import { openEntity } from "../components/history/entitySheet";
import { AreaChart, BarList, ColumnChart, SplitBar, StatTile } from "../components/charts/Charts";
import { CalendarHeatmap, WeekHeatmap } from "../components/charts/Heatmaps";
import { Artwork } from "../components/media/Artwork";
import { ButtonLink } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { EmptyState, ErrorState, Notice, SkeletonRows, Spinner } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { FLAG, rangeIndices, UNKNOWN, type Dataset } from "../history/dataset";
import { useHistory } from "../history/store";
import {
	formatCompact,
	formatDate,
	formatListening,
	formatNumber,
	formatPercent,
	hourLabel,
	pluralize,
	WEEKDAYS_SHORT,
} from "../lib/format";
import { useTopArtists, useTopTracks } from "../spotify/queries";
import type { Track } from "../spotify/types";
import { Link } from "react-router";
import { cn } from "../lib/cn";

type Tab = "history" | "taste";

export default function Insights() {
	const dataset = useHistory((s) => s.dataset);
	const status = useHistory((s) => s.status);
	const has = Boolean(dataset && dataset.ts.length);
	const [tab, setTab] = useState<Tab>("history");
	const active: Tab = has ? tab : "taste";

	return (
		<Page title="Insights">
			<PageHeader
				eyebrow="Analytics"
				title="Insights"
				description={
					has
						? "Deep stats from your listening history and Spotify's top lists."
						: "Stats from Spotify's top lists. Import your history for lifetime minutes and much more."
				}
				actions={
					has ? (
						<Segmented
							label="Insight source"
							value={tab}
							onChange={setTab}
							options={[
								{ value: "history", label: "Listening history" },
								{ value: "taste", label: "Taste profile" },
							]}
						/>
					) : null
				}
			/>
			{status === "loading" ? (
				<div className="grid h-60 place-items-center">
					<Spinner label="Loading your history" />
				</div>
			) : active === "history" && dataset ? (
				<HistoryInsights ds={dataset} />
			) : (
				<>
					{!has ? (
						<div className="card mb-8 flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center">
							<span
								aria-hidden
								className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text"
							>
								<Upload className="size-5" />
							</span>
							<p className="flex-1 text-sm leading-relaxed text-muted">
								<strong className="text-fg">Unlock the full picture.</strong> Your Spotify data export adds lifetime
								listening time, a listening heatmap, streaks, skips, devices, countries, discovery and year-by-year
								stats.
							</p>
							<ButtonLink to="/import" size="sm">
								Import history
							</ButtonLink>
						</div>
					) : null}
					<TasteInsights />
				</>
			)}
		</Page>
	);
}

/* ------------------------------------------------------------------ */

function HistoryInsights({ ds }: { ds: Dataset }) {
	const presets = useMemo(() => H.rangePresets(ds), [ds]);
	const [presetId, setPresetId] = useState("all");
	const [rankBy, setRankBy] = useState<H.RankBy>("ms");
	const [now] = useState(() => Date.now());
	// Controls update instantly; the heavy figures follow in a deferred render.
	const deferredPresetId = useDeferredValue(presetId);
	const deferredRankBy = useDeferredValue(rankBy);
	const stale = deferredPresetId !== presetId || deferredRankBy !== rankBy;
	const preset = presets.find((p) => p.id === deferredPresetId) ?? presets[0];
	const range = preset.range;

	const data = useMemo(() => {
		const [s, e] = rangeIndices(ds, range.from, range.to);
		const span = e > s ? ds.ts[e - 1] - ds.ts[s] : 0;
		const bucket = H.autoBucket(span);
		let completed = 0;
		let skipped = 0;
		let shuffle = 0;
		let detailed = 0;
		let offline = 0;
		for (let i = s; i < e; i++) {
			// Only extended-history plays carry skip/shuffle/offline data (same rule as summary()).
			if (ds.flags[i] & FLAG.estimated || ds.platform[i] === UNKNOWN) continue;
			detailed++;
			if (ds.flags[i] & FLAG.skipped) skipped++;
			else completed++;
			if (ds.flags[i] & FLAG.shuffle) shuffle++;
			if (ds.flags[i] & FLAG.offline) offline++;
		}
		return {
			summary: H.summary(ds, range),
			series: H.timeSeries(ds, range, bucket),
			bucket,
			heat: H.heatmapDetail(ds, range),
			calendar: H.calendarDays(ds, range),
			artists: sortEntities(entityRows(ds, "artist", range), deferredRankBy === "ms" ? "ms" : "streams").slice(0, 10),
			tracks: sortEntities(entityRows(ds, "track", range), deferredRankBy === "ms" ? "ms" : "streams").slice(0, 10),
			albums: sortEntities(entityRows(ds, "album", range), deferredRankBy === "ms" ? "ms" : "streams").slice(0, 10),
			least: H.leastPlayed(ds, range, 12),
			oneHitArtists: H.oneHitArtistsCount(ds, range),
			forgotten: H.forgottenFavourites(ds, now, 120, 10),
			skips: H.mostSkipped(ds, range),
			platforms: H.platforms(ds, range),
			countries: H.countries(ds, range),
			discovery: H.discovery(ds, range).slice(-24),
			records: H.records(ds, range),
			years: H.years(ds),
			habits: { completed, skipped, shuffle, detailed, offline },
			weekdays: H.weekdays(ds, range),
			podcasts: H.podcastSummary(ds, range),
		};
	}, [ds, range, deferredRankBy, now]);

	const s = data.summary;
	if (!s.plays) {
		return (
			<>
				<RangeRow presets={presets} value={presetId} onChange={setPresetId} />
				<EmptyState icon={<CalendarDays />} title="No plays in this period">
					Pick a different time range.
				</EmptyState>
			</>
		);
	}

	const bucketFmt: Record<H.Bucket, (t: number) => string> = {
		day: (t) => formatDate(t, { day: "numeric", month: "short", year: "numeric" }),
		week: (t) => `Week of ${formatDate(t, { day: "numeric", month: "short", year: "numeric" })}`,
		month: (t) => formatDate(t, { month: "long", year: "numeric" }),
		year: (t) => String(new Date(t).getFullYear()),
	};
	const tickFmt: Record<H.Bucket, (t: number) => string> = {
		day: (t) => formatDate(t, { day: "numeric", month: "short" }),
		week: (t) => formatDate(t, { day: "numeric", month: "short" }),
		month: (t) => formatDate(t, { month: "short", year: "2-digit" }),
		year: (t) => String(new Date(t).getFullYear()),
	};
	const metric = (r: { ms: number; streams: number }) =>
		deferredRankBy === "ms" ? formatListening(r.ms) : pluralize(r.streams, "play");
	const open = (ref: EntityRef) => openEntity({ ref, range, rangeLabel: preset.label });
	const rankItems = (rows: EntityRow[], sub: (r: EntityRow) => string) =>
		rows.map((r) => ({
			key: r.key,
			label: r.name,
			sublabel: sub(r),
			value: deferredRankBy === "ms" ? r.ms : r.streams,
			display: metric(r),
			leading: <EntityArt row={r} />,
			onSelect: () => open(r.ref),
		}));
	const r = data.records;
	const hasDetail = data.habits.detailed > 0;

	return (
		<>
			<RangeRow presets={presets} value={presetId} onChange={setPresetId} />

			<div aria-busy={stale} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
				<section aria-label="Summary" className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-4">
					<StatTile
						className="xs:col-span-2"
						label="Total listening time"
						icon={<Clock3 />}
						value={formatListening(s.totalMs)}
						sub={`${formatNumber(Math.round(s.totalMs / 60000))} minutes · ${formatNumber(Math.round(s.totalMs / 3_600_000))} hours`}
					/>
					<StatTile label="Plays" icon={<Music2 />} value={formatCompact(s.streams)} sub="Played for 30 s or more" />
					<StatTile
						label="Active days"
						icon={<CalendarDays />}
						value={formatNumber(s.activeDays)}
						sub={`${formatListening(s.avgMsPerActiveDay)} per active day`}
					/>
					<StatTile label="Different tracks" icon={<Disc3 />} value={formatCompact(s.uniqueTracks)} />
					<StatTile label="Different artists" icon={<Mic2 />} value={formatCompact(s.uniqueArtists)} />
					<StatTile
						label="Longest streak"
						icon={<Flame />}
						value={pluralize(s.longestStreak.days, "day")}
						sub={s.longestStreak.start ? `From ${formatDate(s.longestStreak.start)}` : undefined}
					/>
					<StatTile
						label="Skip rate"
						icon={<SkipForward />}
						value={s.skipRate != null ? formatPercent(s.skipRate) : "–"}
						sub={s.skipRate != null ? "Of detailed plays" : "Needs extended history"}
					/>
				</section>

				{s.estimatedShare > 0.5 ? (
					<Notice className="mt-4">
						Most plays in this range were logged by the app from “recently played”, so listening time assumes each track
						was played in full.
					</Notice>
				) : null}

				<div className="mt-8 grid gap-6">
					<ChartFrame
						title="Listening over time"
						description={`Listening time per ${data.bucket}`}
						table={{
							columns: [data.bucket[0].toUpperCase() + data.bucket.slice(1), "Minutes", "Plays"],
							rows: data.series.map((p) => [bucketFmt[data.bucket](p.t), Math.round(p.ms / 60000), p.plays]),
						}}
					>
						<AreaChart
							label="Listening time over time"
							points={data.series.map((p) => ({ t: p.t, v: p.ms / 3_600_000 }))}
							formatX={bucketFmt[data.bucket]}
							formatTick={tickFmt[data.bucket]}
							formatValue={(v) => (v === 0 ? "0" : v < 10 ? `${v.toFixed(1)} h` : `${Math.round(v)} h`)}
						/>
					</ChartFrame>

					<ChartFrame
						title="When you listen"
						description="Each square is one hour of the week, added up over the period, in your local time. Hollow squares had no listening."
						table={{
							columns: ["Day", ...Array.from({ length: 24 }, (_, h) => `${hourLabel(h)} (min)`)],
							rows: data.heat.ms.map((row, d) => [WEEKDAYS_SHORT[d], ...row.map((ms) => Math.round(ms / 60000))]),
						}}
					>
						<WeekHeatmap detail={data.heat} label="Listening by day of the week and hour" />
					</ChartFrame>

					{data.calendar ? (
						<ChartFrame
							title="Listening calendar"
							description="Every day of the period, a column per week. Stronger greens mean more listening; hollow squares are days without any. Select a day to see what you played."
							table={{
								columns: ["Date", "Minutes", "Plays"],
								rows: Array.from(data.calendar.ms, (ms, i) => ({ ms, i }))
									.filter((d) => d.ms > 0)
									.reverse()
									.map(({ ms, i }) => [
										formatDate(H.dayStart(data.calendar!.firstDay + i), { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
										Math.round(ms / 60000),
										data.calendar!.plays[i],
									]),
							}}
						>
							<CalendarHeatmap days={data.calendar} label="Listening calendar" now={now} />
						</ChartFrame>
					) : null}
				</div>

				<Section
					id="top"
					title="Your top lists"
					description={preset.label}
					action={
						<Segmented
							size="sm"
							label="Rank by"
							value={rankBy}
							onChange={setRankBy}
							options={[
								{ value: "ms", label: "Time" },
								{ value: "plays", label: "Plays" },
							]}
						/>
					}
				>
					<div className="grid gap-6 lg:grid-cols-2 2xl:grid-cols-3">
						<ChartFrame
							title="Top artists"
							table={{
								columns: ["Artist", "Minutes", "Plays"],
								rows: data.artists.map((a) => [a.name, Math.round(a.ms / 60000), a.streams]),
							}}
						>
							<BarList label="Top artists" items={rankItems(data.artists, (a) => pluralize(a.songs, "track"))} />
						</ChartFrame>
						<ChartFrame
							title="Top tracks"
							table={{
								columns: ["Track", "Artist", "Minutes", "Plays"],
								rows: data.tracks.map((t) => [t.name, t.artist, Math.round(t.ms / 60000), t.streams]),
							}}
						>
							<BarList label="Top tracks" items={rankItems(data.tracks, (t) => t.artist)} />
						</ChartFrame>
						<ChartFrame
							title="Top albums"
							table={{
								columns: ["Album", "Minutes", "Plays"],
								rows: data.albums.map((a) => [`${a.name} (${a.artist})`, Math.round(a.ms / 60000), a.streams]),
							}}
						>
							{data.albums.length ? (
								<BarList label="Top albums" items={rankItems(data.albums, (a) => `${a.artist} · ${pluralize(a.songs, "track")}`)} />
							) : (
								<p className="text-sm text-muted">Album names come with the extended streaming history.</p>
							)}
						</ChartFrame>
					</div>
				</Section>

				<Section id="records" title="Records" description="Your personal bests in this period">
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
						<RecordCard
							icon={<Award />}
							label="Biggest day"
							value={r.biggestDay ? formatListening(r.biggestDay.ms) : "–"}
							sub={r.biggestDay ? formatDate(r.biggestDay.date, { dateStyle: "full" }) : ""}
						/>
						<RecordCard
							icon={<Timer />}
							label="Longest session"
							value={r.longestSession ? formatListening(r.longestSession.ms) : "–"}
							sub={r.longestSession ? `${r.longestSession.plays} tracks on ${formatDate(r.longestSession.start)}` : ""}
						/>
						<RecordCard
							icon={<Repeat />}
							label="Biggest obsession"
							value={r.obsession ? `${r.obsession.plays}× in a day` : "–"}
							sub={r.obsession ? `${r.obsession.name} · ${r.obsession.artist}` : ""}
						/>
						<RecordCard
							icon={<Headphones />}
							label="Sessions"
							value={formatNumber(r.sessions)}
							sub={`Average ${formatListening(r.avgSessionMs)}`}
						/>
					</div>
				</Section>

				<Section id="habits" title="Listening habits">
					<div className="grid gap-6 lg:grid-cols-2">
						<ChartFrame title="How you listen" description={hasDetail ? "From plays with full details" : undefined}>
							{hasDetail ? (
								<div className="space-y-6">
									<SplitBar
										label="Completed vs skipped"
										parts={[
											{ label: "Completed", value: data.habits.completed, tone: "accent" },
											{ label: "Skipped", value: data.habits.skipped, tone: "muted" },
										]}
									/>
									<SplitBar
										label="Shuffle vs in order"
										parts={[
											{ label: "Shuffle", value: data.habits.shuffle, tone: "accent" },
											{ label: "In order", value: data.habits.detailed - data.habits.shuffle, tone: "muted" },
										]}
									/>
									<SplitBar
										label="Online vs offline"
										parts={[
											{ label: "Online", value: data.habits.detailed - data.habits.offline, tone: "accent" },
											{ label: "Offline", value: data.habits.offline, tone: "muted" },
										]}
									/>
								</div>
							) : (
								<p className="text-sm text-muted">
									Skip, shuffle and offline data come with the extended streaming history export.
								</p>
							)}
						</ChartFrame>
						<ChartFrame
							title="By day of week"
							table={{
								columns: ["Day", "Minutes"],
								rows: data.weekdays.map((ms, d) => [WEEKDAYS_SHORT[d], Math.round(ms / 60000)]),
							}}
						>
							<ColumnChart
								label="Listening by day of week"
								formatValue={formatListening}
								columns={data.weekdays.map((ms, d) => ({
									key: WEEKDAYS_SHORT[d],
									label: WEEKDAYS_SHORT[d],
									value: ms,
									tooltip: WEEKDAYS_SHORT[d],
								}))}
							/>
						</ChartFrame>
						{data.platforms.length ? (
							<ChartFrame
								title="Devices"
								table={{
									columns: ["Device", "Minutes", "Plays"],
									rows: data.platforms.map((p) => [p.name, Math.round(p.ms / 60000), p.plays]),
								}}
							>
								<BarList
									label="Listening by device"
									items={data.platforms.map((p) => ({
										key: p.name,
										label: p.name,
										value: p.ms,
										display: formatListening(p.ms),
									}))}
								/>
							</ChartFrame>
						) : null}
						{data.countries.length ? (
							<ChartFrame
								title="Countries"
								table={{
									columns: ["Country", "Minutes", "Plays"],
									rows: data.countries.map((c) => [countryName(c.name), Math.round(c.ms / 60000), c.plays]),
								}}
							>
								<BarList
									label="Listening by country"
									items={data.countries
										.slice(0, 8)
										.map((c) => ({
											key: c.name,
											label: countryName(c.name),
											value: c.ms,
											display: formatListening(c.ms),
										}))}
								/>
							</ChartFrame>
						) : null}
					</div>
				</Section>

				<Section id="discovery" title="Discovery" description="New artists you heard for the first time each month">
					<ChartFrame
						title="New artists per month"
						table={{
							columns: ["Month", "New artists", "New tracks"],
							rows: data.discovery.map((d) => [
								formatDate(d.t, { month: "short", year: "numeric" }),
								d.newArtists,
								d.newTracks,
							]),
						}}
					>
						{data.discovery.length ? (
							<ColumnChart
								label="New artists per month"
								formatValue={(v) => pluralize(v, "new artist")}
								labelEvery={Math.max(1, Math.ceil(data.discovery.length / 8))}
								columns={data.discovery.map((d) => ({
									key: String(d.t),
									label: formatDate(d.t, { month: "short" }),
									value: d.newArtists,
									tooltip: formatDate(d.t, { month: "long", year: "numeric" }),
								}))}
							/>
						) : (
							<p className="text-sm text-muted">No discoveries in this period.</p>
						)}
					</ChartFrame>
				</Section>

				<Section id="long-tail" title="Least played & forgotten" description="The other end of the charts">
					<div className="grid gap-6 lg:grid-cols-2">
						<ChartFrame
							title="Played just once"
							description={`${formatNumber(data.oneHitArtists)} artists you only played once in this period`}
						>
							<SimpleList
								rows={data.least.map((t) => ({
									key: `${t.index}`,
									title: t.name,
									sub: t.artist,
									meta: formatDate(t.lastTs),
									art: { ref: { kind: "track" as const, track: t.index }, uri: t.uri, image: ds.tracks[t.index]?.i ?? null, name: t.name },
									onSelect: () => open({ kind: "track", track: t.index }),
								}))}
								empty="Everything here got more than one play."
							/>
						</ChartFrame>
						<ChartFrame title="Forgotten favourites" description="Played a lot, but not in the last 4 months">
							<SimpleList
								rows={data.forgotten.map((t) => ({
									key: `${t.index}`,
									title: t.name,
									sub: t.artist,
									meta: `${t.plays} plays · last ${formatDate(t.lastTs)}`,
									art: { ref: { kind: "track" as const, track: t.index }, uri: t.uri, image: ds.tracks[t.index]?.i ?? null, name: t.name },
									onSelect: () => openEntity({ ref: { kind: "track", track: t.index } }),
								}))}
								empty="No forgotten favourites. You're loyal!"
							/>
						</ChartFrame>
						{data.skips.length ? (
							<ChartFrame
								title="Most skipped"
								description="Tracks you skip most often (4+ plays)"
								className="lg:col-span-2"
							>
								<BarList
									label="Most skipped tracks"
									items={data.skips
										.slice(0, 8)
										.map((t) => {
											const ref = findEntity(ds, "track", t.name, t.artist);
											return {
												key: `${t.name}${t.artist}`,
												label: t.name,
												sublabel: t.artist,
												value: t.rate,
												display: `${formatPercent(t.rate)} of ${t.plays}`,
												leading: ref?.kind === "track" ? <EntityArt row={{ ref, uri: ds.tracks[ref.track].u, image: ds.tracks[ref.track].i ?? null, name: t.name }} /> : undefined,
												onSelect: ref ? () => open(ref) : undefined,
											};
										})}
									max={1}
								/>
							</ChartFrame>
						) : null}
					</div>
				</Section>

				<Section id="years" title="Year by year">
					<ChartFrame
						title="Listening per year"
						table={{
							columns: ["Year", "Hours", "Plays"],
							rows: data.years.map((y) => [y.year, Math.round(y.ms / 3_600_000), y.plays]),
						}}
					>
						<BarList
							label="Listening per year"
							items={[...data.years]
								.reverse()
								.map((y) => ({
									key: String(y.year),
									label: String(y.year),
									sublabel: `${formatCompact(y.plays)} plays`,
									value: y.ms,
									display: formatListening(y.ms),
								}))}
						/>
					</ChartFrame>
					{ds.podcastMs > 0 ? (
						<p className="mt-3 text-sm text-subtle">
							Plus {formatListening(ds.podcastMs)} of podcasts and audiobooks (not counted above).
						</p>
					) : null}
				</Section>

				{data.podcasts ? (
					<Section id="podcasts" title="Podcasts & audiobooks" description={`${preset.label}. Kept apart from your music stats.`}>
						<div className="grid grid-cols-1 gap-4 xs:grid-cols-3">
							<StatTile label="Time listened" icon={<Podcast />} value={formatListening(data.podcasts.ms)} sub={`${formatNumber(Math.round(data.podcasts.ms / 60_000))} minutes`} />
							<StatTile label="Episodes and chapters" icon={<Headphones />} value={formatCompact(data.podcasts.plays)} />
							<StatTile
								label="Shows and books"
								icon={<BookOpen />}
								value={formatNumber(data.podcasts.shows.length)}
								sub={data.podcasts.audiobookMs ? `${formatListening(data.podcasts.audiobookMs)} of audiobooks` : undefined}
							/>
						</div>
						<ChartFrame
							title="Top shows"
							className="mt-6"
							table={{ columns: ["Show", "Type", "Minutes", "Plays", "Last played"], rows: data.podcasts.shows.map((sh) => [sh.name, sh.kind === "audiobook" ? "Audiobook" : "Podcast", Math.round(sh.ms / 60000), sh.plays, formatDate(sh.lastTs)]) }}
						>
							<BarList
								label="Top shows"
								items={data.podcasts.shows.slice(0, 10).map((sh) => ({
									key: `${sh.kind}${sh.name}`,
									label: sh.name,
									sublabel: `${sh.kind === "audiobook" ? "Audiobook" : "Podcast"} · ${pluralize(sh.plays, sh.kind === "audiobook" ? "chapter" : "episode")} · last ${formatDate(sh.lastTs)}`,
									value: sh.ms,
									display: formatListening(sh.ms),
									leading: (
										<span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-md bg-surface-3 text-accent-text">
											{sh.kind === "audiobook" ? <BookOpen className="size-4" /> : <Podcast className="size-4" />}
										</span>
									),
								}))}
							/>
						</ChartFrame>
					</Section>
				) : null}
			</div>
		</>
	);
}

function RangeRow({
	presets,
	value,
	onChange,
}: {
	presets: H.RangePreset[];
	value: string;
	onChange: (id: string) => void;
}) {
	return (
		<div className="mb-6">
			<Segmented
				label="Date range"
				value={value}
				onChange={onChange}
				options={presets.map((p) => ({ value: p.id, label: p.label }))}
			/>
		</div>
	);
}

function RecordCard({ icon, label, value, sub }: { icon: ReactNode; label: string; value: string; sub: string }) {
	return (
		<div className="card card-interactive p-5">
			<span
				aria-hidden
				className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent-text [&_svg]:size-5"
			>
				{icon}
			</span>
			<p className="mt-4 text-sm text-muted">{label}</p>
			<p className="mt-1 truncate text-2xl font-extrabold tracking-tight">{value}</p>
			<p className="mt-1 line-clamp-2 text-sm text-muted">{sub}</p>
		</div>
	);
}

function SimpleList({
	rows,
	empty,
}: {
	rows: { key: string; title: string; sub: string; meta: string; art: Pick<EntityRow, "ref" | "uri" | "image" | "name">; onSelect: () => void }[];
	empty: string;
}) {
	if (!rows.length) return <p className="text-sm text-muted">{empty}</p>;
	return (
		<ul className="divide-y divide-line">
			{rows.map((r) => (
				<li key={r.key}>
					<button type="button" onClick={r.onSelect} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2">
						<EntityArt row={r.art} />
						<span className="min-w-0 flex-1">
							<span className="block truncate text-sm font-semibold">{r.title}</span>
							<span className="block truncate text-xs text-muted">{r.sub}</span>
						</span>
						<span className="shrink-0 text-xs text-subtle">{r.meta}</span>
					</button>
				</li>
			))}
		</ul>
	);
}

const regionNames =
	typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(undefined, { type: "region" }) : null;
function countryName(code: string): string {
	try {
		return regionNames?.of(code) ?? code;
	} catch {
		return code;
	}
}

/* ------------------------------------------------------------------ */

function TasteInsights() {
	const short = useTopTracks("short_term");
	const medium = useTopTracks("medium_term");
	const long = useTopTracks("long_term");
	const aShort = useTopArtists("short_term");
	const aMedium = useTopArtists("medium_term");
	const aLong = useTopArtists("long_term");

	const shift = useMemo(
		() => (short.data && medium.data && long.data ? tasteShift(short.data, medium.data, long.data) : null),
		[short.data, medium.data, long.data],
	);
	const artistShift = useMemo(
		() => (aShort.data && aMedium.data && aLong.data ? tasteShift(aShort.data, aMedium.data, aLong.data) : null),
		[aShort.data, aMedium.data, aLong.data],
	);
	const extremes = useMemo(
		() =>
			long.data
				? popularityExtremes(
						[...(short.data ?? []), ...(medium.data ?? []), ...long.data].filter(
							(t, i, arr) => arr.findIndex((x) => x.id === t.id) === i,
						),
					)
				: null,
		[short.data, medium.data, long.data],
	);

	const queries = [short, medium, long, aShort, aMedium, aLong];
	const failed = queries.find((q) => q.isError);
	if (failed)
		return <ErrorState error={failed.error} onRetry={() => queries.forEach((q) => q.isError && void q.refetch())} />;
	if (!shift || !artistShift) return <SkeletonRows rows={8} />;
	if (![short, medium, long, aShort, aMedium, aLong].some((q) => q.data?.length)) {
		return (
			<EmptyState icon={<Music2 />} title="Not enough listening yet">
				Your taste profile is built from Spotify's top tracks and artists, which need a few days of listening. Check
				back soon, or import your history.
			</EmptyState>
		);
	}

	return (
		<>
			<Section
				id="shift"
				title="How your taste is shifting"
				description="Comparing your last 4 weeks, 6 months and year"
			>
				<div className="grid gap-6 lg:grid-cols-3">
					<ShiftCard
						icon={<TrendingUp />}
						title="On the rise"
						description="New in your last 4 weeks"
						tracks={shift.rising}
						empty="No brand-new favourites this month."
					/>
					<ShiftCard
						icon={<Sparkles />}
						title="All-time loyal"
						description="Top tracks in every time range"
						tracks={shift.loyal}
						empty="No track made all three charts."
					/>
					<ShiftCard
						icon={<TrendingDown />}
						title="Fading out"
						description="Big last year, quiet lately"
						tracks={shift.fading}
						empty="Nothing fading. Consistent!"
					/>
				</div>
			</Section>

			<Section id="artist-shift" title="Artists">
				<div className="grid gap-6 lg:grid-cols-3">
					{[
						{ title: "Rising artists", list: artistShift.rising, icon: <TrendingUp /> },
						{ title: "Loyal artists", list: artistShift.loyal, icon: <Compass /> },
						{ title: "Fading artists", list: artistShift.fading, icon: <TrendingDown /> },
					].map((g) => (
						<div key={g.title} className="card p-5 sm:p-6">
							<h3 className="flex items-center gap-2 font-bold">
								<span aria-hidden className="text-accent-text [&_svg]:size-4">
									{g.icon}
								</span>
								{g.title}
							</h3>
							{g.list.length ? (
								<ul className="mt-4 space-y-1">
									{g.list.slice(0, 6).map((a) => (
										<li key={a.id}>
											<Link
												to={`/artist/${a.id}`}
												className="flex items-center gap-3 rounded-lg p-1.5 hover:bg-surface-2"
											>
												<Artwork images={a.images} size={40} round className="size-10" />
												<span className="min-w-0">
													<span className="block truncate text-sm font-semibold">{a.name}</span>
													<span className="block truncate text-xs text-muted">{a.genres[0] ?? "Artist"}</span>
												</span>
											</Link>
										</li>
									))}
								</ul>
							) : (
								<p className="mt-4 text-sm text-muted">None right now.</p>
							)}
						</div>
					))}
				</div>
			</Section>

			<Section
				id="popularity"
				title="Most & least popular"
				description="Global popularity of the tracks in your charts"
			>
				{extremes ? (
					<div className="grid gap-6 lg:grid-cols-2">
						<ShiftCard
							icon={<TrendingUp />}
							title="Most mainstream"
							description="Highest Spotify popularity"
							tracks={extremes.most}
							empty=""
							meta={(t) => `${t.popularity}/100`}
						/>
						<ShiftCard
							icon={<Compass />}
							title="Deepest cuts"
							description="Lowest Spotify popularity"
							tracks={extremes.least}
							empty=""
							meta={(t) => `${t.popularity}/100`}
						/>
					</div>
				) : (
					<Notice>
						Spotify stopped sending global popularity scores to development-mode apps in February 2026. Import your
						history to see your personally most and least played tracks on the Listening history tab.
					</Notice>
				)}
			</Section>
		</>
	);
}

function ShiftCard({
	icon,
	title,
	description,
	tracks,
	empty,
	meta,
}: {
	icon: ReactNode;
	title: string;
	description: string;
	tracks: Track[];
	empty: string;
	meta?: (t: Track) => string;
}) {
	return (
		<div className="card p-5 sm:p-6">
			<h3 className="flex items-center gap-2 font-bold">
				<span aria-hidden className="text-accent-text [&_svg]:size-4">
					{icon}
				</span>
				{title}
			</h3>
			<p className="mt-1 text-sm text-muted">{description}</p>
			{tracks.length ? (
				<ul className="mt-4 space-y-1">
					{tracks.slice(0, 6).map((t) => (
						<li key={t.id} className="flex items-center gap-3 rounded-lg p-1.5 hover:bg-surface-2">
							<Artwork images={t.album.images} size={40} className="size-10" />
							<div className="min-w-0 flex-1">
								<p className="truncate text-sm font-semibold">{t.name}</p>
								<p className="truncate text-xs text-muted">{t.artists.map((a) => a.name).join(", ")}</p>
							</div>
							{meta ? <span className="shrink-0 text-xs text-muted tabular-nums">{meta(t)}</span> : null}
						</li>
					))}
				</ul>
			) : (
				<p className="mt-4 text-sm text-muted">{empty}</p>
			)}
		</div>
	);
}
