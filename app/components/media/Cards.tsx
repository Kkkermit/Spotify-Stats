import { Play } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import type { SpotifyImage } from "../../spotify/types";
import { Artwork } from "./Artwork";

/**
 * Square (or round, for artists) media card with a hover play button. The whole card is a
 * link; the play button is a separate control so keyboard users can reach both.
 */
export function MediaCard({
	to,
	images,
	title,
	subtitle,
	round,
	rank,
	onPlay,
	playLabel,
	badge,
	priority,
}: {
	to: string;
	images: SpotifyImage[];
	title: string;
	subtitle?: ReactNode;
	round?: boolean;
	rank?: number;
	onPlay?: () => void;
	playLabel?: string;
	badge?: ReactNode;
	priority?: boolean;
}) {
	return (
		<div className="group card-interactive relative rounded-2xl p-3 hover:bg-surface-2">
			<div className="relative">
				<Artwork images={images} size={200} round={round} priority={priority} className={cn("aspect-square w-full shadow-card", round ? "rounded-full" : "rounded-xl")} />
				{rank !== undefined ? (
					<span className="absolute top-2 left-2 grid min-w-7 place-items-center rounded-full bg-black/70 px-2 py-0.5 text-xs font-bold text-white tabular-nums backdrop-blur-sm">
						{rank}
					</span>
				) : null}
				{onPlay ? (
					<button
						type="button"
						aria-label={playLabel ?? `Play ${title}`}
						onClick={(e) => {
							e.preventDefault();
							onPlay();
						}}
						className="absolute right-2 bottom-2 z-10 grid size-12 translate-y-2 place-items-center rounded-full bg-accent text-accent-ink opacity-0 shadow-pop transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 hover:scale-105 focus-visible:translate-y-0 focus-visible:opacity-100"
					>
						<Play aria-hidden className="size-5 translate-x-px fill-current" />
					</button>
				) : null}
			</div>
			<div className="mt-3 min-w-0 px-1">
				<Link to={to} className="block truncate font-semibold text-fg after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none">
					{title}
				</Link>
				{subtitle ? <div className="mt-0.5 truncate text-sm text-muted">{subtitle}</div> : null}
				{badge ? <div className="mt-2">{badge}</div> : null}
			</div>
		</div>
	);
}

export function CardGrid({ children, className, dense }: { children: ReactNode; className?: string; dense?: boolean }) {
	return (
		<div
			className={cn(
				"grid gap-2 sm:gap-3",
				dense ? "grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]",
				className,
			)}
		>
			{children}
		</div>
	);
}

/** Horizontal scroller for "shelf" previews on the overview. */
export function Shelf({ children, label }: { children: ReactNode; label: string }) {
	return (
		<div role="list" aria-label={label} className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] lg:overflow-visible lg:px-0 [&>*]:w-40 [&>*]:shrink-0 [&>*]:snap-start lg:[&>*]:w-auto">
			{children}
		</div>
	);
}
