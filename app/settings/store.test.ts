import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, migrateSettings, sanitizeSettings } from "./store";

describe("settings", () => {
	it("moves older installs off Mica, which hides the apps behind the window", () => {
		expect(migrateSettings({ desktopEffect: "mica", theme: "oled" }, 1)).toEqual({ desktopEffect: "none", theme: "oled" });
		expect(migrateSettings({ desktopEffect: "acrylic" }, 1)).toEqual({ desktopEffect: "acrylic" });
		// A choice made on the current version is kept.
		expect(migrateSettings({ desktopEffect: "mica" }, 2)).toEqual({ desktopEffect: "mica" });
		expect(migrateSettings(null, 1)).toEqual({});
	});

	it("defaults to a see-through window and album colours in full screen", () => {
		expect(DEFAULT_SETTINGS.desktopEffect).toBe("none");
		expect(DEFAULT_SETTINGS.albumBackground).toBe("fullscreen");
	});

	it("rejects unknown values for the new settings", () => {
		expect(sanitizeSettings({ albumBackground: "disco", lyricsOffsetMs: 99_999 })).toMatchObject({ albumBackground: "fullscreen", lyricsOffsetMs: 3_000 });
		expect(sanitizeSettings({ albumBackground: "always" }).albumBackground).toBe("always");
	});

	it("keeps single-key shortcuts on unless turned off", () => {
		expect(DEFAULT_SETTINGS.singleKeyShortcuts).toBe(true);
		expect(sanitizeSettings({}).singleKeyShortcuts).toBe(true);
		expect(sanitizeSettings({ singleKeyShortcuts: "no" }).singleKeyShortcuts).toBe(true);
		expect(sanitizeSettings({ singleKeyShortcuts: false }).singleKeyShortcuts).toBe(false);
	});
});
