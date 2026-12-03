import { describe, expect, it } from "vitest";
import {
	checksumsOf,
	detectSystem,
	downloadsFor,
	formatDate,
	formatSize,
	inline,
	latestRelease,
	parseNotes,
	readReleases,
	tidyTitle,
	type Release,
} from "./releases";

const asset = (name: string, size = 1000) => ({
	name,
	size,
	url: `https://github.com/Kkkermit/Statsify/releases/download/v1.2.0/${name}`,
});

const release = (tag: string, date: string, extra: Partial<Release> = {}): Release => ({
	tag,
	name: `Statsify ${tag.slice(1)}`,
	date,
	url: `https://github.com/Kkkermit/Statsify/releases/tag/${tag}`,
	prerelease: false,
	body: "",
	assets: [],
	...extra,
});

// The shape GitHub generates, with the download table release.yml puts first.
const BODY = `## Download

| System | File |
| --- | --- |
| Windows | \`Statsify_1.2.0_x64-setup.exe\` |

The installers aren't code-signed yet.

<!-- Release notes generated using configuration in .github/release.yml at abc -->

## What's Changed
### New features
* feat: Statsify 1.2.0: faster CI, open-source docs and a hardened Rust shell by @Kkkermit in https://github.com/Kkkermit/Statsify/pull/21
* feat(lyrics): word-by-word \`LRC\` timing by @someone in https://github.com/Kkkermit/Statsify/pull/30
### Dependencies
* chore(deps-dev): Bump cross-spawn from 7.0.6 to 7.1.2 by @dependabot[bot] in https://github.com/Kkkermit/Spotify-Stats/pull/18

## New Contributors
* @dependabot[bot] made their first contribution in https://github.com/Kkkermit/Spotify-Stats/pull/10

**Full Changelog**: https://github.com/Kkkermit/Statsify/compare/v1.1.1...v1.2.0`;

describe("readReleases", () => {
	it("keeps well-formed releases, newest first", () => {
		const raw = [
			release("v1.0.0", "2026-11-29T18:23:53Z"),
			release("v1.2.0", "2026-12-03T12:37:44Z", { assets: [asset("Statsify_1.2.0_universal.dmg")] }),
		];
		const out = readReleases(raw);
		expect(out.map((r) => r.tag)).toEqual(["v1.2.0", "v1.0.0"]);
		expect(out[0].assets).toHaveLength(1);
	});

	it("drops anything that isn't a release, or links away from GitHub", () => {
		const out = readReleases([
			null,
			"v1.0.0",
			{ tag: "latest", date: "2026-01-01", url: "https://github.com/x" },
			{ ...release("v1.0.0", "2026-01-01"), url: "javascript:alert(1)" },
			{ ...release("v1.1.0", "not a date") },
			{
				...release("v1.2.0", "2026-12-03T00:00:00Z"),
				assets: [asset("ok.dmg"), { name: "evil.exe", size: 1, url: "https://evil.example/evil.exe" }, { name: 5 }],
			},
		]);
		expect(out.map((r) => r.tag)).toEqual(["v1.2.0"]);
		expect(out[0].assets.map((a) => a.name)).toEqual(["ok.dmg"]);
	});

	it("returns nothing for something other than a list", () => {
		expect(readReleases({ message: "rate limited" })).toEqual([]);
		expect(readReleases(undefined)).toEqual([]);
	});

	it("names a release without a name after its version", () => {
		expect(readReleases([{ ...release("v2.0.0", "2026-12-01T00:00:00Z"), name: "  " }])[0].name).toBe("Statsify 2.0.0");
	});
});

describe("latestRelease", () => {
	it("skips pre-releases", () => {
		const releases = readReleases([
			release("v1.3.0-beta.1", "2026-12-05T00:00:00Z", { prerelease: true }),
			release("v1.2.0", "2026-12-03T00:00:00Z"),
		]);
		expect(latestRelease(releases)?.tag).toBe("v1.2.0");
	});
});

describe("downloadsFor", () => {
	const r = release("v1.2.0", "2026-12-03T00:00:00Z", {
		assets: [
			"SHA256SUMS.txt",
			"Statsify_1.2.0_amd64.AppImage",
			"Statsify_1.2.0_amd64.deb",
			"Statsify_1.2.0_universal.dmg",
			"Statsify_1.2.0_web.zip",
			"Statsify_1.2.0_x64-portable.exe",
			"Statsify_1.2.0_x64-setup.exe",
			"Statsify_1.2.0_x64_en-US.msi",
		].map((n) => asset(n)),
	});

	it("puts each system's recommended file first", () => {
		const files = downloadsFor(r);
		expect(files.windows.map((d) => d.asset.name)).toEqual([
			"Statsify_1.2.0_x64-setup.exe",
			"Statsify_1.2.0_x64_en-US.msi",
			"Statsify_1.2.0_x64-portable.exe",
		]);
		expect(files.windows[0].recommended).toBe(true);
		expect(files.macos.map((d) => d.asset.name)).toEqual(["Statsify_1.2.0_universal.dmg"]);
		expect(files.linux.map((d) => d.label)).toEqual(["Debian package", "AppImage"]);
		expect(files.web.map((d) => d.asset.name)).toEqual(["Statsify_1.2.0_web.zip"]);
	});

	it("leaves out what a release doesn't have, such as a pre-release's MSI", () => {
		const pre = { ...r, assets: r.assets.filter((a) => !a.name.endsWith(".msi")) };
		expect(downloadsFor(pre).windows.map((d) => d.label)).toEqual(["Installer", "Portable"]);
	});

	it("finds the checksums", () => {
		expect(checksumsOf(r)?.name).toBe("SHA256SUMS.txt");
	});
});

describe("detectSystem", () => {
	it.each([
		["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36", "", 0, "windows"],
		["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", "MacIntel", 0, "macos"],
		["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", "MacIntel", 5, "mobile"],
		["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36", "Linux x86_64", 0, "linux"],
		["Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36", "", 5, "mobile"],
		[
			"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
			"iPhone",
			5,
			"mobile",
		],
		["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/140 Safari/537.36", "", 0, "unknown"],
		["", "", 0, "unknown"],
	] as const)("%s on %s with %i touch points is %s", (ua, platform, touch, expected) => {
		expect(detectSystem(ua, platform, touch)).toBe(expected);
	});

	it("prefers the platform the browser reports", () => {
		expect(detectSystem("Mozilla/5.0", "Windows")).toBe("windows");
		expect(detectSystem("Mozilla/5.0", "macOS")).toBe("macos");
	});
});

describe("formatting", () => {
	it("gives sizes in KB and MB", () => {
		expect(formatSize(659)).toBe("659 bytes");
		expect(formatSize(584_051)).toBe("584 KB");
		expect(formatSize(6_710_528)).toBe("6.7 MB");
		expect(formatSize(82_115_064)).toBe("82.1 MB");
	});

	it("writes dates out, the same in every time zone", () => {
		expect(formatDate("2026-12-03T12:37:44Z")).toBe("3 December 2026");
		expect(formatDate("2026-11-29T23:59:00Z")).toBe("29 November 2026");
	});
});

describe("parseNotes", () => {
	it("reads GitHub's generated notes, without the download table or new contributors", () => {
		const notes = parseNotes(BODY);
		expect(notes.groups.map((g) => g.title)).toEqual(["New features", "Dependencies"]);
		expect(notes.groups[0].changes).toEqual([
			{
				text: "Faster CI, open-source docs and a hardened Rust shell",
				pr: { number: 21, url: "https://github.com/Kkkermit/Statsify/pull/21" },
			},
			{ text: "Word-by-word `LRC` timing", pr: { number: 30, url: "https://github.com/Kkkermit/Statsify/pull/30" } },
		]);
		expect(notes.groups[1].changes[0].text).toBe("Bump cross-spawn from 7.0.6 to 7.1.2");
		expect(notes.compareUrl).toBe("https://github.com/Kkkermit/Statsify/compare/v1.1.1...v1.2.0");
	});

	it("reads hand-written notes", () => {
		const notes = parseNotes("Small fixes:\n\n- Fixed the tray icon\n- Faster start-up\n\n### Known issues\n* None");
		expect(notes.groups).toEqual([
			{ title: "Changes", changes: [{ text: "Fixed the tray icon" }, { text: "Faster start-up" }] },
			{ title: "Known issues", changes: [{ text: "None" }] },
		]);
	});

	it("leaves out lines in HTML comments, on one line or several", () => {
		const notes = parseNotes(
			[
				"<!-- * a change in a comment -->",
				"### Changes",
				"* fix: a real change",
				"<!--",
				"* hidden: still in the comment",
				"-->",
				"* fix: another real change",
				"<!-- an unclosed comment",
				"* never shown",
			].join("\n"),
		);
		expect(notes.groups).toEqual([
			{ title: "Changes", changes: [{ text: "A real change" }, { text: "Another real change" }] },
		]);
	});

	it("has no groups for an empty body", () => {
		expect(parseNotes("")).toEqual({ groups: [], compareUrl: undefined });
	});

	it("never links a pull request outside GitHub", () => {
		const notes = parseNotes("* fix: something by @x in https://evil.example/pull/1");
		expect(notes.groups[0].changes[0].pr).toBeUndefined();
	});
});

describe("tidyTitle", () => {
	it("drops the commit type and a repeated version", () => {
		expect(tidyTitle("fix(desktop): a macOS icon that fills the app-icon shape")).toBe(
			"A macOS icon that fills the app-icon shape",
		);
		expect(tidyTitle("feat!: drop Windows 7")).toBe("Drop Windows 7");
		expect(tidyTitle("build: Statsify 1.1.1 on Node 26 LTS")).toBe("Statsify 1.1.1 on Node 26 LTS");
		expect(tidyTitle("feat: Statsify 2.0.0-rc.1: a new look")).toBe("A new look");
		expect(tidyTitle("Plain title")).toBe("Plain title");
		expect(tidyTitle("Lyrics: a synced view")).toBe("Lyrics: a synced view");
	});
});

describe("inline", () => {
	it("splits code, bold and https links out of the text", () => {
		expect(inline("Use `npm ci`, **not** [npm i](https://docs.npmjs.com) or https://x.dev/a")).toEqual([
			{ kind: "text", text: "Use " },
			{ kind: "code", text: "npm ci" },
			{ kind: "text", text: ", " },
			{ kind: "strong", text: "not" },
			{ kind: "text", text: " " },
			{ kind: "link", text: "npm i", url: "https://docs.npmjs.com" },
			{ kind: "text", text: " or " },
			{ kind: "link", text: "https://x.dev/a", url: "https://x.dev/a" },
		]);
	});

	it("leaves other link schemes as text", () => {
		expect(inline("[click](javascript:alert(1))")).toEqual([{ kind: "text", text: "[click](javascript:alert(1))" }]);
	});
});
