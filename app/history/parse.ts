/**
 * Parsers for Spotify's "Download your data" exports.
 *
 * - Extended streaming history (Streaming_History_Audio_*.json): lifetime, per play, with
 *   skips/shuffle/platform/country.
 * - Account data (StreamingHistory_music_*.json / StreamingHistory*.json): last ~year,
 *   minute precision, no URIs.
 * Podcast/audiobook entries are counted separately and not mixed into music stats.
 */
import { unzipSync } from "fflate";
import { FLAG, type DatasetBuilder, type RawPlay, type SourceKind } from "./dataset";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;

export function normalizePlatform(raw: unknown): string | null {
	if (typeof raw !== "string" || !raw) return null;
	const p = raw.toLowerCase();
	if (p.includes("web_player") || p.includes("web player")) return "Web player";
	if (p.includes("windows")) return "Windows";
	if (p.includes("os x") || p.includes("macos") || p.includes("mac os")) return "macOS";
	if (p.includes("linux")) return "Linux";
	if (p.includes("android")) return p.includes("tv") ? "TV" : "Android";
	if (p.includes("ios") || p.includes("iphone") || p.includes("ipad")) return "iOS";
	if (p.includes("cast") || p.includes("sonos") || p.includes("speaker") || p.includes("echo") || p.includes("alexa") || p.includes("google_home")) return "Speaker / Cast";
	if (p.includes("tv") || p.includes("tizen") || p.includes("webos") || p.includes("roku")) return "TV";
	if (p.includes("playstation") || p.includes("xbox") || p.includes("ps4") || p.includes("ps5")) return "Console";
	if (p.includes("car") || p.includes("tesla") || p.includes("carplay") || p.includes("android auto")) return "Car";
	if (p.includes("watch") || p.includes("wear")) return "Watch";
	return "Other";
}

export type ExportKind = "extended" | "account" | "unknown";

export function detectKind(records: unknown): ExportKind {
	if (!Array.isArray(records) || records.length === 0) return "unknown";
	const sample = records.find((r) => r && typeof r === "object") as Raw;
	if (!sample) return "unknown";
	if ("ts" in sample && "ms_played" in sample) return "extended";
	if ("endTime" in sample && "msPlayed" in sample) return "account";
	return "unknown";
}

/** Account-data timestamps are "YYYY-MM-DD HH:mm" in UTC. */
export function parseAccountTime(s: string): number {
	return Date.parse(`${s.replace(" ", "T")}:00Z`);
}

export interface FileResult {
	name: string;
	kind: ExportKind;
	added: number;
	duplicates: number;
	podcasts: number;
	ignored: number;
}

export function ingestRecords(name: string, records: unknown, builder: DatasetBuilder): FileResult {
	const kind = detectKind(records);
	const result: FileResult = { name, kind, added: 0, duplicates: 0, podcasts: 0, ignored: 0 };
	if (kind === "unknown" || !Array.isArray(records)) return result;
	const before = { added: builder.added, dup: builder.duplicates };

	for (const r of records as Raw[]) {
		if (!r || typeof r !== "object") {
			result.ignored++;
			continue;
		}
		if (kind === "extended") {
			const ms = Number(r.ms_played) || 0;
			if (!r.master_metadata_track_name) {
				if (r.episode_name || r.audiobook_title || r.spotify_episode_uri) {
					builder.addPodcast(ms);
					result.podcasts++;
				} else result.ignored++;
				continue;
			}
			let flags = 0;
			if (r.skipped === true || r.reason_end === "fwdbtn") flags |= FLAG.skipped;
			if (r.shuffle === true) flags |= FLAG.shuffle;
			if (r.offline === true) flags |= FLAG.offline;
			if (r.incognito_mode === true) flags |= FLAG.incognito;
			if (r.reason_end === "trackdone") flags |= FLAG.completed;
			const play: RawPlay = {
				ts: Date.parse(r.ts),
				ms,
				track: String(r.master_metadata_track_name),
				artist: String(r.master_metadata_album_artist_name ?? "Unknown artist"),
				album: String(r.master_metadata_album_album_name ?? "Unknown album"),
				uri: typeof r.spotify_track_uri === "string" ? r.spotify_track_uri : null,
				flags,
				platform: normalizePlatform(r.platform),
				country: typeof r.conn_country === "string" && r.conn_country !== "ZZ" ? r.conn_country : null,
			};
			builder.add(play);
		} else {
			const ms = Number(r.msPlayed) || 0;
			if (r.podcastName || r.episodeName) {
				builder.addPodcast(ms);
				result.podcasts++;
				continue;
			}
			if (!r.trackName) {
				result.ignored++;
				continue;
			}
			builder.add({
				ts: parseAccountTime(String(r.endTime)),
				ms,
				track: String(r.trackName),
				artist: String(r.artistName ?? "Unknown artist"),
				album: "Unknown album",
				uri: null,
				flags: 0,
				platform: null,
				country: null,
			});
		}
	}
	result.added = builder.added - before.added;
	result.duplicates = builder.duplicates - before.dup;
	return result;
}

/** Which files inside an export are worth reading. */
export function isHistoryFile(name: string): boolean {
	const base = name.split("/").pop() ?? name;
	if (!base.toLowerCase().endsWith(".json")) return false;
	return /^(Streaming_History_Audio|StreamingHistory|endsong)/i.test(base) && !/video/i.test(base);
}

/** List a zip's entries without decompressing them. */
export function zipEntries(data: Uint8Array): string[] {
	const names: string[] = [];
	unzipSync(data, {
		filter: (file) => {
			names.push(file.name);
			return false;
		},
	});
	return names;
}

/** Decompress a single entry (keeps peak memory to one file at a time). */
export function readZipEntry(data: Uint8Array, name: string): Uint8Array | undefined {
	return unzipSync(data, { filter: (file) => file.name === name })[name];
}

export function kindLabel(kind: SourceKind | ExportKind): string {
	switch (kind) {
		case "extended":
			return "Extended streaming history";
		case "account":
			return "Account data (last year)";
		case "api":
			return "Tracked by this app";
		case "demo":
			return "Sample data";
		default:
			return "Unrecognised file";
	}
}
