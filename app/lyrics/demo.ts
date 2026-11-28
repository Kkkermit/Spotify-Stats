/**
 * Lyrics for demo mode. The demo's songs are made up, so are their lyrics: original lines,
 * arranged into verses and choruses and timed to each track's length. Nothing is fetched.
 *
 * Every lyrics state appears somewhere in the demo: word-synced (including the song the demo
 * starts on), line-synced, plain-only, instrumental and missing. Loaded only in demo mode.
 */
import { demoCatalog } from "../spotify/demo/data";
import type { Track } from "../spotify/types";
import type { LyricsRecord } from "./types";

const VERSES = [
	"Streetlights hum a quiet tune",
	"I trace your name across the glass",
	"We were running out of night",
	"Every signal pulls me back home",
	"Paper boats on a silver tide",
	"The radio is playing something slow",
	"Counting headlights on the old highway",
	"Your laughter echoes down the hall",
	"We left the porch light burning bright",
	"Summer rain on a tin roof",
	"I kept the photo that you gave me",
	"Static dancing on the screen",
	"Chasing comets past the county line",
	"The city sleeps but we stay awake",
	"Coffee cold and the morning blue",
	"Footsteps fading in the snow",
	"Maps unfolding on the dashboard",
	"Whispers carried on the evening wind",
	"Neon flickers in a puddle",
	"We built a castle out of cardboard",
];

const CHORUSES = [
	["So hold on, hold on to the light", "We're glowing like a satellite"],
	["Turn it up and let it ring", "Every heartbeat learns to sing"],
	["Oh, we never fade away", "Dancing into yesterday"],
	["Don't let the music stop tonight", "All my heart in overtime"],
	["Run with me through the open door", "Like we've never run before"],
];

function hash(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	return h >>> 0;
}

function rng(seed: number): () => number {
	let a = seed || 1;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const stamp = (ms: number, angle = false) => {
	const t = Math.max(0, Math.round(ms / 10));
	const s = `${String(Math.floor(t / 6000)).padStart(2, "0")}:${String(Math.floor(t / 100) % 60).padStart(2, "0")}.${String(t % 100).padStart(2, "0")}`;
	return angle ? `<${s}>` : `[${s}]`;
};

export type DemoLyricsKind = "word" | "line" | "plain" | "instrumental" | "missing";

export function demoLyricsKind(track: Pick<Track, "id" | "name">): DemoLyricsKind {
	// The demo starts on this song, so it shows lyrics at their best.
	if (track.id && track.id === demoCatalog().top.short_term.tracks[0]) return "word";
	const n = hash(track.id || track.name) % 12;
	return n === 0 ? "instrumental" : n === 1 ? "missing" : n === 2 ? "plain" : n % 2 ? "word" : "line";
}

export function demoLyrics(track: Pick<Track, "id" | "name" | "durationMs">): LyricsRecord | null {
	const kind = demoLyricsKind(track);
	const base: LyricsRecord = { id: null, instrumental: false, plainLyrics: null, syncedLyrics: null, lyricsfile: null, source: "demo" };
	if (kind === "missing") return null;
	if (kind === "instrumental") return { ...base, instrumental: true };

	const rand = rng(hash(track.id || track.name));
	const pickVerse = () => VERSES[Math.floor(rand() * VERSES.length)];
	const chorus = CHORUSES[Math.floor(rand() * CHORUSES.length)];
	const verse = (n: number) => Array.from({ length: n }, pickVerse);
	const sections = [verse(4), [...chorus, ...chorus], verse(4), [...chorus, ...chorus], verse(2), [...chorus, ...chorus]];

	const duration = Math.max(60_000, track.durationMs || 200_000);
	const spacing = 3_400 + Math.floor(rand() * 1_200);
	let t = 5_000 + Math.floor(rand() * 5_000);
	const lrc: string[] = [];
	const plain: string[] = [];
	for (const [s, lines] of sections.entries()) {
		if (s > 0) {
			// An instrumental break after the second chorus, short pauses elsewhere.
			t += s === 4 ? 12_000 : 1_500;
			plain.push("");
		}
		for (const line of lines) {
			if (t > duration - 6_000) break;
			plain.push(line);
			if (kind === "word") {
				const words = line.split(" ");
				const sung = spacing * 0.8;
				const total = words.reduce((n, w) => n + w.length + 2, 0);
				let acc = 0;
				const parts = words.map((w, i) => {
					const at = t + (sung * acc) / total;
					acc += w.length + 2;
					return `${stamp(at, true)}${w}${i < words.length - 1 ? " " : ""}`;
				});
				lrc.push(`${stamp(t)}${parts.join("")}${stamp(t + sung, true)}`);
			} else {
				lrc.push(`${stamp(t)}${line}`);
			}
			t += spacing;
		}
	}
	const plainLyrics = plain.join("\n").trim();
	return kind === "plain" ? { ...base, plainLyrics } : { ...base, plainLyrics, syncedLyrics: lrc.join("\n") };
}
