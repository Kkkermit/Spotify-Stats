import { describe, expect, it } from "vitest";
import {
	codeSpans,
	detectSystem,
	downloadsFor,
	formatDate,
	groupChanges,
	latestRelease,
	parseTags,
	tidyTitle,
	type Release,
} from "./releases";

const release = (version: string, extra: Partial<Release> = {}): Release => ({
	version,
	date: "2026-12-03T12:32:33.000Z",
	prerelease: version.includes("-"),
	groups: [],
	...extra,
});

describe("parseTags", () => {
	it("reads version tags and their dates as git lists them", () => {
		const output = [
			"v1.3.0-beta.1 2026-12-10T09:00:00+01:00",
			"v1.2.0 2026-12-03T12:32:33+00:00",
			"latest 2026-12-01T00:00:00+00:00",
			"v1.1 2026-11-01T00:00:00+00:00",
			"v1.0.0 not-a-date",
			"",
		].join("\n");
		expect(parseTags(output)).toEqual([
			{ version: "1.3.0-beta.1", date: "2026-12-10T08:00:00.000Z" },
			{ version: "1.2.0", date: "2026-12-03T12:32:33.000Z" },
		]);
	});
});

describe("groupChanges", () => {
	it("groups merged pull requests by their commit type, like the release notes", () => {
		expect(
			groupChanges([
				"feat: Statsify 1.2.0: faster CI, open-source docs and a hardened Rust shell (#21)",
				"fix(deps): move to Tauri 2.13, off the unsound glib 0.18 (alert #198) (#20)",
				"chore(deps-dev): Bump cross-spawn from 7.0.6 to 7.1.2 (#18)",
				"build: Statsify 1.1.1 on Node 26 LTS (#19)",
				"feat(lyrics)!: word-by-word `LRC` timing",
				"chore(release): 1.2.0",
				"Update README.md",
			]),
		).toEqual([
			{
				title: "New features",
				changes: [
					{ text: "Faster CI, open-source docs and a hardened Rust shell", pr: 21 },
					{ text: "Word-by-word `LRC` timing" },
				],
			},
			{ title: "Bug fixes", changes: [{ text: "Move to Tauri 2.13, off the unsound glib 0.18 (alert #198)", pr: 20 }] },
			{ title: "Dependencies", changes: [{ text: "Bump cross-spawn from 7.0.6 to 7.1.2", pr: 18 }] },
			{
				title: "Other changes",
				changes: [{ text: "Statsify 1.1.1 on Node 26 LTS", pr: 19 }, { text: "Update README.md" }],
			},
		]);
	});

	it("has no groups without changes", () => {
		expect(groupChanges([])).toEqual([]);
		expect(groupChanges(["chore(release): 1.3.0"])).toEqual([]);
	});
});

describe("tidyTitle", () => {
	it("drops a version the title repeats, and starts with a capital", () => {
		expect(tidyTitle("Statsify 2.0.0-rc.1: a new look")).toBe("A new look");
		expect(tidyTitle("statsify 1.1.1 on Node 26 LTS")).toBe("Statsify 1.1.1 on Node 26 LTS");
		expect(tidyTitle("lyrics: a synced view")).toBe("Lyrics: a synced view");
	});
});

describe("latestRelease", () => {
	it("skips pre-releases", () => {
		expect(latestRelease([release("1.3.0-beta.1"), release("1.2.0")])?.version).toBe("1.2.0");
		expect(latestRelease([release("1.3.0-beta.1")])).toBeUndefined();
	});
});

describe("downloadsFor", () => {
	it("names each system's files as the release workflow does, the recommended one first", () => {
		const files = downloadsFor(release("1.2.0"));
		expect(files.windows.map((d) => d.file)).toEqual([
			"Statsify_1.2.0_x64-setup.exe",
			"Statsify_1.2.0_x64_en-US.msi",
			"Statsify_1.2.0_x64-portable.exe",
		]);
		expect(files.windows[0].url).toBe(
			"https://github.com/Kkkermit/Statsify/releases/download/v1.2.0/Statsify_1.2.0_x64-setup.exe",
		);
		expect(files.macos.map((d) => d.file)).toEqual(["Statsify_1.2.0_universal.dmg"]);
		expect(files.linux.map((d) => d.label)).toEqual(["Debian package", "AppImage"]);
		expect(files.web.map((d) => d.file)).toEqual(["Statsify_1.2.0_web.zip"]);
	});

	it("has no MSI for a pre-release", () => {
		expect(downloadsFor(release("1.3.0-beta.1")).windows.map((d) => d.label)).toEqual(["Installer", "Portable"]);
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

	it("goes by the platform the browser reports", () => {
		expect(detectSystem("Mozilla/5.0", "Windows")).toBe("windows");
		expect(detectSystem("Mozilla/5.0", "macOS")).toBe("macos");
	});
});

describe("formatting", () => {
	it("writes dates out, the same in every time zone", () => {
		expect(formatDate("2026-12-03T12:37:44Z")).toBe("3 December 2026");
		expect(formatDate("2026-11-29T23:59:00Z")).toBe("29 November 2026");
	});

	it("splits `code` out of a change's text", () => {
		expect(codeSpans("Use `npm ci`, not `npm i`")).toEqual([
			{ text: "Use ", code: false },
			{ text: "npm ci", code: true },
			{ text: ", not ", code: false },
			{ text: "npm i", code: true },
		]);
		expect(codeSpans("<img src=x onerror=alert(1)>")).toEqual([{ text: "<img src=x onerror=alert(1)>", code: false }]);
	});
});
