/**
 * Turns lyrics text into a timeline the player can follow: lines, words and instrumental gaps,
 * all in milliseconds from the start of the track.
 *
 * Most synced lyrics only time each line. Words are then spread across the line in proportion
 * to their length, which is how line-synced karaoke views (Spicetify's included) animate word
 * by word. When the source has real word timing (enhanced LRC, or LRCLIB's word-synced
 * Lyricsfile) those times are used as-is.
 */
import { parseLyricsfile } from "./lyricsfile";
import { LIMITS, type Lyrics, type LyricsRecord, type RawLine, type RawWord, type TimedLine, type TimedWord, type TimelineItem } from "./types";

/** An instrumental break at least this long gets a "• • •" placeholder. */
const MIN_GAP_MS = 5_000;
/** A song that starts with this much music before the first line shows an intro placeholder. */
const MIN_INTRO_MS = 4_000;
/** How long a line stays fully lit before a following gap placeholder takes over. */
const GAP_HOLD_MS = 400;

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/y;
const META = /^\[([a-z#]+):(.*)\]$/i;
const WORD_TAG = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;

function stampMs(min: string, sec: string, frac: string | undefined): number {
	// "5" is tenths, "05" hundredths, "005" thousandths.
	const ms = frac ? Number(frac.padEnd(3, "0")) : 0;
	return Number(min) * 60_000 + Number(sec) * 1_000 + ms;
}

/** Kana, CJK ideographs and half-width katakana: written without spaces, so lit per character. */
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f]/;

/** Split text into highlightable units: words, or single characters for CJK scripts. */
export function tokenize(text: string): { text: string; space: boolean }[] {
	const out: { text: string; space: boolean }[] = [];
	const parts = text.split(/(\s+)/);
	for (let i = 0; i < parts.length; i += 2) {
		const word = parts[i];
		if (!word) continue;
		const space = i + 1 < parts.length && parts[i + 2] !== undefined && parts[i + 2] !== "";
		if (CJK.test(word)) {
			const chars = Array.from(word);
			chars.forEach((ch, j) => out.push({ text: ch, space: j === chars.length - 1 ? space : false }));
		} else {
			out.push({ text: word, space });
		}
	}
	if (out.length > LIMITS.wordsPerLine) {
		const head = out.slice(0, LIMITS.wordsPerLine - 1);
		const tail = out.slice(LIMITS.wordsPerLine - 1);
		head.push({ text: tail.map((t) => t.text + (t.space ? " " : "")).join("").trimEnd(), space: false });
		return head;
	}
	return out;
}

/** Enhanced LRC: `<mm:ss.xx>` tags inside a line time individual words. */
function enhancedWords(rest: string, lineTime: number): { words: RawWord[]; end: number | null } | null {
	WORD_TAG.lastIndex = 0;
	const tags = [...rest.matchAll(WORD_TAG)];
	if (!tags.length) return null;
	const words: RawWord[] = [];
	let end: number | null = null;
	const push = (segment: string, start: number) => {
		if (!segment.trim()) {
			// Whitespace between tags belongs to the previous word.
			if (segment && words.length) words[words.length - 1].space = true;
			return;
		}
		if (/^\s/.test(segment) && words.length) words[words.length - 1].space = true;
		words.push({ text: segment.trim(), space: /\s$/.test(segment), start });
	};
	push(rest.slice(0, tags[0].index), lineTime);
	tags.forEach((tag, i) => {
		const start = stampMs(tag[1], tag[2], tag[3]);
		const from = tag.index + tag[0].length;
		const segment = rest.slice(from, i + 1 < tags.length ? tags[i + 1].index : undefined);
		if (!segment.trim() && i === tags.length - 1) end = start;
		else push(segment, start);
	});
	if (!words.length) return null;
	words[words.length - 1].space = false;
	return { words, end };
}

/** Parse LRC text. Lines are returned sorted by time; blank timed lines mark breaks. */
export function parseLrc(input: string): RawLine[] {
	const text = input.slice(0, LIMITS.chars).replace(/^\uFEFF/, "");
	let offset = 0;
	const out: RawLine[] = [];
	for (const rawLine of text.split(/\r\n|\r|\n/)) {
		const line = rawLine.trim();
		if (!line) continue;
		const times: number[] = [];
		let pos = 0;
		for (;;) {
			STAMP.lastIndex = pos;
			const m = STAMP.exec(line);
			if (!m) break;
			times.push(stampMs(m[1], m[2], m[3]));
			pos = STAMP.lastIndex;
			while (line[pos] === " " && line[pos + 1] === "[") pos++;
		}
		if (!times.length) {
			const meta = META.exec(line);
			// [offset:+500] means "show lyrics 500 ms sooner".
			if (meta && meta[1].toLowerCase() === "offset") {
				const n = Number(meta[2].trim());
				if (Number.isFinite(n) && Math.abs(n) < 600_000) offset = n;
			}
			continue;
		}
		const rest = line.slice(pos);
		const enhanced = enhancedWords(rest, times[0]);
		const plain = enhanced ? enhanced.words.map((w) => w.text + (w.space ? " " : "")).join("").trim() : rest.trim();
		// Word times are absolute, so they only fit a line that is sung once.
		const words = times.length === 1 ? (enhanced?.words ?? null) : null;
		for (const time of times) out.push({ time, text: plain, words, end: words ? (enhanced?.end ?? null) : null });
		if (out.length >= LIMITS.lines) break;
	}
	const shift = (ms: number) => Math.max(0, ms - offset);
	return out
		.map((l) => ({ ...l, time: shift(l.time), end: l.end === null ? null : shift(l.end), words: l.words?.map((w) => ({ ...w, start: shift(w.start) })) ?? null }))
		.sort((a, b) => a.time - b.time);
}

const letters = (word: string) => word.replace(/[^\p{L}\p{N}]/gu, "").length || 1;

/** Rough singing time for a line: a little per word plus a little per letter. */
function estimateSungMs(tokens: { text: string }[]): number {
	const chars = tokens.reduce((n, t) => n + letters(t.text), 0);
	return Math.min(9_000, Math.max(800, tokens.length * 300 + chars * 35));
}

function interpolatedLine(text: string, start: number, gap: number): { words: TimedWord[]; end: number } {
	const tokens = tokenize(text);
	// Use the time until the next line (minus a breath), unless that is far longer than the
	// line could take to sing, as before an instrumental break.
	const duration = Math.max(0, Math.min(gap * 0.9, Math.max(estimateSungMs(tokens) * 2, 3_500)));
	const weights = tokens.map((t) => letters(t.text) + 2);
	const total = weights.reduce((a, b) => a + b, 0) || 1;
	let acc = 0;
	const words = tokens.map((t, i) => {
		const wStart = start + (duration * acc) / total;
		acc += weights[i];
		return { text: t.text, space: t.space, start: Math.round(wStart), end: Math.round(start + (duration * acc) / total) };
	});
	return { words, end: Math.round(start + duration) };
}

/** A line with real word timing: each word lasts until the next one starts. */
function timedLine(raw: RawLine, words: RawWord[], next: number): { words: TimedWord[]; end: number; start: number } {
	const last = words[words.length - 1];
	const lastStart = last.start;
	// No end time given: the last word lasts about as long as it takes to sing.
	const fallbackEnd = Math.min(next, lastStart + Math.min(2_000, Math.max(350, letters(last.text) * 80 + 250)));
	const end = raw.end !== null && raw.end > lastStart ? Math.min(raw.end, Math.max(next, lastStart)) : fallbackEnd;
	return {
		start: Math.min(raw.time, words[0].start),
		end: Math.max(end, lastStart),
		words: words.map((w, i) => ({ text: w.text, space: w.space, start: w.start, end: i + 1 < words.length ? words[i + 1].start : Math.max(end, w.start) })),
	};
}

/** Lay raw lines out on the track: word times, line ends and instrumental gaps. */
export function buildTimeline(raw: RawLine[], durationMs: number): TimelineItem[] {
	const lines = raw.slice(0, LIMITS.lines);
	const items: TimelineItem[] = [];
	const textual: TimedLine[] = [];
	for (let i = 0; i < lines.length; i++) {
		const r = lines[i];
		if (!r.text) continue;
		const prev = textual[textual.length - 1];
		// A second line with the same timestamp (usually a translation) is shown under the first.
		if (prev && r.time === prev.start) {
			prev.sub = prev.sub ? `${prev.sub}\n${r.text}` : r.text;
			continue;
		}
		let j = i + 1;
		while (j < lines.length && lines[j].time === r.time) j++;
		const next = j < lines.length ? lines[j].time : durationMs > r.time ? durationMs : r.time + 8_000;
		const laid = r.words?.length ? timedLine(r, r.words, next) : { start: r.time, ...interpolatedLine(r.text, r.time, next - r.time) };
		textual.push({ kind: "line", start: laid.start, end: laid.end, text: r.text, sub: null, words: laid.words });
	}
	if (!textual.length) return items;
	if (textual[0].start >= MIN_INTRO_MS) items.push({ kind: "gap", start: 0, end: textual[0].start });
	textual.forEach((line, i) => {
		items.push(line);
		const next = textual[i + 1];
		if (next && next.start - line.end >= MIN_GAP_MS) items.push({ kind: "gap", start: line.end + GAP_HOLD_MS, end: next.start });
	});
	return items;
}

/** Index of the item playing at `ms` (the last one that has started), or -1 before the first. */
export function activeIndex(items: TimelineItem[], ms: number): number {
	let lo = 0;
	let hi = items.length - 1;
	let found = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (items[mid].start <= ms) {
			found = mid;
			lo = mid + 1;
		} else hi = mid - 1;
	}
	return found;
}

/** 0 before a word or gap starts, 1 once it has finished. */
export function progressOf(span: { start: number; end: number }, ms: number): number {
	if (ms <= span.start) return 0;
	if (ms >= span.end) return 1;
	return (ms - span.start) / (span.end - span.start);
}

/** Plain lyrics as trimmed lines, with runs of blank lines collapsed to one stanza break. */
export function plainLines(text: string): string[] {
	const lines = text
		.slice(0, LIMITS.chars)
		.replace(/^\uFEFF/, "")
		.split(/\r\n|\r|\n/)
		.map((l) => l.trim());
	const out: string[] = [];
	for (const l of lines) {
		if (!l && (!out.length || !out[out.length - 1])) continue;
		out.push(l);
		if (out.length >= LIMITS.lines) break;
	}
	while (out.length && !out[out.length - 1]) out.pop();
	return out;
}

export function buildLyrics(record: LyricsRecord | null, durationMs: number): Lyrics {
	if (!record) return { kind: "missing" };
	if (record.lyricsfile) {
		const raw = parseLyricsfile(record.lyricsfile);
		const items = raw ? buildTimeline(raw, durationMs) : [];
		if (items.length) return { kind: "synced", items, wordSynced: true, source: record.source };
	}
	if (record.syncedLyrics) {
		const raw = parseLrc(record.syncedLyrics);
		const items = buildTimeline(raw, durationMs);
		if (items.length) return { kind: "synced", items, wordSynced: raw.some((l) => l.words?.length), source: record.source };
	}
	const plain = record.plainLyrics ? plainLines(record.plainLyrics) : [];
	if (plain.length) return { kind: "plain", lines: plain, source: record.source };
	if (record.instrumental) return { kind: "instrumental", source: record.source };
	return { kind: "missing" };
}
