export const LIMITS = {
	/** Longest lyrics text we will parse (real songs are a few KB). */
	chars: 200_000,
	/** Longest Lyricsfile: YAML with a timestamp per word runs far longer than the lyrics. */
	lyricsfileChars: 500_000,
	lines: 2_000,
	wordsPerLine: 120,
} as const;

/** Lyrics as fetched (and cached), before they are laid out against a track's duration. */
export interface LyricsRecord {
	/** LRCLIB record id, or null for demo lyrics. */
	id: number | null;
	instrumental: boolean;
	plainLyrics: string | null;
	/** LRC text: one `[mm:ss.xx]` timestamp per line. */
	syncedLyrics: string | null;
	/** LRCLIB "Lyricsfile" YAML, kept only when it carries word-level timing. */
	lyricsfile: string | null;
	source: "lrclib" | "demo";
}

/** One sung word (or syllable). Times are in ms from the start of the track. */
export interface TimedWord {
	text: string;
	/** Whitespace follows this word (false inside a word split into syllables, or in CJK text). */
	space: boolean;
	start: number;
	end: number;
}

export interface TimedLine {
	kind: "line";
	start: number;
	/** When the last word finishes. The line stays current until the next item starts. */
	end: number;
	text: string;
	/** A second line sharing this timestamp, usually a translation. */
	sub: string | null;
	words: TimedWord[];
}

/** An instrumental stretch long enough to show a "• • •" placeholder. */
export interface TimedGap {
	kind: "gap";
	start: number;
	end: number;
}

export type TimelineItem = TimedLine | TimedGap;

export type Lyrics =
	| { kind: "synced"; items: TimelineItem[]; wordSynced: boolean; source: LyricsRecord["source"] }
	| { kind: "plain"; lines: string[]; source: LyricsRecord["source"] }
	| { kind: "instrumental"; source: LyricsRecord["source"] }
	| { kind: "missing" };

/** Lyrics lines as parsed, before layout. */
export interface RawWord {
	text: string;
	space: boolean;
	start: number;
}

export interface RawLine {
	time: number;
	text: string;
	/** Real word timing, when the source has it. */
	words: RawWord[] | null;
	/** When the line ends, when the source says so. */
	end: number | null;
}
