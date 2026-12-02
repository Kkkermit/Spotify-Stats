import {
	ArrowLeft,
	CalendarClock,
	CalendarPlus,
	Disc3,
	ExternalLink,
	Headphones,
	Hash,
	Play,
	Repeat,
	SkipForward,
	Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { entityDetail, type EntityDetail, type EntityRef, type EntityRow } from "../../analytics/entities";
import type { Dataset } from "../../history/dataset";
import { useHistory } from "../../history/store";
import { cn } from "../../lib/cn";
import { formatAgo, formatDate, formatDuration, formatListening, formatNumber, formatPercent, pluralize } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { openExternal } from "../../lib/platform";
import { trackIdOf, useArt, useKnownIds } from "../../media/art";
import { usePlayer } from "../../player/store";
import { useAuth } from "../../spotify/auth";
import { BUCKET_LABEL, BUCKET_TICK } from "../charts/bucketLabels";
import { BarList, ColumnChart } from "../charts/Charts";
import { Artwork } from "../media/Artwork";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { useEntitySheet, type SheetEntry } from "./sheetStore";

const KIND_LABEL = { track: "Song", artist: "Artist", album: "Album" } as const;

/** Small picture for a row inside the sheet (or any history list). */
export function EntityArt({ row, size = 40, className = "size-10 rounded-md" }: { row: Pick<EntityRow, "ref" | "uri" | "image" | "name">; size?: number; className?: string }) {
	const images = useArt(row.ref.kind === "artist" ? { kind: "artist", name: row.name, uri: row.uri } : { kind: row.ref.kind, uri: row.uri, image: row.image });
	// Artists are round: drop any corner class meant for covers.
	const classes = row.ref.kind === "artist" ? className.replace(/\brounded-\S+/g, "") : className;
	return <Artwork images={images} size={size} round={row.ref.kind === "artist"} className={cn("shrink-0", classes)} />;
}

function Stat({
	icon,
	label,
	value,
	sub,
}: {
	icon: ReactNode;
	label: string;
	value: ReactNode;
	sub?: ReactNode;
}) {
	return (
		<div className="min-w-0 rounded-xl border border-line bg-surface-2/60 p-3.5">
			<p className="flex items-center gap-1.5 text-xs font-medium text-muted">
				<span aria-hidden className="text-accent-text [&_svg]:size-3.5">
					{icon}
				</span>
				{label}
			</p>
			{/* Both wrap rather than truncate: a date cut to "Dec 24, 20…" loses its year on phones,
			    and "Played on 2…" its number. */}
			<p className="mt-1 text-base font-extrabold tracking-tight break-words text-fg tabular-nums xs:text-lg">{value}</p>
			{sub ? <p className="text-xs break-words text-muted">{sub}</p> : null}
		</div>
	);
}

function Header({
	entry,
	row,
	titleId,
	canGoBack,
	takeFocus,
}: {
	entry: SheetEntry;
	row: EntityRow;
	titleId: string;
	canGoBack: boolean;
	/** Arrived here from inside the sheet: the control that led here is gone, so focus starts at the title. */
	takeFocus: boolean;
}) {
	const back = useEntitySheet((s) => s.back);
	const close = useEntitySheet((s) => s.close);
	const titleRef = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		const title = titleRef.current;
		if (!takeFocus || !title) return;
		title.closest("dialog")?.scrollTo({ top: 0 });
		title.focus({ preventScroll: true });
	}, [takeFocus]);
	const ref = entry.ref;
	const images = useArt(
		ref.kind === "artist"
			? { kind: "artist", name: row.name, uri: row.uri }
			: { kind: ref.kind, uri: row.uri, image: row.image },
	);
	const ids = useKnownIds(row.uri, ref.kind === "track" ? undefined : row.artist || row.name);
	const playUris = usePlayer((s) => s.playUris);
	const signedIn = useAuth((s) => s.status === "signed-in" || s.status === "demo");
	const trackId = ref.kind === "track" ? trackIdOf(row.uri) : null;
	const page =
		ref.kind === "artist" && ids.artist
			? `/artist/${ids.artist}`
			: ref.kind === "album" && ids.album
				? `/album/${ids.album}`
				: null;
	const artistPage = ref.kind !== "artist" && ids.artist ? `/artist/${ids.artist}` : null;
	return (
		<div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-end">
			<Artwork
				images={images}
				size={128}
				round={ref.kind === "artist"}
				priority
				className="size-28 shadow-pop sm:size-32"
			/>
			<div className="min-w-0 flex-1">
				{canGoBack ? (
					<button
						type="button"
						onClick={back}
						className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-fg"
					>
						<ArrowLeft aria-hidden className="size-3.5" /> Back
					</button>
				) : null}
				<p className="text-xs font-bold tracking-wider text-accent-text uppercase">{KIND_LABEL[ref.kind]}</p>
				<h2 ref={titleRef} id={titleId} tabIndex={-1} className="mt-0.5 line-clamp-2 text-2xl font-extrabold tracking-tight break-words text-fg outline-none">
					{row.name}
				</h2>
				<p className="mt-0.5 truncate text-sm text-muted">
					{ref.kind === "artist" ? (
						pluralize(row.songs, "song") + " played"
					) : artistPage ? (
						<Link to={artistPage} onClick={close} className="font-semibold text-fg hover:underline">
							{row.artist}
						</Link>
					) : (
						row.artist
					)}
				</p>
				<div className="mt-3 flex flex-wrap gap-2">
					{ref.kind === "track" && trackId && signedIn ? (
						<Button
							size="sm"
							icon={<Play aria-hidden className="size-4 fill-current" />}
							onClick={() => void playUris([`spotify:track:${trackId}`], row.name)}
						>
							Play
						</Button>
					) : null}
					{page ? (
						<Link
							to={page}
							onClick={close}
							className="inline-flex h-9 items-center gap-2 rounded-full border border-line-strong px-4 text-sm font-semibold text-fg transition-colors hover:bg-surface-2"
						>
							{ref.kind === "artist" ? "Artist page" : "Album page"}
						</Link>
					) : null}
					{trackId ? (
						<Button
							variant="ghost"
							size="sm"
							icon={<ExternalLink aria-hidden className="size-4" />}
							onClick={() => void openExternal(`https://open.spotify.com/track/${trackId}`)}
						>
							Open in Spotify
						</Button>
					) : null}
				</div>
			</div>
		</div>
	);
}

function Body({ entry, detail, ds }: { entry: SheetEntry; detail: EntityDetail | null; ds: Dataset | null }) {
	const push = useEntitySheet((s) => s.push);
	const now = useNow(60_000);
	if (!ds || !detail) {
		return <p className="text-sm text-muted">This isn't in your listening history any more.</p>;
	}
	const { all, inRange } = detail;
	const open = (ref: EntityRef) => push({ ref, range: entry.range, rangeLabel: entry.rangeLabel });
	const columns = detail.series.map((p, i) => ({
		key: String(p.t),
		label: BUCKET_TICK[detail.bucket](p.t),
		value: p.streams,
		tooltip: `${BUCKET_LABEL[detail.bucket](p.t)} · ${formatListening(p.ms)}`,
		highlight: i === detail.series.length - 1,
	}));
	const kindPlural = entry.ref.kind === "track" ? "songs" : entry.ref.kind === "artist" ? "artists" : "albums";
	return (
		<div className="space-y-6">
			{inRange ? (
				<p className="rounded-xl bg-accent-soft px-3.5 py-2.5 text-sm text-fg">
					<span className="font-semibold">{entry.rangeLabel ?? "In this period"}:</span>{" "}
					{pluralize(inRange.streams, "stream")} · {formatListening(inRange.ms)}
				</p>
			) : entry.range ? (
				<p className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm text-muted">
					Not played in {entry.rangeLabel?.toLowerCase() ?? "this period"}. All-time numbers below.
				</p>
			) : null}

			<section aria-label="All-time stats" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
				<Stat
					icon={<Repeat />}
					label="Streams"
					value={formatNumber(all.streams)}
					sub={all.plays > all.streams ? `${pluralize(all.plays, "play")} in all` : "All time"}
				/>
				<Stat
					icon={<Headphones />}
					label="Time listened"
					value={formatListening(all.ms)}
					sub={`${formatNumber(all.ms / 60_000)} minutes`}
				/>
				<Stat
					icon={<Hash />}
					label="Rank by streams"
					value={`#${formatNumber(detail.rank.streams)}`}
					sub={`of ${formatNumber(detail.rank.of)} ${kindPlural}`}
				/>
				<Stat
					icon={<CalendarPlus />}
					label="First listened"
					value={formatDate(all.firstTs, { day: "numeric", month: "short", year: "numeric" })}
					sub={formatAgo(all.firstTs, now)}
				/>
				<Stat
					icon={<CalendarClock />}
					label="Last listened"
					value={formatDate(all.lastTs, { day: "numeric", month: "short", year: "numeric" })}
					sub={formatAgo(all.lastTs, now)}
				/>
				{detail.skipRate !== null ? (
					<Stat
						icon={<SkipForward />}
						label="Skipped"
						value={formatPercent(detail.skipRate)}
						sub={`Played on ${pluralize(detail.days, "day")}`}
					/>
				) : (
					<Stat
						icon={<Sparkles />}
						label="Days played"
						value={formatNumber(detail.days)}
						sub={
							detail.bestDay
								? `Best: ${formatDate(detail.bestDay.t, { day: "numeric", month: "short", year: "numeric" })}`
								: undefined
						}
					/>
				)}
			</section>

			{detail.bestDay && detail.bestDay.streams > 1 ? (
				<p className="text-sm text-muted">
					Biggest day:{" "}
					<span className="font-semibold text-fg">
						{formatDate(detail.bestDay.t, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
					</span>
					, {pluralize(detail.bestDay.streams, "stream")}.
					{detail.firstPlay && entry.ref.kind !== "track" ? (
						<>
							{" "}
							First song you heard:{" "}
							<span className="font-semibold text-fg">{ds.tracks[detail.firstPlay.track]?.n}</span>.
						</>
					) : null}
				</p>
			) : null}

			{columns.length > 1 ? (
				<section aria-labelledby="entity-time">
					<h3 id="entity-time" className="mb-3 text-sm font-bold text-fg">
						Streams per {detail.bucket}
					</h3>
					<ColumnChart
						columns={columns}
						label={`Streams per ${detail.bucket}`}
						formatValue={(v) => pluralize(v, "stream")}
						labelEvery={Math.max(1, Math.ceil(columns.length / 6))}
						height={150}
					/>
				</section>
			) : null}

			{detail.songs.length ? (
				<section aria-labelledby="entity-songs">
					<h3 id="entity-songs" className="mb-2 text-sm font-bold text-fg">
						Top songs
					</h3>
					<BarList
						label="Top songs"
						items={detail.songs.map((s) => ({
							key: s.key,
							label: s.name,
							sublabel: `${formatListening(s.ms)} · last played ${formatAgo(s.lastTs, now)}`,
							value: s.streams,
							display: pluralize(s.streams, "stream"),
							leading: <EntityArt row={s} />,
							onSelect: () => open(s.ref),
						}))}
					/>
				</section>
			) : null}

			{detail.albums.length > 1 ? (
				<section aria-labelledby="entity-albums">
					<h3 id="entity-albums" className="mb-2 text-sm font-bold text-fg">
						Top albums
					</h3>
					<BarList
						label="Top albums"
						items={detail.albums.map((a) => ({
							key: a.key,
							label: a.name,
							sublabel: `${pluralize(a.songs, "song")} · ${formatListening(a.ms)}`,
							value: a.streams,
							display: pluralize(a.streams, "stream"),
							leading: <EntityArt row={a} />,
							onSelect: () => open(a.ref),
						}))}
					/>
				</section>
			) : null}

			{entry.ref.kind === "track" && detail.recent.length ? (
				<section aria-labelledby="entity-recent">
					<h3 id="entity-recent" className="mb-2 text-sm font-bold text-fg">
						Recent plays
					</h3>
					<ol className="divide-y divide-line rounded-xl border border-line">
						{detail.recent.map((p) => (
							<li key={p.ts} className="flex items-center justify-between gap-3 px-3.5 py-2 text-sm">
								<time dateTime={new Date(p.ts).toISOString()} className="text-fg">
									{formatDate(p.ts, {
										weekday: "short",
										day: "numeric",
										month: "short",
										year: "numeric",
										hour: "numeric",
										minute: "2-digit",
									})}
								</time>
								<span className="flex shrink-0 items-center gap-2 text-xs whitespace-nowrap text-muted tabular-nums">
									{p.skipped ? (
										<span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5">
											<SkipForward aria-hidden className="size-3" /> Skipped
										</span>
									) : null}
									{/* Minutes and seconds, as in the play log: a skip after 12 s isn't "0 min". */}
									{formatDuration(p.ms)}
								</span>
							</li>
						))}
					</ol>
				</section>
			) : null}

			<p className="flex items-center gap-1.5 text-xs text-subtle">
				<Disc3 aria-hidden className="size-3.5" />A stream is a play of 30 seconds or more, as Spotify counts them.
			</p>
		</div>
	);
}

/** Song, artist or album details from your listening history. Mounted once in the app shell. */
export function EntitySheet() {
	const stack = useEntitySheet((s) => s.stack);
	const navigated = useEntitySheet((s) => s.navigated);
	const close = useEntitySheet((s) => s.close);
	const ds = useHistory((s) => s.dataset);
	const entry = stack[stack.length - 1];
	const detail = useMemo(() => (entry && ds ? entityDetail(ds, entry.ref, entry.range) : null), [ds, entry]);
	const row = detail?.all ?? null;
	return (
		<Dialog
			open={Boolean(entry)}
			onClose={close}
			title={row?.name ?? "Details"}
			// `!`: Dialog sets its own width, and cn() doesn't merge Tailwind classes.
			className="!w-[min(46rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto"
			header={(titleId) =>
				entry && row ? (
					<Header key={row.key} entry={entry} row={row} titleId={titleId} canGoBack={stack.length > 1} takeFocus={navigated} />
				) : (
					<h2 id={titleId}>Details</h2>
				)
			}
		>
			{entry ? <Body key={stack.length + (row?.key ?? "")} entry={entry} detail={detail} ds={ds} /> : null}
		</Dialog>
	);
}
