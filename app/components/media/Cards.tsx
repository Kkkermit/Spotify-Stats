import { Play } from "lucide-react";
import { Children, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import type { SpotifyImage } from "../../spotify/types";
import { Skeleton } from "../ui/Feedback";
import { Artwork } from "./Artwork";
import { TILT_LIMITS, usePointerTilt } from "./tilt";
import { TiltSurface } from "./TiltCover";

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
	badge,
	priority,
	menu,
}: {
	to: string;
	images: SpotifyImage[];
	title: string;
	subtitle?: ReactNode;
	round?: boolean;
	rank?: number;
	onPlay?: () => void;
	badge?: ReactNode;
	priority?: boolean;
	/** A menu button (top right of the artwork), shown on hover and keyboard focus. */
	menu?: ReactNode;
}) {
	const cardRef = useRef<HTMLDivElement>(null);
	const coverRef = useRef<HTMLDivElement>(null);
	usePointerTilt(cardRef, TILT_LIMITS.gentle, coverRef);
	return (
		// The title link covers the whole card, so the card shows its keyboard focus.
		<div ref={cardRef} className="group card-interactive relative rounded-2xl p-3 hover:bg-surface-2 has-[[data-card-link]:focus-visible]:bg-surface-2 has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-2 has-[[data-card-link]:focus-visible]:outline-accent-text">
			<div ref={coverRef} className="relative">
				<TiltSurface className={round ? "rounded-full" : "rounded-xl"}>
					<Artwork images={images} size={200} round={round} priority={priority} className={cn("aspect-square w-full shadow-card", round ? "rounded-full" : "rounded-xl")} />
				</TiltSurface>
				{rank !== undefined ? (
					<span className="absolute top-2 left-2 grid min-w-7 place-items-center rounded-full bg-black/70 px-2 py-0.5 text-xs font-bold text-white tabular-nums backdrop-blur-sm">
						{rank}
					</span>
				) : null}
				{menu ? <div className="absolute top-2 right-2 z-10 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(hover:none)]:opacity-100">{menu}</div> : null}
				{onPlay ? (
					<button
						type="button"
						aria-label={`Play ${title}`}
						data-tip="Play"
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
				<Link to={to} data-card-link className="block truncate font-semibold text-fg after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none">
					{title}
				</Link>
				{subtitle ? <div className="mt-0.5 truncate text-sm text-muted">{subtitle}</div> : null}
				{badge ? <div className="mt-2">{badge}</div> : null}
			</div>
		</div>
	);
}

export function CardGrid({ children, dense }: { children: ReactNode; dense?: boolean }) {
	return (
		<div
			className={cn(
				"grid gap-2 sm:gap-3",
				dense ? "grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]",
			)}
		>
			{children}
		</div>
	);
}

/**
 * Cards on their way, in the same grid as the cards (columns, gaps, padding, title and subtitle
 * lines), so nothing jumps when they arrive.
 */
export function CardGridSkeleton({ count = 12, round, dense }: { count?: number; round?: boolean; dense?: boolean }) {
	return (
		<div role="status" aria-label="Loading">
			<CardGrid dense={dense}>
				{Array.from({ length: count }, (_, i) => (
					<div key={i} className="p-3">
						<Skeleton className={cn("aspect-square w-full", round ? "rounded-full" : "rounded-xl")} />
						<div className="mt-3 px-1">
							<Skeleton className="my-1 h-4 w-3/4" />
							<Skeleton className="mt-1.5 mb-0.5 h-3.5 w-1/2" />
						</div>
					</div>
				))}
			</CardGrid>
		</div>
	);
}

/** How many columns a CSS grid has right now (auto-fill counts empty ones too), or null when it isn't a grid. */
function useGridColumns(ref: RefObject<HTMLElement | null>): number | null {
	const [columns, setColumns] = useState<number | null>(null);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const measure = () => {
			const style = getComputedStyle(el);
			setColumns(style.display === "grid" ? style.gridTemplateColumns.split(" ").filter(Boolean).length : null);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [ref]);
	return columns;
}

/**
 * A row of cards: scrolls sideways on small screens, and on wide ones shows exactly one full
 * row, as many cards as fit the width, so the row never ends in a gap.
 */
export function Shelf({ children, label }: { children: ReactNode; label: string }) {
	const ref = useRef<HTMLDivElement>(null);
	const columns = useGridColumns(ref);
	const items = Children.toArray(children);
	return (
		// Scroll padding as wide as the gutter: snapping lines the first card up with the page's
		// edge. Without it the row would snap 16 px on loading, putting the first card against the
		// screen's edge, and that scroll would close any open menu.
		<div
			ref={ref}
			role="list"
			aria-label={label}
			className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] lg:overflow-visible lg:px-0 [&>*]:w-40 [&>*]:shrink-0 [&>*]:snap-start lg:[&>*]:w-auto"
		>
			{columns ? items.slice(0, columns) : items}
		</div>
	);
}
