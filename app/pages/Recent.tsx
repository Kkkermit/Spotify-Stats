import { History, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { recentSummary } from "../analytics/topLists";
import { StatTile, StatTileSkeleton } from "../components/charts/Charts";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { ButtonLink } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { EmptyState, ErrorState, Skeleton } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import { openEntity } from "../components/history/sheetStore";
import { FLAG } from "../history/dataset";
import { useHistory } from "../history/store";
import { dayLabel, formatDuration, formatListening, formatTime } from "../lib/format";
import { usePlayer } from "../player/store";
import { useRecentlyPlayed } from "../spotify/queries";
import type { RecentPlay } from "../spotify/types";

function groupByDay(plays: RecentPlay[]): { label: string; plays: RecentPlay[]; ms: number }[] {
	const groups = new Map<string, { label: string; plays: RecentPlay[]; ms: number }>();
	for (const p of plays) {
		const d = new Date(p.playedAt);
		const key = d.toDateString();
		const g = groups.get(key) ?? { label: dayLabel(d), plays: [], ms: 0 };
		g.plays.push(p);
		g.ms += p.track.durationMs;
		groups.set(key, g);
	}
	return [...groups.values()];
}

export default function Recent() {
	const recent = useRecentlyPlayed();
	const dataset = useHistory((s) => s.dataset);
	const playTracks = usePlayer((s) => s.playTracks);
	const [view, setView] = useState<"spotify" | "log">("spotify");
	const stats = useMemo(() => (recent.data ? recentSummary(recent.data) : null), [recent.data]);
	const groups = useMemo(() => (recent.data ? groupByDay(recent.data) : []), [recent.data]);

	const log = useMemo(() => {
		if (!dataset) return [];
		const out: { ts: number; track: number; name: string; artist: string; ms: number; estimated: boolean; skipped: boolean }[] = [];
		for (let i = dataset.ts.length - 1; i >= 0 && out.length < 300; i--) {
			const t = dataset.tracks[dataset.track[i]];
			out.push({
				ts: dataset.ts[i],
				track: dataset.track[i],
				name: t.n,
				artist: dataset.artists[t.a],
				ms: dataset.ms[i],
				estimated: Boolean(dataset.flags[i] & FLAG.estimated),
				skipped: Boolean(dataset.flags[i] & FLAG.skipped),
			});
		}
		return out;
	}, [dataset]);

	return (
		<Page title="Recently played">
			<PageHeader
				eyebrow="History"
				title="Recently played"
				description="Spotify shares your last 50 plays. This app saves them as you go, building a longer log over time."
				actions={
					<Segmented
						label="Source"
						value={view}
						onChange={setView}
						options={[
							{ value: "spotify", label: "Last 50" },
							{ value: "log", label: `Saved log${dataset ? ` (${dataset.ts.length.toLocaleString()})` : ""}` },
						]}
					/>
				}
			/>

			{view === "spotify" ? (
				recent.isPending ? (
					<>
						<div className="mb-8 grid grid-cols-1 gap-4 xs:grid-cols-3">
							{Array.from({ length: 3 }, (_, i) => (
								<StatTileSkeleton key={i} />
							))}
						</div>
						{/* The first day's heading, then its songs. */}
						<div aria-hidden className="mb-2 flex h-7 items-center px-2">
							<Skeleton className="h-5 w-24" />
						</div>
						<TrackListSkeleton rows={10} />
						</>
						) : recent.isError ? (
					<ErrorState error={recent.error} onRetry={() => void recent.refetch()} />
				) : !recent.data?.length ? (
					<EmptyState icon={<History />} title="Nothing played yet">
						Play some music on Spotify and it will appear here.
					</EmptyState>
				) : (
					<>
						{stats ? (
							<div className="mb-8 grid grid-cols-1 gap-4 xs:grid-cols-3">
								<StatTile label="Listening time" value={formatListening(stats.totalMs)} sub={`${stats.plays} plays`} />
								<StatTile label="Artists" value={stats.uniqueArtists} sub="Different artists" />
								<StatTile label="Covers" value={formatListening(stats.spanMs)} sub="From first to last play" />
							</div>
						) : null}
						<div className="space-y-8">
							{groups.map((g) => (
								<section key={g.label} aria-label={g.label}>
									<h2 className="mb-2 flex items-baseline justify-between gap-3 px-2 text-lg font-bold">
										{g.label}
										<span className="text-sm font-medium text-muted">
											{g.plays.length} plays · {formatListening(g.ms)}
										</span>
									</h2>
									<TrackList
										label={`Played ${g.label}`}
										tracks={g.plays.map((p) => p.track)}
										onPlay={(t) => void playTracks(g.plays.map((p) => p.track), t)}
										extra={(_, i) => formatTime(Date.parse(g.plays[i].playedAt))}
									/>
								</section>
							))}
						</div>
					</>
				)
			) : !log.length ? (
				<EmptyState
					icon={<Upload />}
					title="Your saved log is empty"
					action={
						<ButtonLink to="/import" icon={<Upload aria-hidden className="size-4" />}>
							Import history
						</ButtonLink>
					}
				>
					Plays are saved automatically while the app is open. Import your Spotify data export to fill in everything before that.
				</EmptyState>
			) : (
				<div className="card overflow-hidden">
					<table className="w-full text-left text-sm">
						<caption className="sr-only">Most recent 300 plays in your saved log</caption>
						<thead className="border-b border-line text-muted">
							<tr>
								{/* The song takes the width the figures don't need: left to the table, a phone gives it 75 px. */}
								<th scope="col" className="w-full px-4 py-3 font-semibold">
									Track
								</th>
								<th scope="col" className="hidden px-4 py-3 font-semibold sm:table-cell">
									When
								</th>
								<th scope="col" className="px-4 py-3 text-right font-semibold">
									Listened
								</th>
							</tr>
						</thead>
						<tbody>
							{log.map((row, i) => (
								<tr key={`${row.ts}-${i}`} className="border-b border-line last:border-0 hover:bg-surface-2">
									<td className="max-w-0 px-4 py-2.5">
										<button
											type="button"
											onClick={() => openEntity({ ref: { kind: "track", track: row.track } })}
											className="block max-w-full truncate text-left font-semibold text-fg underline-offset-2 hover:underline focus-visible:underline"
										>
											{row.name}
										</button>
										<p className="truncate text-muted">{row.artist}</p>
									</td>
									<td className="hidden px-4 py-2.5 whitespace-nowrap text-muted sm:table-cell">
										{dayLabel(new Date(row.ts))}, {formatTime(row.ts)}
									</td>
									<td className="px-4 py-2.5 text-right whitespace-nowrap text-muted tabular-nums">
										{row.estimated ? "≈ " : ""}
										{formatDuration(row.ms)}
										{row.skipped ? <span className="ml-2 text-xs text-subtle">skipped</span> : null}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</Page>
	);
}
