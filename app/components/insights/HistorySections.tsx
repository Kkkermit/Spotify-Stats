import { Award, BookOpen, CalendarDays, Clock3, Disc3, Flame, Headphones, Mic2, Music2, Podcast, Repeat, SkipForward, Timer } from "lucide-react";
import { InstantPlaylist } from "../library/InstantPlaylist";
import type { ReactNode } from "react";
import { findEntity, type EntityRef, type EntityRow } from "../../analytics/entities";
import * as H from "../../analytics/history";
import type { Dataset } from "../../history/dataset";
import { formatCompact, formatDate, formatListening, formatNumber, formatPercent, hourLabel, pluralize, WEEKDAYS_SHORT } from "../../lib/format";
import { BUCKET_LABEL, BUCKET_TICK, monthTick } from "../charts/bucketLabels";
import { ChartFrame } from "../charts/ChartFrame";
import { AreaChart, BarList, ColumnChart, SplitBar, StatTile } from "../charts/Charts";
import { CalendarHeatmap, WeekHeatmap } from "../charts/Heatmaps";
import { EntityArt } from "../history/EntitySheet";
import { openEntity } from "../history/sheetStore";
import { Segmented } from "../ui/Controls";
import { Notice } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import type { HistoryInsightsData } from "./historyInsightsData";

type OpenEntity = (ref: EntityRef) => void;

export function SummarySection({ s }: { s: H.Summary }) {
	return (
		<>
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
		</>
	);
}

export function ChartsSection({ data, now }: { data: HistoryInsightsData; now: number }) {
	const calendar = data.calendar;
	return (
		<section aria-labelledby="charts-heading" className="mt-8 grid gap-6">
			{/* The charts' own headings are h3; this keeps the outline from jumping from the page's h1. */}
			<h2 id="charts-heading" className="sr-only">
				Listening patterns
			</h2>
			<ChartFrame
				title="Listening over time"
				description={`Listening time per ${data.bucket}`}
				table={{
					columns: [data.bucket[0].toUpperCase() + data.bucket.slice(1), "Minutes", "Plays"],
					rows: data.series.map((p) => [BUCKET_LABEL[data.bucket](p.t), Math.round(p.ms / 60000), p.plays]),
				}}
			>
				<AreaChart
					label="Listening time over time"
					points={data.series.map((p) => ({ t: p.t, v: p.ms / 3_600_000 }))}
					formatX={BUCKET_LABEL[data.bucket]}
					formatTick={BUCKET_TICK[data.bucket]}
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

			{calendar ? (
				<ChartFrame
					title="Listening calendar"
					description="Every day of the period, a column per week. Stronger greens mean more listening; hollow squares are days without any. Select a day to see what you played."
					table={{
						columns: ["Date", "Minutes", "Plays"],
						rows: Array.from(calendar.ms, (ms, i) => ({ ms, i }))
							.filter((d) => d.ms > 0)
							.reverse()
							.map(({ ms, i }) => [
								formatDate(H.dayStart(calendar.firstDay + i), { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
								Math.round(ms / 60000),
								calendar.plays[i],
							]),
					}}
				>
					<CalendarHeatmap days={calendar} label="Listening calendar" now={now} />
				</ChartFrame>
			) : null}
		</section>
	);
}

export function TopListsSection({
	data,
	periodLabel,
	rankBy,
	onRankBy,
	shownBy,
	open,
}: {
	data: HistoryInsightsData;
	periodLabel: string;
	/** What the switch shows; `shownBy` is what the lists are ranked by (it follows a moment later). */
	rankBy: H.RankBy;
	onRankBy: (by: H.RankBy) => void;
	shownBy: H.RankBy;
	open: OpenEntity;
}) {
	const rankItems = (rows: EntityRow[], sub: (r: EntityRow) => string) =>
		rows.map((r) => ({
			key: r.key,
			label: r.name,
			sublabel: sub(r),
			value: shownBy === "ms" ? r.ms : r.streams,
			display: shownBy === "ms" ? formatListening(r.ms) : pluralize(r.streams, "play"),
			leading: <EntityArt row={r} />,
			onSelect: () => open(r.ref),
		}));
	return (
		<Section
			id="top"
			title="Your top lists"
			description={periodLabel}
			action={
				<Segmented
					size="sm"
					label="Rank by"
					value={rankBy}
					onChange={onRankBy}
					options={[
						{ value: "ms", label: "Time" },
						{ value: "plays", label: "Plays" },
					]}
				/>
			}
		>
			<div className="grid grid-cols-1 gap-6 lg:grid-cols-2 2xl:grid-cols-3">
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
					<div className="mt-4">
						<InstantPlaylist title="Top tracks" playlistName={`Top songs · ${periodLabel}`} uris={data.playlists.top} />
					</div>
				</ChartFrame>
				<ChartFrame
					title="Top albums"
					// Two columns leave it alone on its row: there it takes the whole row, not half.
					className="lg:col-span-2 2xl:col-span-1"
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

export function RecordsSection({ records: r }: { records: H.Records }) {
	return (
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

export function HabitsSection({ data }: { data: HistoryInsightsData }) {
	const { habits } = data;
	const hasDetail = habits.detailed > 0;
	return (
		<Section id="habits" title="Listening habits">
			<div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
				<ChartFrame title="How you listen" description={hasDetail ? "From plays with full details" : undefined}>
					{hasDetail ? (
						<div className="space-y-6">
							<SplitBar
								label="Completed vs skipped"
								parts={[
									{ label: "Completed", value: habits.completed, tone: "accent" },
									{ label: "Skipped", value: habits.skipped, tone: "muted" },
								]}
							/>
							<SplitBar
								label="Shuffle vs in order"
								parts={[
									{ label: "Shuffle", value: habits.shuffle, tone: "accent" },
									{ label: "In order", value: habits.detailed - habits.shuffle, tone: "muted" },
								]}
							/>
							<SplitBar
								label="Online vs offline"
								parts={[
									{ label: "Online", value: habits.detailed - habits.offline, tone: "accent" },
									{ label: "Offline", value: habits.offline, tone: "muted" },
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
	);
}

export function DiscoverySection({ points }: { points: H.DiscoveryPoint[] }) {
	return (
		<Section id="discovery" title="Discovery" description="New artists you heard for the first time each month">
			<ChartFrame
				title="New artists per month"
				table={{
					columns: ["Month", "New artists", "New tracks"],
					rows: points.map((d) => [
						formatDate(d.t, { month: "short", year: "numeric" }),
						d.newArtists,
						d.newTracks,
					]),
				}}
			>
				{points.length ? (
					<ColumnChart
						label="New artists per month"
						formatValue={(v) => pluralize(v, "new artist")}
						labelEvery={Math.max(1, Math.ceil(points.length / 8))}
						columns={points.map((d) => ({
							key: String(d.t),
							// With the year, like other month axes: the chart spans years, and "Nov" twice is ambiguous.
							label: monthTick(d.t),
							value: d.newArtists,
							tooltip: formatDate(d.t, { month: "long", year: "numeric" }),
						}))}
					/>
				) : (
					<p className="text-sm text-muted">No discoveries in this period.</p>
				)}
			</ChartFrame>
		</Section>
	);
}

interface TrackLine {
	key: string;
	title: string;
	sub: string;
	meta: ReactNode;
	art: Pick<EntityRow, "ref" | "uri" | "image" | "name">;
	onSelect: () => void;
}

function TrackLines({ rows, empty }: { rows: TrackLine[]; empty: string }) {
	if (!rows.length) return <p className="text-sm text-muted">{empty}</p>;
	return (
		<ul className="divide-y divide-line">
			{rows.map((r) => (
				<li key={r.key}>
					<button type="button" onClick={r.onSelect} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2">
						<EntityArt row={r.art} />
						<span className="min-w-0 flex-1">
							{/* Two lines rather than an ellipsis: a phone leaves a name little room beside the figures. */}
							<span className="line-clamp-2 text-sm font-semibold break-words">{r.title}</span>
							<span className="block truncate text-xs text-muted">{r.sub}</span>
						</span>
						<span className="shrink-0 text-right text-xs text-subtle tabular-nums">{r.meta}</span>
					</button>
				</li>
			))}
		</ul>
	);
}

function trackArt(ds: Dataset, t: H.RankedTrack): TrackLine["art"] {
	return { ref: { kind: "track", track: t.index }, uri: t.uri, image: ds.tracks[t.index]?.i ?? null, name: t.name };
}

export function LongTailSection({ data, ds, open, periodLabel }: { data: HistoryInsightsData; ds: Dataset; open: OpenEntity; periodLabel: string }) {
	return (
		<Section id="long-tail" title="Least played & forgotten" description="The other end of the charts">
			<div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
				<ChartFrame
					title="Played just once"
					description={`Songs you played once in this period, latest first${data.oneHitArtists ? ` · ${pluralize(data.oneHitArtists, "artist")} heard just once` : ""}`}
				>
					<TrackLines
						rows={data.least.map((t) => ({
							key: `${t.index}`,
							title: t.name,
							sub: t.artist,
							meta: formatDate(t.lastTs),
							art: trackArt(ds, t),
							onSelect: () => open({ kind: "track", track: t.index }),
						}))}
						empty="Everything here got more than one play."
					/>
				</ChartFrame>
				<ChartFrame title="Forgotten favourites" description="Played a lot, but not in the last 4 months">
					<TrackLines
						rows={data.forgotten.map((t) => ({
							key: `${t.index}`,
							title: t.name,
							sub: t.artist,
							// Two short lines beside the song's two, so a phone keeps room for its name.
							meta: (
								<>
									<span className="block">{pluralize(t.plays, "play")}</span>
									<span className="block">last {formatDate(t.lastTs)}</span>
								</>
							),
							art: trackArt(ds, t),
							// Picked from your whole history, not this period, so they open on all-time figures.
							onSelect: () => openEntity({ ref: { kind: "track", track: t.index } }),
						}))}
						empty="No forgotten favourites. You're loyal!"
					/>
					{data.forgotten.length ? (
						<div className="mt-4">
							<InstantPlaylist title="Forgotten favourites" playlistName="Forgotten favourites" uris={data.playlists.forgotten} />
						</div>
					) : null}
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
										display: `${formatPercent(t.rate)} of ${pluralize(t.plays, "play")}`,
										leading: ref?.kind === "track" ? <EntityArt row={{ ref, uri: ds.tracks[ref.track].u, image: ds.tracks[ref.track].i ?? null, name: t.name }} /> : undefined,
										onSelect: ref ? () => open(ref) : undefined,
									};
								})}
							max={1}
						/>
						<div className="mt-4">
							<InstantPlaylist title="Most skipped" playlistName={`Most skipped · ${periodLabel}`} uris={data.playlists.skipped} />
						</div>
					</ChartFrame>
				) : null}
			</div>
		</Section>
	);
}

export function YearsSection({ years, podcastMs }: { years: H.YearRow[]; podcastMs: number }) {
	return (
		<Section id="years" title="Year by year">
			<ChartFrame
				title="Listening per year"
				table={{
					columns: ["Year", "Hours", "Plays"],
					rows: years.map((y) => [y.year, Math.round(y.ms / 3_600_000), y.plays]),
				}}
			>
				<BarList
					label="Listening per year"
					ranked={false}
					items={[...years]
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
			{podcastMs > 0 ? (
				<p className="mt-3 text-sm text-subtle">
					Plus {formatListening(podcastMs)} of podcasts and audiobooks (not counted above).
				</p>
			) : null}
		</Section>
	);
}

export function PodcastsSection({ podcasts, periodLabel }: { podcasts: H.PodcastSummary; periodLabel: string }) {
	return (
		<Section id="podcasts" title="Podcasts & audiobooks" description={`${periodLabel}. Kept apart from your music stats.`}>
			<div className="grid grid-cols-1 gap-4 xs:grid-cols-3">
				<StatTile label="Time listened" icon={<Podcast />} value={formatListening(podcasts.ms)} sub={`${formatNumber(Math.round(podcasts.ms / 60_000))} minutes`} />
				<StatTile label="Episodes and chapters" icon={<Headphones />} value={formatCompact(podcasts.plays)} />
				<StatTile
					label="Shows and books"
					icon={<BookOpen />}
					value={formatNumber(podcasts.shows.length)}
					sub={podcasts.audiobookMs ? `${formatListening(podcasts.audiobookMs)} of audiobooks` : undefined}
				/>
			</div>
			<ChartFrame
				title="Top shows"
				className="mt-6"
				table={{ columns: ["Show", "Type", "Minutes", "Plays", "Last played"], rows: podcasts.shows.map((sh) => [sh.name, sh.kind === "audiobook" ? "Audiobook" : "Podcast", Math.round(sh.ms / 60000), sh.plays, formatDate(sh.lastTs)]) }}
			>
				<BarList
					label="Top shows"
					items={podcasts.shows.slice(0, 10).map((sh) => ({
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
	);
}
