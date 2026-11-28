import { ArrowDown, ArrowUp } from "lucide-react";
import { Fragment, memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { usePlaybackClock } from "../../lyrics/clock";
import { activeIndex, progressOf } from "../../lyrics/timeline";
import type { TimelineItem } from "../../lyrics/types";
import { useReducedMotion } from "../../settings/apply";

type Status = "past" | "active" | "future";

const Item = memo(function Item({ item, status, onSeek, hintId }: { item: TimelineItem; status: Status; onSeek: ((ms: number) => void) | null; hintId: string }) {
	if (item.kind === "gap") {
		return (
			<li aria-hidden data-status={status} className="lyric-gap">
				{[0, 1, 2].map((i) => (
					<span key={i} className="lyric-dot" style={{ "--i": i } as React.CSSProperties} />
				))}
			</li>
		);
	}
	const content = (
		<>
			{item.words.map((w, i) => (
				<Fragment key={i}>
					<span data-w className="lyric-word">
						{w.text}
					</span>
					{w.space ? " " : null}
				</Fragment>
			))}
			{item.sub ? <span className="lyric-sub">{item.sub}</span> : null}
		</>
	);
	return (
		<li data-status={status} className="lyric-line" aria-current={status === "active" ? "true" : undefined}>
			{onSeek ? (
				<button type="button" onClick={() => onSeek(item.start)} aria-describedby={hintId}>
					{content}
				</button>
			) : (
				<p>{content}</p>
			)}
		</li>
	);
});

/** Keys that scroll a focused scroller: pressing one means the user wants to look around. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/**
 * Time-synced lyrics. The current line follows the song and its words light up as they are
 * sung. In the full view, scrolling by hand pauses following until "Back to current line".
 */
export function SyncedLyrics({
	items,
	variant,
	onSeek,
	footer,
	className,
}: {
	items: TimelineItem[];
	variant: "full" | "card";
	onSeek?: (ms: number) => void;
	footer?: ReactNode;
	className?: string;
}) {
	const scrollerRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLOListElement>(null);
	const itemEls = useRef<HTMLElement[]>([]);
	const wordEls = useRef<{ index: number; spans: HTMLElement[] }>({ index: -1, spans: [] });
	const activeRef = useRef(-1);
	const [active, setActive] = useState(-1);
	const [following, setFollowing] = useState(true);
	const reduced = useReducedMotion();
	const hintId = useId();
	const full = variant === "full";

	const firstScroll = useRef(true);
	useLayoutEffect(() => {
		itemEls.current = Array.from(listRef.current?.children ?? []) as HTMLElement[];
		wordEls.current = { index: -1, spans: [] };
		activeRef.current = -1;
		// New lines (the view is remounted for each song): jump to the current one, don't scroll.
		firstScroll.current = true;
	}, [items]);

	usePlaybackClock((ms) => {
		const index = activeIndex(items, ms);
		if (index !== activeRef.current) {
			activeRef.current = index;
			setActive(index);
		}
		const el = itemEls.current[index];
		const item = items[index];
		if (!el || !item) return;
		if (item.kind === "gap") {
			el.style.setProperty("--p", progressOf(item, ms).toFixed(3));
			return;
		}
		if (wordEls.current.index !== index) wordEls.current = { index, spans: Array.from(el.querySelectorAll<HTMLElement>("[data-w]")) };
		const spans = wordEls.current.spans;
		for (let i = 0; i < item.words.length && i < spans.length; i++) {
			const p = progressOf(item.words[i], ms);
			// Reduced motion: words switch on whole instead of filling.
			const state = p <= 0 ? "0" : p >= 1 || reduced ? "2" : "1";
			const span = spans[i];
			if (span.dataset.s !== state) span.dataset.s = state;
			if (state === "1") span.style.setProperty("--p", p.toFixed(3));
		}
	});

	// Keep the current line in view: about a third of the way down, or centred in the card.
	const scrollToActive = useCallback(
		(smooth: boolean) => {
			const scroller = scrollerRef.current;
			const el = itemEls.current[Math.max(0, activeRef.current)];
			if (!scroller || !el) return;
			const anchor = full ? 0.36 : 0.5;
			const top = el.offsetTop + el.offsetHeight / 2 - scroller.clientHeight * anchor;
			scroller.scrollTo({ top: Math.max(0, top), behavior: smooth && !reduced ? "smooth" : "auto" });
		},
		[full, reduced],
	);
	useEffect(() => {
		if (!following && full) return;
		scrollToActive(!firstScroll.current);
		firstScroll.current = false;
	}, [active, following, full, scrollToActive]);
	// Re-centre when the view is resized (window resize, sidebar toggle).
	useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(() => {
			if (following || !full) scrollToActive(false);
		});
		ro.observe(scroller);
		return () => ro.disconnect();
	}, [following, full, scrollToActive]);

	const stopFollowing = useCallback(() => {
		if (full) setFollowing(false);
	}, [full]);
	const seek = useCallback(
		(ms: number) => {
			setFollowing(true);
			onSeek?.(ms);
		},
		[onSeek],
	);

	const statusOf = (i: number): Status => (i < active ? "past" : i === active ? "active" : "future");
	// Which way "Back to current line" points, updated as the user scrolls away.
	const [activeAbove, setActiveAbove] = useState(false);
	const onScroll = () => {
		const scroller = scrollerRef.current;
		const el = itemEls.current[activeRef.current];
		const above = Boolean(scroller && el && el.offsetTop + el.offsetHeight < scroller.scrollTop);
		if (above !== activeAbove) setActiveAbove(above);
	};

	return (
		<div className={cn("lyrics relative min-h-0", className)} data-variant={variant}>
			<div
				ref={scrollerRef}
				tabIndex={full ? 0 : -1}
				aria-label={full ? "Lyrics" : undefined}
				role={full ? "region" : undefined}
				onScroll={onScroll}
				onWheel={stopFollowing}
				onTouchMove={stopFollowing}
				onKeyDown={(e) => {
					if (e.target === e.currentTarget && SCROLL_KEYS.has(e.key)) stopFollowing();
				}}
				onPointerDown={(e) => {
					// A press on the scroller itself (not a line) is the scrollbar.
					if (e.target === e.currentTarget) stopFollowing();
				}}
				className={cn(
					"relative h-full",
					full ? "lyrics-scroller overflow-y-auto overscroll-contain px-4 sm:px-6 lg:px-10" : "lyrics-card-mask pointer-events-none overflow-hidden",
				)}
			>
				<div className={cn("mx-auto", full ? "max-w-[min(100%,72rem)] pt-[22vh] pb-[45vh] @container" : "py-28")}>
					<ol
						ref={listRef}
						className={cn(
							"space-y-[0.35em]",
							full ? "text-[clamp(1.6rem,4cqi,3.25rem)]" : "text-xl sm:text-2xl",
						)}
					>
						{items.map((item, i) => (
							<Item key={i} item={item} status={statusOf(i)} onSeek={onSeek && full ? seek : null} hintId={hintId} />
						))}
					</ol>
					{footer}
				</div>
			</div>
			{onSeek && full ? (
				<span id={hintId} className="sr-only">
					Select a line to play from there.
				</span>
			) : null}
			{full && !following ? (
				<div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center">
					<button
						type="button"
						onClick={() => setFollowing(true)}
						className="pointer-events-auto inline-flex h-10 animate-pop items-center gap-2 rounded-full bg-fg px-4 text-sm font-bold text-canvas shadow-pop transition-transform hover:scale-105"
					>
						{activeAbove ? <ArrowUp aria-hidden className="size-4" /> : <ArrowDown aria-hidden className="size-4" />}
						Back to current line
					</button>
				</div>
			) : null}
		</div>
	);
}
