import { useVirtualizer } from "@tanstack/react-virtual";
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Skeleton } from "../ui/Feedback";
import { ScrollContext } from "./scroll";
import type { Track } from "../../spotify/types";
import { ROW_HEIGHT, TrackRow, type TrackRowProps } from "./TrackRow";

const VIRTUALIZE_AFTER = 80;

interface TrackListProps {
	tracks: Track[];
	onPlay: (track: Track) => void;
	label: string;
	showAlbum?: boolean;
	extra?: (track: Track, index: number) => ReactNode;
	movement?: (track: Track) => number | null | undefined;
	popularity?: boolean;
	numbering?: (index: number) => number;
}

/**
 * A track list on its way: rows of the same height and columns as TrackRow (number, artwork,
 * title and artist, album, length), so nothing moves when the songs arrive.
 */
export function TrackListSkeleton({ rows = 8, showAlbum = true }: { rows?: number; showAlbum?: boolean }) {
	return (
		<div role="status" aria-label="Loading songs" className="@container">
			{Array.from({ length: rows }, (_, i) => (
				<div
					key={i}
					className={cn(
						"grid h-16 grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 px-2 sm:px-3",
						showAlbum && "@2xl:grid-cols-[2.5rem_minmax(0,1.4fr)_minmax(0,1fr)_auto]",
					)}
				>
					<Skeleton className="mx-auto h-3 w-4" />
					<div className="flex min-w-0 items-center gap-3">
						<Skeleton className="size-11 shrink-0 rounded-md" />
						<div className="min-w-0 flex-1 space-y-2">
							<Skeleton className="h-3.5 w-3/5" />
							<Skeleton className="h-3 w-2/5" />
						</div>
					</div>
					{showAlbum ? <Skeleton className="hidden h-3 w-1/2 @2xl:block" /> : null}
					<div className="flex items-center justify-end gap-1">
						<Skeleton className="hidden h-3 w-9 @sm:block" />
						<span className="w-9" />
					</div>
				</div>
			))}
		</div>
	);
}

/**
 * Track table. Long lists are virtualised against the main scroll pane so a 10,000-track
 * playlist renders ~20 rows at a time.
 */
export function TrackList(props: TrackListProps) {
	const { tracks, label } = props;
	return (
		<div role="table" aria-label={label} aria-rowcount={tracks.length} className="@container">
			<div role="rowgroup">{tracks.length > VIRTUALIZE_AFTER ? <VirtualRows {...props} /> : <PlainRows {...props} />}</div>
		</div>
	);
}

function rowProps(props: TrackListProps, track: Track, index: number): TrackRowProps {
	return {
		track,
		position: props.numbering ? props.numbering(index) : index + 1,
		onPlay: props.onPlay,
		showAlbum: props.showAlbum,
		extra: props.extra?.(track, index),
		movement: props.movement?.(track),
		popularity: props.popularity,
	};
}

function PlainRows(props: TrackListProps) {
	return (
		<>
			{/* Keyed by position, like the virtual rows: when a song leaves the list (unliked from its
			    menu), the row in focus stays and shows the next song, instead of focus being lost. */}
			{props.tracks.map((track, index) => (
				<TrackRow key={index} {...rowProps(props, track, index)} />
			))}
		</>
	);
}

function VirtualRows(props: TrackListProps) {
	const scrollRef = useContext(ScrollContext);
	const listRef = useRef<HTMLDivElement>(null);
	const [margin, setMargin] = useState(0);

	useLayoutEffect(() => {
		const el = listRef.current;
		const scroller = scrollRef?.current;
		if (!el || !scroller) return;
		const measure = () => {
			const offset = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
			setMargin((m) => (Math.abs(m - offset) > 1 ? offset : m));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(scroller);
		// The page too: anything above the list growing or shrinking (a stats panel, a header
		// image) moves where the list starts, and the virtualiser must know.
		if (scroller.firstElementChild) ro.observe(scroller.firstElementChild);
		return () => ro.disconnect();
	}, [scrollRef]);

	// eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual is designed to be called every render
	const virtualizer = useVirtualizer({
		count: props.tracks.length,
		getScrollElement: () => scrollRef?.current ?? null,
		estimateSize: () => ROW_HEIGHT,
		overscan: 8,
		scrollMargin: margin,
	});

	return (
		<div ref={listRef} style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
			{virtualizer.getVirtualItems().map((item) => {
				const track = props.tracks[item.index];
				return (
					<div
						key={item.key}
						role="presentation"
						style={{ position: "absolute", top: 0, left: 0, right: 0, height: ROW_HEIGHT, transform: `translateY(${item.start - margin}px)` }}
					>
						<TrackRow {...rowProps(props, track, item.index)} rowIndex={item.index + 1} />
					</div>
				);
			})}
		</div>
	);
}
