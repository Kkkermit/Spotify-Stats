/**
 * LRCLIB "Lyricsfile": a YAML document that can carry word-level timing.
 *
 *   lines:
 *     - text: Hello world
 *       start_ms: 1000
 *       words:
 *         - text: "Hello "      # each word carries its own trailing space
 *           start_ms: 1000
 *         - text: world
 *           start_ms: 1500
 *
 * Rather than ship a full YAML library for this, a small strict reader handles the block
 * mappings, sequences and scalars these files use. Anything outside that subset (anchors,
 * tags, flow collections, multi-line quoted strings) makes it give up, and the caller falls
 * back to the line-timed LRC that LRCLIB also provides.
 */
import { LIMITS, type RawLine, type RawWord } from "./types";

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };

class Unsupported extends Error {}

interface Line {
	indent: number;
	text: string;
	blank: boolean;
}

const MAX_DEPTH = 10;

function stripComment(text: string): string {
	const i = text.search(/(^|\s)#/);
	return (i === -1 ? text : text.slice(0, i)).trimEnd();
}

function singleQuoted(text: string): { value: string; rest: string } {
	let out = "";
	for (let i = 1; i < text.length; i++) {
		if (text[i] === "'") {
			if (text[i + 1] === "'") {
				out += "'";
				i++;
				continue;
			}
			return { value: out, rest: text.slice(i + 1) };
		}
		out += text[i];
	}
	throw new Unsupported("multi-line quoted string");
}

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", "0": "\0", '"': '"', "\\": "\\", "/": "/", " ": " ", b: "\b", f: "\f", e: "\x1b", N: "\u0085", _: "\u00a0" };

function doubleQuoted(text: string): { value: string; rest: string } {
	let out = "";
	for (let i = 1; i < text.length; i++) {
		const ch = text[i];
		if (ch === '"') return { value: out, rest: text.slice(i + 1) };
		if (ch !== "\\") {
			out += ch;
			continue;
		}
		const esc = text[++i];
		const hex = esc === "x" ? 2 : esc === "u" ? 4 : esc === "U" ? 8 : 0;
		if (hex) {
			const code = text.slice(i + 1, i + 1 + hex);
			if (!/^[0-9a-f]+$/i.test(code) || code.length !== hex) throw new Unsupported("bad escape");
			out += String.fromCodePoint(parseInt(code, 16));
			i += hex;
		} else if (esc !== undefined && esc in ESCAPES) out += ESCAPES[esc];
		else throw new Unsupported("bad escape");
	}
	throw new Unsupported("multi-line quoted string");
}

function quoted(text: string): { value: string; rest: string } {
	const q = text[0] === "'" ? singleQuoted(text) : doubleQuoted(text);
	if (stripComment(q.rest).trim()) throw new Unsupported("text after quoted string");
	return q;
}

function scalar(raw: string): YamlValue {
	const text = raw.trim();
	if (text.startsWith("'") || text.startsWith('"')) return quoted(text).value;
	if (text === "[]") return [];
	if (text === "{}") return {};
	if (/^[[{&*!|>%@`]/.test(text)) throw new Unsupported(`unsupported scalar ${text.slice(0, 10)}`);
	const plain = stripComment(text).trim();
	if (plain === "" || plain === "~" || /^null$/i.test(plain)) return null;
	if (/^true$/i.test(plain)) return true;
	if (/^false$/i.test(plain)) return false;
	if (/^[-+]?\d+$/.test(plain) || /^[-+]?(\d+\.\d*|\.\d+)([eE][-+]?\d+)?$/.test(plain)) return Number(plain);
	return plain;
}

/**
 * Split `key: value`. Returns null when the text is not a mapping entry. A plain loop rather
 * than a regex: lyrics come from a public database and a backtracking pattern could be made
 * to hang on crafted input.
 */
function splitKey(text: string): { key: string; rest: string } | null {
	if (text.startsWith("'") || text.startsWith('"')) {
		const q = text[0] === "'" ? singleQuoted(text) : doubleQuoted(text);
		const rest = q.rest.trimStart();
		return rest[0] === ":" && (rest.length === 1 || rest[1] === " ") ? { key: q.value, rest: rest.slice(1).trim() } : null;
	}
	if (!text || /[\s#'"[\]{},]/.test(text[0])) return null;
	for (let i = 1; i < text.length; i++) {
		if (text[i] === "#" && text[i - 1] === " ") return null;
		if (text[i] === ":" && (i + 1 === text.length || text[i + 1] === " ")) return { key: text.slice(0, i).trimEnd(), rest: text.slice(i + 1).trim() };
	}
	return null;
}

const isSeqItem = (text: string) => text === "-" || text.startsWith("- ");

export function parseYamlSubset(src: string): YamlValue {
	if (src.length > LIMITS.lyricsfileChars) throw new Unsupported("too large");
	const lines: Line[] = [];
	let seenContent = false;
	for (const raw of src.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
		// Indent and body by search and slice, not a regex with `.`: that stops at U+2028/U+2029,
		// which YAML 1.2 treats as ordinary text.
		const indent = raw.search(/[^ ]|$/);
		const body = raw.slice(indent).trimEnd();
		if (body.startsWith("\t")) throw new Unsupported("tab indentation");
		if (body === "---" || body.startsWith("%")) {
			if (seenContent) break; // a second document: ignore it
			continue;
		}
		if (body === "...") break;
		const blank = body === "" || body.startsWith("#");
		seenContent ||= !blank;
		lines.push({ indent, text: body, blank });
	}

	let i = 0;
	const peek = (): Line | undefined => {
		while (i < lines.length && lines[i].blank) i++;
		return lines[i];
	};

	function blockScalar(header: string, parentIndent: number): string {
		const m = /^([|>])([+-]?)\d?\s*(#.*)?$/.exec(header);
		if (!m) throw new Unsupported("bad block scalar");
		const body: string[] = [];
		let indent = -1;
		while (i < lines.length && (lines[i].blank || lines[i].indent > parentIndent)) {
			const l = lines[i++];
			if (l.blank) {
				body.push("");
				continue;
			}
			if (indent === -1) indent = l.indent;
			body.push(" ".repeat(Math.max(0, l.indent - indent)) + l.text);
		}
		while (body.length && body[body.length - 1] === "") body.pop();
		const joined = m[1] === "|" ? body.join("\n") : body.join("\n").replace(/([^\n])\n(?!\n)/g, "$1 ");
		return m[2] === "-" ? joined : `${joined}\n`;
	}

	function node(minIndent: number, depth: number): YamlValue {
		if (depth > MAX_DEPTH) throw new Unsupported("too deep");
		const l = peek();
		if (!l || l.indent < minIndent) return null;
		return isSeqItem(l.text) ? sequence(l.indent, depth) : mapping(l.indent, depth, null);
	}

	function value(rest: string, indent: number, depth: number): YamlValue {
		if (rest === "" || rest.startsWith("#")) {
			const next = peek();
			if (next && next.indent > indent) return node(indent + 1, depth + 1);
			// YAML allows a sequence at the same indentation as its key.
			if (next && next.indent === indent && isSeqItem(next.text)) return sequence(indent, depth + 1);
			return null;
		}
		if (rest[0] === "|" || rest[0] === ">") return blockScalar(rest, indent);
		return scalar(rest);
	}

	function mapping(indent: number, depth: number, first: string | null): { [key: string]: YamlValue } {
		const out: { [key: string]: YamlValue } = Object.create(null);
		const entry = (text: string) => {
			const kv = splitKey(text);
			if (!kv) throw new Unsupported(`expected "key: value", got ${text.slice(0, 20)}`);
			out[kv.key] = value(kv.rest, indent, depth);
		};
		if (first !== null) entry(first);
		for (let l = peek(); l && l.indent === indent && !isSeqItem(l.text); l = peek()) {
			i++;
			entry(l.text);
		}
		const after = peek();
		if (after && after.indent > indent) throw new Unsupported("unexpected indentation");
		return out;
	}

	function sequence(indent: number, depth: number): YamlValue[] {
		const out: YamlValue[] = [];
		for (let l = peek(); l && l.indent === indent && isSeqItem(l.text); l = peek()) {
			i++;
			const after = l.text === "-" ? "" : l.text.slice(2);
			const rest = after.trimStart();
			const itemIndent = indent + 2 + (after.length - rest.length);
			if (rest === "" || rest.startsWith("#")) out.push(node(indent + 1, depth + 1));
			else if (isSeqItem(rest)) throw new Unsupported("nested inline sequence");
			else if (splitKey(rest)) out.push(mapping(itemIndent, depth + 1, rest));
			else out.push(scalar(rest));
		}
		const after = peek();
		if (after && after.indent > indent) throw new Unsupported("unexpected indentation");
		return out;
	}

	const doc = node(0, 0);
	if (peek()) throw new Unsupported("trailing content");
	return doc;
}

const isObject = (v: YamlValue | undefined): v is { [key: string]: YamlValue } => typeof v === "object" && v !== null && !Array.isArray(v);
const ms = (v: YamlValue | undefined): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 24 * 3_600_000 ? Math.round(v) : null);

/** Words become one string by plain concatenation, so each word carries its own spacing. */
function words(list: YamlValue[], lineStart: number): RawWord[] | null {
	const out: RawWord[] = [];
	for (const w of list.slice(0, LIMITS.wordsPerLine)) {
		if (!isObject(w) || typeof w.text !== "string") return null;
		const start = ms(w.start_ms);
		if (start === null || (out.length && start < out[out.length - 1].start) || start < lineStart - 1_000) return null;
		if (!w.text.trim()) {
			if (out.length) out[out.length - 1].space = true;
			continue;
		}
		if (/^\s/.test(w.text) && out.length) out[out.length - 1].space = true;
		out.push({ text: w.text.trim(), space: /\s$/.test(w.text), start });
	}
	if (!out.length) return null;
	out[out.length - 1].space = false;
	return out;
}

/** Lines with word timing, or null when the document can't be used. */
export function parseLyricsfile(src: string): RawLine[] | null {
	let doc: YamlValue;
	try {
		doc = parseYamlSubset(src);
	} catch {
		return null;
	}
	if (!isObject(doc) || !Array.isArray(doc.lines)) return null;
	const out: RawLine[] = [];
	let anyWords = false;
	for (const line of doc.lines.slice(0, LIMITS.lines)) {
		if (!isObject(line)) return null;
		const start = ms(line.start_ms);
		if (start === null) continue;
		const timed = Array.isArray(line.words) && line.words.length ? words(line.words, start) : null;
		if (Array.isArray(line.words) && line.words.length && !timed) return null;
		const text = timed ? timed.map((w) => w.text + (w.space ? " " : "")).join("").trim() : typeof line.text === "string" ? line.text.trim() : "";
		anyWords ||= Boolean(timed);
		out.push({ time: start, text, words: timed, end: ms(line.end_ms) });
	}
	if (!anyWords || !out.some((l) => l.text)) return null;
	return out.sort((a, b) => a.time - b.time);
}
