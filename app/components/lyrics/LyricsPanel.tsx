import { AudioLines, CircleAlert, ExternalLink, MicVocal, Minus, Plus, Podcast, RefreshCw, SearchX } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { openExternal } from "../../lib/platform";
import { LRCLIB_URL, LyricsError } from "../../lyrics/lrclib";
import type { useLyrics } from "../../lyrics/useLyrics";
import { usePlayer } from "../../player/store";
import { LYRICS_OFFSET_LIMIT_MS, useSettings } from "../../settings/store";
import { useSongOffset } from "../../lyrics/offsets";
import { useAuth } from "../../spotify/auth";
import type { Track } from "../../spotify/types";
import { Button } from "../ui/Button";
import { Skeleton } from "../ui/Feedback";
import { SyncedLyrics } from "./SyncedLyrics";

type LyricsState = ReturnType<typeof useLyrics>;

export const LYRICS_PRIVACY_NOTE = "Lyrics come from LRCLIB, a free community lyrics database. Looking them up sends the song's title, artist, album and length, never anything about you.";

const WIDTHS = ["w-3/4", "w-1/2", "w-5/6", "w-2/3", "w-3/5", "w-4/5", "w-1/2", "w-2/3"];

export function LyricsSkeleton({ variant }: { variant: "full" | "card" }) {
	const full = variant === "full";
	return (
		<div role="status" aria-label="Loading lyrics" className={cn("mx-auto w-full", full ? "max-w-[min(100%,72rem)] space-y-5 px-4 pt-[18vh] sm:px-6 lg:px-10" : "space-y-3 py-2")}>
			{(full ? WIDTHS : WIDTHS.slice(0, 4)).map((w, i) => (
				<Skeleton key={i} className={cn(w, full ? "h-9 rounded-xl sm:h-11" : "h-6")} />
			))}
		</div>
	);
}

function PlainLyrics({ lines, variant }: { lines: string[]; variant: "full" | "card" }) {
	const full = variant === "full";
	const shown = full ? lines : lines.slice(0, 7);
	return (
		<div className={cn("lyrics", full ? "lyrics-scroller h-full overflow-y-auto px-4 sm:px-6 lg:px-10" : "relative")}>
			<div className={cn("mx-auto", full && "max-w-[min(100%,72rem)] pt-10 pb-24")}>
				{full ? (
					<p className="mb-6 inline-flex items-center gap-2 rounded-full bg-surface-2 px-3 py-1 text-sm text-muted">
						<AudioLines aria-hidden className="size-4 text-accent-text" />
						These lyrics aren't synced to the song.
					</p>
				) : null}
				<div className={cn("space-y-1 font-bold text-[var(--lyric-hover)]", full ? "text-2xl leading-snug sm:text-3xl" : "text-lg leading-snug")}>
					{shown.map((line, i) => (line ? <p key={i}>{line}</p> : <div key={i} aria-hidden className="h-[0.8em]" />))}
				</div>
			</div>
			{!full && lines.length > shown.length ? <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[var(--card)] to-transparent" /> : null}
		</div>
	);
}

function Message({ icon, title, children, action, variant, alert }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode; variant: "full" | "card"; alert?: boolean }) {
	const full = variant === "full";
	return (
		<div role={alert ? "alert" : undefined} className={cn("flex flex-col items-center text-center", full ? "min-h-full justify-center gap-3 px-6 py-10 sm:py-16" : "gap-2 py-6")}>
			<div aria-hidden className={cn("grid place-items-center rounded-2xl", alert ? "bg-danger/10 text-danger" : "bg-surface-2 text-accent-text", full ? "mb-1 size-14 [&_svg]:size-7" : "size-10 [&_svg]:size-5")}>
				{icon}
			</div>
			<h2 className={cn("font-bold text-fg", full ? "text-xl" : "text-base")}>{title}</h2>
			{children ? <div className="max-w-md text-sm leading-relaxed text-muted">{children}</div> : null}
			{action ? <div className={cn("pointer-events-auto flex flex-wrap justify-center gap-2", full ? "mt-3" : "mt-1")}>{action}</div> : null}
		</div>
	);
}

/** Lyrics for a track, in every state: off, loading, error, missing, instrumental, plain, synced. */
export function LyricsPanel({ track, state, variant, className }: { track: Track | null; state: LyricsState; variant: "full" | "card"; className?: string }) {
	const { status, lyrics, error, retry } = state;
	const turnOn = useSettings((s) => s.set);
	const seekTo = usePlayer((s) => s.seek);
	const onSeek = useCallback((ms: number) => void seekTo(Math.max(0, Math.round(ms))), [seekTo]);
	const demo = useAuth((s) => s.status === "demo");
	const full = variant === "full";

	let body: ReactNode;
	if (!track) body = null;
	else if (status === "off")
		body = (
			<Message
				variant={variant}
				icon={<MicVocal />}
				title="Lyrics are turned off"
				action={
					<Button size={full ? "md" : "sm"} icon={<MicVocal aria-hidden className="size-4" />} onClick={() => turnOn("lyrics", true)}>
						Turn on lyrics
					</Button>
				}
			>
				{full ? LYRICS_PRIVACY_NOTE : null}
			</Message>
		);
	else if (status === "unsupported")
		body = (
			<Message variant={variant} icon={<Podcast />} title="No lyrics for podcasts">
				Lyrics are only available for songs.
			</Message>
		);
	else if (status === "loading") body = <LyricsSkeleton variant={variant} />;
	else if (status === "error")
		body = (
			<Message
				variant={variant}
				alert
				icon={<CircleAlert />}
				title="Couldn't load the lyrics"
				action={
					<Button variant="outline" size="sm" icon={<RefreshCw aria-hidden className="size-4" />} onClick={retry}>
						Try again
					</Button>
				}
			>
				{error instanceof LyricsError ? error.message : "Something went wrong looking up the lyrics."}
			</Message>
		);
	else if (lyrics?.kind === "synced")
		body = (
			<SyncedLyrics
				items={lyrics.items}
				variant={variant}
				onSeek={onSeek}
				className={full ? "h-full" : "h-56"}
				footer={full ? <LyricsCredit source={lyrics.source} /> : null}
			/>
		);
	else if (lyrics?.kind === "plain") body = <PlainLyrics lines={lyrics.lines} variant={variant} />;
	else if (lyrics?.kind === "instrumental")
		body = (
			<Message variant={variant} icon={<AudioLines />} title="Instrumental">
				No words in this one. Enjoy the music.
			</Message>
		);
	else
		body = (
			<Message
				variant={variant}
				icon={<SearchX />}
				title="No lyrics for this song yet"
				action={
					full && !demo ? (
						<Button variant="outline" size="sm" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(LRCLIB_URL)}>
							Add them on LRCLIB
						</Button>
					) : null
				}
			>
				{!full ? null : demo ? "Not every demo song has lyrics. Skip ahead to find one that does." : "LRCLIB is built by its community, so lyrics for less-known songs can be missing."}
			</Message>
		);
	return <div className={className}>{body}</div>;
}

/**
 * A small note saying why there are no lyrics to show, and what can be done about it, for the
 * full-screen player, which shows the cover instead. Nothing while the lyrics load or when there
 * are words. The reason is a polite status, read out once without interrupting; the button sits
 * outside it, so it isn't read out with it.
 */
export function LyricsNotice({ state, className }: { state: LyricsState; className?: string }) {
	const { status, lyrics, error, retry } = state;
	const set = useSettings((s) => s.set);
	const demo = useAuth((s) => s.status === "demo");
	const action = (label: string, onClick: () => void, icon?: ReactNode) => (
		<button type="button" onClick={onClick} className="inline-flex min-h-6 items-center gap-1.5 rounded-full font-semibold text-fg underline underline-offset-2 hover:text-accent-text">
			{icon}
			{label}
		</button>
	);
	let icon: ReactNode;
	let text: string;
	let button: ReactNode = null;
	if (status === "off") {
		icon = <MicVocal />;
		text = "Lyrics are turned off.";
		button = action("Turn on lyrics", () => set("lyrics", true));
	} else if (status === "unsupported") {
		icon = <Podcast />;
		text = "No lyrics for podcasts.";
	} else if (status === "error") {
		icon = <CircleAlert />;
		text = `Couldn't load the lyrics. ${error instanceof LyricsError ? error.message : "Something went wrong looking them up."}`;
		button = action("Try again", retry, <RefreshCw aria-hidden className="size-3.5" />);
	} else if (status === "ready" && lyrics?.kind === "instrumental") {
		icon = <AudioLines />;
		text = "Instrumental: no lyrics in this one.";
	} else if (status === "ready" && lyrics?.kind === "missing") {
		icon = <SearchX />;
		text = "Lyrics aren't available for this song.";
		if (!demo) button = action("Add them on LRCLIB", () => void openExternal(LRCLIB_URL), <ExternalLink aria-hidden className="size-3.5" />);
	} else return null;
	return (
		<div className={cn("inline-flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-2xl bg-surface-2/80 px-4 py-2 text-sm", className)}>
			<p role="status" className="inline-flex items-center gap-2 text-left text-fg">
				<span aria-hidden className={cn("shrink-0 [&_svg]:size-4", status === "error" ? "text-danger" : "text-accent-text")}>
					{icon}
				</span>
				{text}
			</p>
			{button}
		</div>
	);
}

/** "Word-synced", "Synced" or "Not synced", for the lyrics header. */
export function LyricsBadge({ state, className }: { state: LyricsState; className?: string }) {
	const l = state.lyrics;
	if (state.status !== "ready" || !l || (l.kind !== "synced" && l.kind !== "plain")) return null;
	const label = l.kind === "plain" ? "Not synced" : l.wordSynced ? "Word-synced" : "Synced";
	return (
		<span className={cn("inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold whitespace-nowrap", l.kind === "synced" ? "bg-accent-soft text-accent-text" : "bg-surface-2 text-muted", className)}>
			{l.kind === "synced" ? <AudioLines aria-hidden className="size-3.5" /> : null}
			{label}
		</span>
	);
}

function LyricsCredit({ source }: { source: "lrclib" | "demo" }) {
	return (
		<p className="mt-16 text-sm text-subtle">
			{source === "demo" ? (
				"Demo lyrics, written for the sample songs."
			) : (
				<>
					Lyrics from{" "}
					<button type="button" onClick={() => void openExternal(LRCLIB_URL)} className="font-semibold text-muted underline-offset-2 hover:text-fg hover:underline">
						LRCLIB
					</button>
				</>
			)}
		</p>
	);
}

/**
 * Nudge the playing song's lyric timing, when its lyrics run a little early or late. Saved for that
 * song only, on top of the default timing for all songs in Settings.
 */
export function LyricsTiming() {
	const { ms: offset, set } = useSongOffset();
	const defaultMs = useSettings((s) => s.lyricsOffsetMs);
	const change = (delta: number) => set(offset + delta);
	const seconds = Math.abs(offset / 1000).toFixed(1);
	const label = offset === 0 ? "In time" : offset > 0 ? `${seconds} s sooner` : `${seconds} s later`;
	const onTopOf = defaultMs ? `, on top of your default (${Math.abs(defaultMs / 1000).toFixed(1)} s ${defaultMs > 0 ? "sooner" : "later"})` : "";
	return (
		<div role="group" aria-label="Lyrics timing" className="inline-flex h-9 items-center rounded-full border border-line bg-surface-2/70 text-sm">
			<button
				type="button"
				aria-label="Show lyrics later"
				data-tip="Lyrics running ahead of this song? Show them 0.1 s later"
				disabled={offset <= -LYRICS_OFFSET_LIMIT_MS}
				onClick={() => change(-100)}
				className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface-3 hover:text-fg disabled:opacity-40"
			>
				<Minus aria-hidden className="size-4" />
			</button>
			<button
				type="button"
				onClick={() => set(0)}
				disabled={offset === 0}
				data-tip={offset === 0 ? `Timing for this song${onTopOf}` : `Reset this song's timing${onTopOf}`}
				aria-label={offset === 0 ? "Lyrics timing: in time" : `Lyrics timing: ${label}. Reset`}
				className="min-w-[5.5rem] px-1 text-center font-semibold text-fg tabular-nums disabled:cursor-default"
			>
				<span aria-live="polite">{label}</span>
			</button>
			<button
				type="button"
				aria-label="Show lyrics sooner"
				data-tip="Lyrics lagging behind this song? Show them 0.1 s sooner"
				disabled={offset >= LYRICS_OFFSET_LIMIT_MS}
				onClick={() => change(100)}
				className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface-3 hover:text-fg disabled:opacity-40"
			>
				<Plus aria-hidden className="size-4" />
			</button>
		</div>
	);
}
