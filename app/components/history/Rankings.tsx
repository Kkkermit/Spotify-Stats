import { ArrowDownWideNarrow, Search, X } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
	ENTITY_SORTS,
	entityRows,
	isEntitySort,
	sortEntities,
	type EntityKind,
	type EntityRow,
	type EntitySort,
} from "../../analytics/entities";
import type { Range } from "../../analytics/history";
import type { Dataset } from "../../history/dataset";
import { cn } from "../../lib/cn";
import { formatDate, formatListening, formatNumber, formatPeriod, formatRelative, pluralize } from "../../lib/format";
import { anyVersion, appStorage, followOtherTabs } from "../../lib/storage";
import { InstantPlaylist } from "../library/InstantPlaylist";
import { Button } from "../ui/Button";
import { Segmented, Select } from "../ui/Controls";
import { EntityArt } from "./EntitySheet";
import { openEntity } from "./sheetStore";

const KIND_LABEL: Record<EntityKind, string> = { track: "Songs", artist: "Artists", album: "Albums" };
const KINDS = (["track", "artist", "album"] as const).map((value) => ({ value, label: KIND_LABEL[value] }));
const isKind = (v: unknown): v is EntityKind => KINDS.some((k) => k.value === v);
const FIRST_PAGE = 10;

interface RankPrefs {
	kind: EntityKind;
	sort: EntitySort;
	set: (p: Partial<Pick<RankPrefs, "kind" | "sort">>) => void;
}

/** The last tab and sort picked, remembered between visits. */
const useRankPrefs = create<RankPrefs>()(
	persist((set) => ({ kind: "track", sort: "streams", set: (p) => set(p) }), {
		name: "ss.streams-rankings",
		migrate: anyVersion,
		storage: createJSONStorage(() => appStorage),
		partialize: ({ kind, sort }) => ({ kind, sort }),
		merge: (persisted, current) => {
			const p = (persisted ?? {}) as Partial<RankPrefs>;
			return {
				...current,
				kind: isKind(p.kind) ? p.kind : current.kind,
				sort: isEntitySort(p.sort) ? p.sort : current.sort,
			};
		},
	}),
);
followOtherTabs(useRankPrefs);

function dateCell(t: number, now: number): string {
	return now - t < 7 * 86_400_000
		? formatRelative(t, now)
		: formatDate(t, { day: "numeric", month: "short", year: "numeric" });
}

/** What a playlist of the songs in this order is about. */
const PLAYLIST_TITLE: Record<EntitySort, string> = {
	streams: "Top songs",
	ms: "Top songs",
	"streams-asc": "Least played songs",
	"ms-asc": "Least played songs",
	last: "Recently played songs",
	"last-asc": "Songs not heard in a while",
	first: "Newest discoveries",
	"first-asc": "Earliest finds",
	name: "Songs A–Z",
};

/**
 * Every song, artist or album played in the period, ranked any way you like. Each row opens
 * its details: streams, minutes, first and last listen, and more.
 */
export function Rankings({
	ds,
	range,
	rangeLabel,
	now,
	fixedKind,
	className,
}: {
	ds: Dataset;
	range: Range;
	rangeLabel: string;
	now: number;
	/** Show only this kind (no Songs/Artists/Albums switch). */
	fixedKind?: EntityKind;
	className?: string;
}) {
	const savedKind = useRankPrefs((s) => s.kind);
	const kind = fixedKind ?? savedKind;
	const sort = useRankPrefs((s) => s.sort);
	const setPrefs = useRankPrefs((s) => s.set);
	const [query, setQuery] = useState("");
	const q = useDeferredValue(query.trim().toLowerCase());
	const viewKey = `${kind}|${sort}|${range.from}|${range.to}|${q}`;
	const [more, setMore] = useState({ key: viewKey, shown: FIRST_PAGE });
	const shown = more.key === viewKey ? more.shown : FIRST_PAGE;

	// First and last listened are across your whole history, so "First listened: newest" finds
	// what you discovered in this period.
	const lifetime = useMemo(() => new Map(entityRows(ds, kind).map((r) => [r.key, r])), [ds, kind]);
	const all = useMemo(() => {
		const inRange = entityRows(ds, kind, range).map((r) => {
			const l = lifetime.get(r.key);
			return l ? { ...r, firstTs: l.firstTs, lastTs: l.lastTs } : r;
		});
		return sortEntities(inRange, sort);
	}, [ds, kind, range, sort, lifetime]);
	const rows = useMemo(
		() => (q ? all.filter((r) => r.name.toLowerCase().includes(q) || r.artist.toLowerCase().includes(q)) : all),
		[all, q],
	);
	const visible = rows.slice(0, shown);
	const label = KIND_LABEL[kind];
	const sortLabel = ENTITY_SORTS.find((s) => s.value === sort)?.label ?? "";
	const byTime = sort === "ms" || sort === "ms-asc";
	const byFirst = sort === "first" || sort === "first-asc";
	const byLast = sort === "last" || sort === "last-asc";
	const top = Math.max(1, ...visible.map((r) => (byTime ? r.ms : r.streams)));

	return (
		// The table's columns need about 48rem: they follow the card's width (a container query), not
		// the window's, which the sidebar and page padding eat into on tablets and small laptops.
		<section aria-labelledby="rankings-heading" className={cn("@container card p-5 sm:p-6", className ?? "mt-6")}>
			<div className="mb-4 flex flex-wrap items-start justify-between gap-3">
				<div>
					<h3 id="rankings-heading" className="font-bold text-fg">
						Your {label.toLowerCase()}
					</h3>
					<p className="mt-1 text-sm text-muted">
						{pluralize(all.length, kind === "track" ? "song" : kind)} played · {rangeLabel}. First and last listened
						cover all your history. Select one for its stats.
					</p>
				</div>
				{fixedKind ? null : <Segmented size="sm" label="Show" value={kind} onChange={(v) => setPrefs({ kind: v })} options={KINDS} />}
			</div>
			<div className="mb-3 flex flex-wrap items-center gap-2">
				<label className="relative min-w-0 flex-1 basis-56">
					<span className="sr-only">Filter {label.toLowerCase()}</span>
					<Search
						aria-hidden
						className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle"
					/>
					<input
						type="search"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder={`Filter ${label.toLowerCase()}`}
						className="h-10 w-full rounded-full border border-line bg-surface-2 pr-10 pl-10 text-sm text-fg placeholder:text-subtle focus:border-fg focus:outline-none [&::-webkit-search-cancel-button]:hidden"
					/>
					{query ? (
						<button
							type="button"
							aria-label="Clear filter"
							data-tip="Clear filter"
							onClick={() => setQuery("")}
							className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-fg"
						>
							<X aria-hidden className="size-4" />
						</button>
					) : null}
				</label>
				<span className="inline-flex max-w-full min-w-0 items-center gap-2">
					<ArrowDownWideNarrow aria-hidden className="size-4 text-subtle" />
					<Select
						label="Sort by"
						value={sort}
						onChange={(v) => setPrefs({ sort: v })}
						options={ENTITY_SORTS}
						className="w-56 max-w-full"
					/>
				</span>
			</div>

			{rows.length === 0 ? (
				<p className="py-8 text-center text-sm text-muted">
					No {label.toLowerCase()} match “{query.trim()}”.
				</p>
			) : (
				<>
					<div
						aria-hidden
						className="hidden grid-cols-[2rem_2.75rem_minmax(0,1fr)_5.5rem_6.5rem_7.5rem_7.5rem] gap-3 border-b border-line px-2 pb-2 text-xs font-semibold text-subtle @3xl:grid"
					>
						<span className="text-right">#</span>
						<span />
						<span>{kind === "track" ? "Song" : kind === "artist" ? "Artist" : "Album"}</span>
						<span className={cn("text-right", !byTime && !byFirst && !byLast && "text-fg")}>Streams</span>
						<span className={cn("text-right", byTime && "text-fg")}>Time</span>
						<span className={cn("text-right", byFirst && "text-fg")}>First listened</span>
						<span className={cn("text-right", byLast && "text-fg")}>Last listened</span>
					</div>
					<ol
						aria-label={`Your ${label.toLowerCase()}, ${sortLabel.toLowerCase()}`}
						className="divide-y divide-line"
					>
						{visible.map((r, i) => (
							<RankRow
								key={r.key}
								row={r}
								rank={i + 1}
								now={now}
								top={top}
								byTime={byTime}
								byFirst={byFirst}
								byLast={byLast}
								onOpen={() => openEntity({ ref: r.ref, range, rangeLabel })}
							/>
						))}
					</ol>
					{rows.length > visible.length ? (
						<div className="mt-4 flex justify-center">
							<Button variant="outline" size="sm" onClick={() => setMore({ key: viewKey, shown: shown + 40 })}>
								Show more ({formatNumber(rows.length - visible.length)} left)
							</Button>
						</div>
					) : null}
					{kind === "track" ? (
						<div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
							<p className="text-sm text-muted">
								{rows.length === 1 ? "This song as a playlist" : `The first ${Math.min(rows.length, 50)} in this order, as a playlist`}
							</p>
							<InstantPlaylist
								title={PLAYLIST_TITLE[sort]}
								playlistName={`${PLAYLIST_TITLE[sort]} · ${formatPeriod(range, rangeLabel)}`}
								uris={rows.slice(0, 50).map((r) => r.uri)}
							/>
						</div>
					) : null}
				</>
			)}
		</section>
	);
}

function RankRow({
	row,
	rank,
	now,
	top,
	byTime,
	byFirst,
	byLast,
	onOpen,
}: {
	row: EntityRow;
	rank: number;
	now: number;
	top: number;
	byTime: boolean;
	byFirst: boolean;
	byLast: boolean;
	onOpen: () => void;
}) {
	const sub =
		row.ref.kind === "artist"
			? pluralize(row.songs, "song")
			: row.ref.kind === "album"
				? `${row.artist} · ${pluralize(row.songs, "song")}`
				: row.artist;
	const pct = Math.max(2, ((byTime ? row.ms : row.streams) / top) * 100);
	// On small screens one figure shows: the one the list is sorted by.
	const mobile = byFirst
		? `First ${dateCell(row.firstTs, now)}`
		: byLast
			? dateCell(row.lastTs, now)
			: byTime
				? formatListening(row.ms)
				: pluralize(row.streams, "stream");
	return (
		<li>
			{/* The button holds just the row's label and covers the whole row, so the row shows its
			    keyboard focus. The figures stay outside it: WCAG 2.5.3 wants every word inside a control
			    in its name, and the name says them in words instead ("6 streams", not "6"). */}
			<div className="relative grid grid-cols-[2rem_2.75rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2 has-[[data-row-button]:focus-visible]:bg-surface-2 has-[[data-row-button]:focus-visible]:outline-2 has-[[data-row-button]:focus-visible]:-outline-offset-2 has-[[data-row-button]:focus-visible]:outline-accent-text @3xl:grid-cols-[2rem_2.75rem_minmax(0,1fr)_5.5rem_6.5rem_7.5rem_7.5rem]">
				<span aria-hidden className="text-right text-xs text-subtle tabular-nums">
					{rank}
				</span>
				<EntityArt row={row} size={44} className="size-11 rounded-md" />
				<span className="min-w-0">
					<button
						type="button"
						data-row-button
						onClick={onOpen}
						aria-label={`${row.name}${sub ? `, ${sub}` : ""}: ${pluralize(row.streams, "stream")}, ${formatListening(row.ms)}, first listened ${dateCell(row.firstTs, now)}, last listened ${dateCell(row.lastTs, now)}. Show details`}
						className="block w-full min-w-0 text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none"
					>
						{/* The space keeps the two lines apart in text read from the content (checkers join blocks). */}
						<span className="block truncate text-sm font-semibold text-fg">{row.name}</span>{" "}
						<span className="block truncate text-xs text-muted">{sub}</span>
					</button>
					{!byFirst && !byLast ? (
						<span aria-hidden className="mt-1.5 block h-1 rounded-full bg-surface-3">
							<span
								className="block h-1 rounded-full bg-chart transition-[width] duration-500"
								style={{ width: `${pct}%` }}
							/>
						</span>
					) : null}
					{/* On the narrowest phones the figure goes under the name, which keeps the width. */}
					<span aria-hidden className="mt-1 hidden text-xs text-muted tabular-nums @max-2xs:block">
						{mobile}
					</span>
					</span>
					<span aria-hidden className="text-right text-xs text-muted tabular-nums @max-2xs:hidden @3xl:hidden">
					{mobile}
					</span>
				<span
					aria-hidden
					className={cn(
						"hidden text-right text-sm tabular-nums @3xl:block",
						!byTime && !byFirst && !byLast ? "font-semibold text-fg" : "text-muted",
					)}
				>
					{formatNumber(row.streams)}
				</span>
				<span
					aria-hidden
					className={cn(
						"hidden text-right text-sm tabular-nums @3xl:block",
						byTime ? "font-semibold text-fg" : "text-muted",
					)}
				>
					{formatListening(row.ms)}
				</span>
				<span
					aria-hidden
					className={cn(
						"hidden text-right text-xs tabular-nums @3xl:block",
						byFirst ? "font-semibold text-fg" : "text-muted",
					)}
				>
					{dateCell(row.firstTs, now)}
				</span>
				<span
					aria-hidden
					className={cn(
						"hidden text-right text-xs tabular-nums @3xl:block",
						byLast ? "font-semibold text-fg" : "text-muted",
					)}
				>
					{dateCell(row.lastTs, now)}
				</span>
			</div>
		</li>
	);
}
