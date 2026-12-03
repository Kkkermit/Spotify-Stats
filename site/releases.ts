/**
 * The website's releases, worked out from the repository's own git history while the site builds
 * (site/vite.config.ts): every version tag is a release, and the pull requests merged since the tag
 * before it are its changes. Pure functions, shared by the build and the page.
 */

export const REPOSITORY = "https://github.com/Kkkermit/Statsify";

export interface Change {
	text: string;
	pr?: number;
}

export interface ChangeGroup {
	title: string;
	changes: Change[];
}

export interface Release {
	version: string;
	date: string;
	prerelease: boolean;
	/** The release its changes are counted from; none for the first. */
	previous?: string;
	groups: ChangeGroup[];
}

export type System = "windows" | "macos" | "linux" | "mobile" | "unknown";
export type Platform = "windows" | "macos" | "linux" | "web";

export interface Download {
	label: string;
	detail: string;
	file: string;
	url: string;
}

const VERSION_TAG = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/** Version tags, one "v1.2.0 2026-12-03T12:32:33+00:00" per line as git lists them, in that order. */
export function parseTags(output: string): { version: string; date: string }[] {
	const tags = [];
	for (const line of output.split("\n")) {
		const [tag = "", date = ""] = line.trim().split(" ");
		const version = VERSION_TAG.exec(tag)?.[1];
		if (version && !Number.isNaN(Date.parse(date))) tags.push({ version, date: new Date(date).toISOString() });
	}
	return tags;
}

const COMMIT = /^(\w+)(?:\(([^)]*)\))?!?:\s*(.+)$/;
const GROUPS = ["New features", "Bug fixes", "Performance", "Documentation", "Dependencies", "Other changes"];

function groupOf(type: string, scope: string): string | undefined {
	if (type === "chore" && scope === "release") return undefined;
	if (type === "feat") return "New features";
	if (type === "fix") return "Bug fixes";
	if (type === "perf") return "Performance";
	if (type === "docs") return "Documentation";
	if (scope.startsWith("deps")) return "Dependencies";
	return "Other changes";
}

/**
 * A change's title as people read it: without the commit type or a version the release's pull
 * request repeats ("feat: Statsify 1.2.0: faster CI" is "Faster CI").
 */
export function tidyTitle(title: string): string {
	const text = title.replace(/^Statsify \d+\.\d+\.\d+(-[\w.]+)?:\s*/i, "").trim();
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Commit subjects ("fix(deps): move to Tauri 2.13 (#20)") grouped like GitHub's release notes,
 * by their Conventional Commits type. Version bumps (`chore(release)`) are left out.
 */
export function groupChanges(subjects: string[]): ChangeGroup[] {
	const groups = new Map<string, Change[]>();
	for (const subject of subjects) {
		const pr = /\s*\(#(\d+)\)$/.exec(subject);
		const title = pr ? subject.slice(0, pr.index) : subject;
		const commit = COMMIT.exec(title);
		const group = commit ? groupOf(commit[1].toLowerCase(), commit[2]?.toLowerCase() ?? "") : "Other changes";
		const text = tidyTitle(commit ? commit[3] : title);
		if (!group || !text) continue;
		const change: Change = pr ? { text, pr: Number(pr[1]) } : { text };
		groups.set(group, [...(groups.get(group) ?? []), change]);
	}
	return GROUPS.filter((title) => groups.has(title)).map((title) => ({ title, changes: groups.get(title) ?? [] }));
}

/** The release people should download: the newest that isn't a pre-release. */
export function latestRelease(releases: Release[]): Release | undefined {
	return releases.find((r) => !r.prerelease);
}

export const releaseUrl = (version: string) => `${REPOSITORY}/releases/tag/v${version}`;
export const compareUrl = (from: string, to: string) => `${REPOSITORY}/compare/v${from}...v${to}`;
export const pullUrl = (pr: number) => `${REPOSITORY}/pull/${pr}`;
const fileUrl = (version: string, file: string) => `${REPOSITORY}/releases/download/v${version}/${file}`;

/**
 * Each system's files in a release, the recommended one first. The names are the ones
 * .github/workflows/release.yml gives them; keep the two in step.
 */
export function downloadsFor(release: Release): Record<Platform, Download[]> {
	const v = release.version;
	const file = (label: string, detail: string, name: string): Download => ({
		label,
		detail,
		file: name,
		url: fileUrl(v, name),
	});
	return {
		windows: [
			file("Installer", "Installs for you only, no admin needed", `Statsify_${v}_x64-setup.exe`),
			// Windows Installer only takes numeric versions, so pre-releases have no MSI.
			...(release.prerelease ? [] : [file("MSI package", "For managed installs", `Statsify_${v}_x64_en-US.msi`)]),
			file("Portable", "Runs without installing", `Statsify_${v}_x64-portable.exe`),
		],
		macos: [file("Disk image", "Apple silicon and Intel", `Statsify_${v}_universal.dmg`)],
		linux: [
			file("Debian package", "Debian, Ubuntu, Mint and others", `Statsify_${v}_amd64.deb`),
			file("AppImage", "Most other distributions", `Statsify_${v}_amd64.AppImage`),
		],
		web: [file("Web app", "To host on your own server", `Statsify_${v}_web.zip`)],
	};
}

export const checksumsUrl = (version: string) => fileUrl(version, "SHA256SUMS.txt");

/**
 * Which system the visitor is on. iPads report themselves as a Mac, so a Mac with a touch screen
 * counts as a phone or tablet: there is no Statsify for those.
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

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export const formatDate = (iso: string) => DATE.format(new Date(iso));

/** A change's text split into plain text and `code`, for rendering as text nodes. */
export function codeSpans(text: string): { text: string; code: boolean }[] {
	return text
		.split(/`([^`]+)`/)
		.map((part, i) => ({ text: part, code: i % 2 === 1 }))
		.filter((part) => part.text);
}
