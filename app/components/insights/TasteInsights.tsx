import { Compass, Music2, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router";
import { popularityExtremes, tasteShift } from "../../analytics/topLists";
import { useTopArtists, useTopTracks } from "../../spotify/queries";
import type { Track } from "../../spotify/types";
import { Artwork } from "../media/Artwork";
import { ChartFrameSkeleton } from "../charts/ChartFrame";
import { EmptyState, ErrorState, Notice } from "../ui/Feedback";
import { Section } from "../ui/Layout";

function CardHeading({ icon, children }: { icon: ReactNode; children: ReactNode }) {
	return (
		<h3 className="flex items-center gap-2 font-bold">
			<span aria-hidden className="text-accent-text [&_svg]:size-4">
				{icon}
			</span>
			{children}
		</h3>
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
			<CardHeading icon={icon}>{title}</CardHeading>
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

/** The Taste profile tab of Insights, from Spotify's own top lists (no history needed). */
export function TasteInsights() {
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
	if (!shift || !artistShift) {
		return (
			<div role="status" aria-label="Loading" className="grid grid-cols-1 gap-6 lg:grid-cols-3">
				{Array.from({ length: 3 }, (_, i) => (
					<ChartFrameSkeleton key={i} />
				))}
			</div>
		);
	}
	if (!queries.some((q) => q.data?.length)) {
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
				<div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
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
				<div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
					{[
						{ title: "Rising artists", list: artistShift.rising, icon: <TrendingUp /> },
						{ title: "Loyal artists", list: artistShift.loyal, icon: <Compass /> },
						{ title: "Fading artists", list: artistShift.fading, icon: <TrendingDown /> },
					].map((g) => (
						<div key={g.title} className="card p-5 sm:p-6">
							<CardHeading icon={g.icon}>{g.title}</CardHeading>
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
					<div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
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
