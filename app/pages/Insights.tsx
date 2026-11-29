import { Upload } from "lucide-react";
import { useState } from "react";
import { ImportPrompt } from "../components/history/ImportPrompt";
import { HistoryInsights } from "../components/insights/HistoryInsights";
import { TasteInsights } from "../components/insights/TasteInsights";
import { Segmented } from "../components/ui/Controls";
import { Spinner } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import { hasImportedHistory } from "../history/dataset";
import { useHistory } from "../history/store";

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
				<>
					{!hasImportedHistory(dataset) ? (
						<ImportPrompt icon={<Upload />} className="mb-8">
							<strong className="text-fg">So far these are only the plays Statsify saved.</strong> Import your Spotify
							data export for every play since you joined: lifetime listening time, skips, devices, countries and
							year-by-year stats.
						</ImportPrompt>
					) : null}
					<HistoryInsights ds={dataset} />
				</>
			) : (
				<>
					{!has ? (
						<ImportPrompt icon={<Upload />} className="mb-8">
							<strong className="text-fg">Unlock the full picture.</strong> Your Spotify data export adds lifetime
							listening time, a listening heatmap, streaks, skips, devices, countries, discovery and year-by-year
							stats.
						</ImportPrompt>
					) : null}
					<TasteInsights />
				</>
			)}
		</Page>
	);
}
