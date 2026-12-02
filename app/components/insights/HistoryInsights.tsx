import { CalendarDays } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import type { EntityRef } from "../../analytics/entities";
import * as H from "../../analytics/history";
import type { Dataset } from "../../history/dataset";
import { cn } from "../../lib/cn";
import { openEntity } from "../history/sheetStore";
import { Segmented } from "../ui/Controls";
import { EmptyState } from "../ui/Feedback";
import { historyInsights } from "./historyInsightsData";
import {
	ChartsSection,
	DiscoverySection,
	HabitsSection,
	LongTailSection,
	PodcastsSection,
	RecordsSection,
	SummarySection,
	TopListsSection,
	YearsSection,
} from "./HistorySections";

function RangeRow({ presets, value, onChange }: { presets: H.RangePreset[]; value: string; onChange: (id: string) => void }) {
	return (
		<div className="mb-6">
			<Segmented label="Date range" value={value} onChange={onChange} options={presets.map((p) => ({ value: p.id, label: p.label }))} />
		</div>
	);
}

/** The Listening history tab of Insights: everything from your saved plays, for a chosen period. */
export function HistoryInsights({ ds }: { ds: Dataset }) {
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
	const data = useMemo(() => historyInsights(ds, range, deferredRankBy, now), [ds, range, deferredRankBy, now]);

	if (!data.summary.plays) {
		return (
			<>
				<RangeRow presets={presets} value={presetId} onChange={setPresetId} />
				{data.podcasts ? (
					// No songs, but podcasts or audiobooks: those are worth showing on their own.
					<div aria-busy={stale} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
						<p className="mb-2 text-sm text-muted">No songs played in this period, only podcasts and audiobooks.</p>
						<PodcastsSection podcasts={data.podcasts} periodLabel={preset.label} />
					</div>
				) : (
					<EmptyState icon={<CalendarDays />} title="No plays in this period">
						Pick a different time range.
					</EmptyState>
				)}
			</>
		);
	}

	const open = (ref: EntityRef) => openEntity({ ref, range, rangeLabel: preset.label });

	return (
		<>
			<RangeRow presets={presets} value={presetId} onChange={setPresetId} />
			<div aria-busy={stale} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
				<SummarySection s={data.summary} />
				<ChartsSection data={data} now={now} />
				<TopListsSection data={data} periodLabel={preset.label} rankBy={rankBy} onRankBy={setRankBy} shownBy={deferredRankBy} open={open} />
				<RecordsSection records={data.records} />
				<HabitsSection data={data} />
				<DiscoverySection points={data.discovery} />
				<LongTailSection periodLabel={preset.label} data={data} ds={ds} open={open} />
				<YearsSection years={data.years} podcastMs={ds.podcastMs} />
				{data.podcasts ? <PodcastsSection podcasts={data.podcasts} periodLabel={preset.label} /> : null}
			</div>
		</>
	);
}
