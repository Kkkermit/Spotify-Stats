/**
 * Release data for the website: validating the snapshot the Pages workflow saves
 * (scripts/site-releases.mjs), picking each system's files and reading GitHub's generated release
 * notes into a list of changes. Pure functions, so they are tested without a browser.
 */

export interface Asset {
	name: string;
	size: number;
	url: string;
}

export interface Release {
	tag: string;
	name: string;
	date: string;
	url: string;
	prerelease: boolean;
	body: string;
	assets: Asset[];
}

export type System = "windows" | "macos" | "linux" | "mobile" | "unknown";
export type Platform = "windows" | "macos" | "linux" | "web";

export interface Download {
	label: string;
	detail: string;
	asset: Asset;
	recommended?: boolean;
}

const GITHUB = /^https:\/\/github\.com\//;

function isAsset(value: unknown): value is Asset {
	const a = value as Asset;
	return (
		typeof a === "object" &&
		a !== null &&
		typeof a.name === "string" &&
		typeof a.size === "number" &&
		Number.isFinite(a.size) &&
		a.size >= 0 &&
		typeof a.url === "string" &&
		GITHUB.test(a.url)
	);
}

/** Keeps only well-formed releases with GitHub links, newest first. Anything else is dropped. */
export function readReleases(raw: unknown): Release[] {
	if (!Array.isArray(raw)) return [];
	const releases: Release[] = [];
	for (const item of raw as Partial<Release>[]) {
		if (typeof item !== "object" || item === null) continue;
		const { tag, name, date, url, prerelease, body, assets } = item;
		if (typeof tag !== "string" || !/^v\d+\.\d+\.\d+/.test(tag)) continue;
		if (typeof url !== "string" || !GITHUB.test(url)) continue;
		if (typeof date !== "string" || Number.isNaN(Date.parse(date))) continue;
		releases.push({
			tag,
			name: typeof name === "string" && name.trim() ? name.trim() : `Statsify ${tag.slice(1)}`,
			date,
			url,
			prerelease: prerelease === true,
			body: typeof body === "string" ? body : "",
			assets: Array.isArray(assets) ? assets.filter(isAsset) : [],
		});
	}
	return releases.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

/** The release people should download: the newest that isn't a pre-release. */
export function latestRelease(releases: Release[]): Release | undefined {
	return releases.find((r) => !r.prerelease);
}

/** The version a release tag names, without the "v". */
export function versionOf(release: Release): string {
	return release.tag.replace(/^v/, "");
}

const FILES: { platform: Platform; test: RegExp; label: string; detail: string; recommended?: boolean }[] = [
	{
		platform: "windows",
		test: /_x64-setup\.exe$/,
		label: "Installer",
		detail: "Installs for you only, no admin needed",
		recommended: true,
	},
	{ platform: "windows", test: /\.msi$/, label: "MSI package", detail: "For managed installs" },
	{ platform: "windows", test: /-portable\.exe$/, label: "Portable", detail: "Runs without installing" },
	{
		platform: "macos",
		test: /_universal\.dmg$/,
		label: "Disk image",
		detail: "Apple silicon and Intel",
		recommended: true,
	},
	{
		platform: "linux",
		test: /\.deb$/,
		label: "Debian package",
		detail: "Debian, Ubuntu, Mint and others",
		recommended: true,
	},
	{ platform: "linux", test: /\.AppImage$/, label: "AppImage", detail: "Most other distributions" },
	{ platform: "web", test: /_web\.zip$/, label: "Web app", detail: "To host on your own server", recommended: true },
];

/** Each system's files in a release, the recommended one first. */
export function downloadsFor(release: Release): Record<Platform, Download[]> {
	const out: Record<Platform, Download[]> = { windows: [], macos: [], linux: [], web: [] };
	for (const file of FILES) {
		const asset = release.assets.find((a) => file.test.test(a.name));
		if (asset)
			out[file.platform].push({ label: file.label, detail: file.detail, asset, recommended: file.recommended });
	}
	return out;
}

export function checksumsOf(release: Release): Asset | undefined {
	return release.assets.find((a) => a.name === "SHA256SUMS.txt");
}

/**
 * Which system the visitor is on, from the browser. iPads report themselves as a Mac, so a Mac
 * with a touch screen counts as a phone or tablet: there is no Statsify for those.
 */
export function detectSystem(userAgent: string, platform = "", touchPoints = 0): System {
	const ua = `${platform} ${userAgent}`.toLowerCase();
	if (/android|iphone|ipad|ipod|mobile/.test(ua)) return "mobile";
	if (/mac/.test(ua)) return touchPoints > 1 ? "mobile" : "macos";
	if (/win/.test(ua)) return "windows";
	if (/cros/.test(ua)) return "unknown";
	if (/linux|x11|bsd/.test(ua)) return "linux";
	return "unknown";
}

export function formatSize(bytes: number): string {
	if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
	if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
	return `${bytes} bytes`;
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function formatDate(iso: string): string {
	return DATE.format(new Date(iso));
}

export interface Change {
	text: string;
	pr?: { number: number; url: string };
}

export interface ChangeGroup {
	title: string;
	changes: Change[];
}

export interface Notes {
	groups: ChangeGroup[];
	compareUrl?: string;
}

/** Sections of a release body that aren't changes: the download table, first-time contributors. */
const SKIPPED = /^(download|new contributors)$/i;
const CHANGE =
	/^(.*?)(?:\s+by\s+@[\w-]+(?:\[bot\])?)?(?:\s+in\s+(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)))?\s*$/;

/**
 * A change's title as people read it: without the commit type ("feat(lyrics):") or the version
 * a release pull request repeats ("Statsify 1.2.0:"), which the page already shows.
 */
export function tidyTitle(title: string): string {
	const text = title
		.replace(/^(feat|fix|perf|refactor|test|docs|chore|ci|build|style|revert|deps)(\([^)]*\))?!?:\s*/i, "")
		.replace(/^Statsify \d+\.\d+\.\d+(-[\w.]+)?:\s*/i, "")
		.trim();
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Reads GitHub's generated release notes ("## What's Changed", a "###" heading per label, one
 * "* title by @someone in <pull request>" line per change, then "**Full Changelog**: <link>").
 * Hand-written notes work too: every list item is a change under the heading above it.
 */
export function parseNotes(body: string): Notes {
	const groups: ChangeGroup[] = [];
	let compareUrl: string | undefined;
	let current: ChangeGroup | undefined;
	let skipping = false;
	let inComment = false;
	for (const raw of body.split(/\r?\n/)) {
		const line = raw.trim();
		// Lines in HTML comments (GitHub adds one naming the notes' configuration) are left out
		// whole. Nothing here is ever HTML: the page renders every part as text.
		if (inComment) {
			inComment = !line.includes("-->");
			continue;
		}
		if (line.startsWith("<!--")) {
			inComment = !line.includes("-->");
			continue;
		}
		const heading = /^(#{1,4})\s+(.+)$/.exec(line);
		if (heading) {
			const title = heading[2].replace(/[*_`]/g, "").trim();
			if (heading[1].length <= 2) {
				skipping = SKIPPED.test(title);
				current = undefined;
				if (/^what.s changed$/i.test(title)) continue;
			}
			if (skipping) continue;
			current = { title, changes: [] };
			groups.push(current);
			continue;
		}
		const full = /full changelog\**:?\s*(https:\/\/github\.com\/\S+)/i.exec(line);
		if (full) {
			compareUrl = full[1];
			continue;
		}
		if (skipping) continue;
		const item = /^[*-]\s+(.+)$/.exec(line);
		if (!item) continue;
		const match = CHANGE.exec(item[1]);
		const text = tidyTitle(match?.[1] ?? item[1]);
		if (!text) continue;
		if (!current) {
			current = { title: "Changes", changes: [] };
			groups.push(current);
		}
		const change: Change = { text };
		if (match?.[2] && match[3]) change.pr = { number: Number(match[3]), url: match[2] };
		current.changes.push(change);
	}
	return { groups: groups.filter((g) => g.changes.length > 0), compareUrl };
}

export type Inline =
	| { kind: "text"; text: string }
	| { kind: "code"; text: string }
	| { kind: "strong"; text: string }
	| { kind: "link"; text: string; url: string };

/** Splits a change's text into plain text, `code`, **bold** and https links, for rendering as text nodes. */
export function inline(text: string): Inline[] {
	const out: Inline[] = [];
	const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)|(https:\/\/[^\s)]+)/g;
	let last = 0;
	for (const m of text.matchAll(pattern)) {
		if (m.index > last) out.push({ kind: "text", text: text.slice(last, m.index) });
		if (m[1] !== undefined) out.push({ kind: "code", text: m[1] });
		else if (m[2] !== undefined) out.push({ kind: "strong", text: m[2] });
		else if (m[3] !== undefined) out.push({ kind: "link", text: m[3], url: m[4] });
		else out.push({ kind: "link", text: m[5], url: m[5] });
		last = m.index + m[0].length;
	}
	if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
	return out;
}
