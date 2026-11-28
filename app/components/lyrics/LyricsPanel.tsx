import { AudioLines, CircleAlert, ExternalLink, MicVocal, Minus, Plus, Podcast, RefreshCw, SearchX } from "lucide-react";
import { useCallback } from "react";
import { cn } from "../../lib/cn";
import { openExternal } from "../../lib/platform";
import { LRCLIB_URL, LyricsError } from "../../lyrics/lrclib";
import type { useLyrics } from "../../lyrics/useLyrics";
import { usePlayer } from "../../player/store";
import { LYRICS_OFFSET_LIMIT_MS, useSettings } from "../../settings/store";
import { useAuth } from "../../spotify/auth";
import type { Track } from "../../spotify/types";
import { Button } from "../ui/Button";
import { Skeleton } from "../ui/Feedback";
import { SyncedLyrics } from "./SyncedLyrics";

export type LyricsState = ReturnType<typeof useLyrics>;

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

function Message({ icon, title, children, action, variant, alert }: { icon: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode; variant: "full" | "card"; alert?: boolean }) {
	const full = variant === "full";
	return (
		<div role={alert ? "alert" : undefined} className={cn("flex flex-col items-center text-center", full ? "justify-center gap-3 px-6 py-16 sm:min-h-full" : "gap-2 py-6")}>
			<div aria-hidden className={cn("grid place-items-center rounded-2xl", alert ? "bg-danger/10 text-danger" : "bg-surface-2 text-accent-text", full ? "mb-1 size-14 [&_svg]:size-7" : "size-10 [&_svg]:size-5")}>
				{icon}
			</div>
			<h2 className={cn("font-bold text-fg", full ? "text-xl" : "text-base")}>{title}</h2>
			{children ? <div className={cn("max-w-md leading-relaxed text-muted", full ? "text-sm" : "text-sm")}>{children}</div> : null}
			{action ? <div className={cn("pointer-events-auto flex flex-wrap justify-center gap-2", full ? "mt-3" : "mt-1")}>{action}</div> : null}
		</div>
	);
}

/** Lyrics for a track, in every state: off, loading, error, missing, instrumental, plain, synced. */
export function LyricsPanel({ track, state, variant, className }: { track: Track | null; state: LyricsState; variant: "full" | "card"; className?: string }) {
	const { status, lyrics, error, retry } = state;
	const turnOn = useSettings((s) => s.set);
	const seekTo = usePlayer((s) => s.seek);
	const canSeek = usePlayer((s) => !s.state?.actions.disallows.seeking);
	const onSeek = useCallback((ms: number) => void seekTo(Math.max(0, Math.round(ms))), [seekTo]);
	const demo = useAuth((s) => s.status === "demo");
	const full = variant === "full";

	let body: React.ReactNode;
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
				onSeek={canSeek ? onSeek : undefined}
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

/** "Word-synced", "Synced" or "Not synced", for the lyrics header. */
export function LyricsBadge({ state }: { state: LyricsState }) {
	const l = state.lyrics;
	if (state.status !== "ready" || !l || (l.kind !== "synced" && l.kind !== "plain")) return null;
	const label = l.kind === "plain" ? "Not synced" : l.wordSynced ? "Word-synced" : "Synced";
	return (
		<span className={cn("inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold", l.kind === "synced" ? "bg-accent-soft text-accent-text" : "bg-surface-2 text-muted")}>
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

/** Nudge lyric timing when Spotify's reported position runs a little early or late. */
export function LyricsTiming({ className }: { className?: string }) {
	const offset = useSettings((s) => s.lyricsOffsetMs);
	const set = useSettings((s) => s.set);
	const change = (delta: number) => set("lyricsOffsetMs", Math.max(-LYRICS_OFFSET_LIMIT_MS, Math.min(LYRICS_OFFSET_LIMIT_MS, Math.round((offset + delta) / 100) * 100)));
	const seconds = Math.abs(offset / 1000).toFixed(1);
	const label = offset === 0 ? "In time" : offset > 0 ? `${seconds} s sooner` : `${seconds} s later`;
	return (
		<div role="group" aria-label="Lyrics timing" className={cn("inline-flex h-9 items-center rounded-full border border-line bg-surface-2/70 text-sm", className)}>
			<button
				type="button"
				aria-label="Show lyrics later"
				title="Lyrics running ahead of the song? Show them 0.1 s later"
				disabled={offset <= -LYRICS_OFFSET_LIMIT_MS}
				onClick={() => change(-100)}
				className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface-3 hover:text-fg disabled:opacity-40"
			>
				<Minus aria-hidden className="size-4" />
			</button>
			<button
				type="button"
				onClick={() => set("lyricsOffsetMs", 0)}
				disabled={offset === 0}
				title={offset === 0 ? "Lyrics timing" : "Reset lyrics timing"}
				aria-label={offset === 0 ? "Lyrics timing: in time" : `Lyrics timing: ${label}. Reset`}
				className="min-w-[5.5rem] px-1 text-center font-semibold text-fg tabular-nums disabled:cursor-default"
			>
				<span aria-live="polite">{label}</span>
			</button>
			<button
				type="button"
				aria-label="Show lyrics sooner"
				title="Lyrics lagging behind the song? Show them 0.1 s sooner"
				disabled={offset >= LYRICS_OFFSET_LIMIT_MS}
				onClick={() => change(100)}
				className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface-3 hover:text-fg disabled:opacity-40"
			>
				<Plus aria-hidden className="size-4" />
			</button>
		</div>
	);
}
