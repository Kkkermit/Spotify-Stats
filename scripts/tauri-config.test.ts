import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => JSON.parse(readFileSync(join(process.cwd(), "src-tauri", file), "utf8"));

/** What only the Mac window has: the system's frame, its traffic lights over the app's title bar. */
const MAC_KEYS: Record<string, unknown> = {
	decorations: true,
	titleBarStyle: "Overlay",
	hiddenTitle: true,
	trafficLightPosition: { x: 12, y: 18 },
	acceptFirstMouse: true,
};

/**
 * Tauri merges tauri.macos.conf.json into tauri.conf.json on macOS as a JSON merge patch
 * (RFC 7396), which replaces arrays whole: the Mac file repeats the main window, and the two
 * entries have to be kept in step by hand.
 */
describe("the macOS window", () => {
	const base = read("tauri.conf.json");
	const mac = read("tauri.macos.conf.json");

	it("is the main window with the system's frame, and otherwise exactly the same", () => {
		expect(base.app.windows).toHaveLength(1);
		expect(mac.app.windows).toHaveLength(1);
		const [main] = base.app.windows;
		expect(mac.app.windows[0]).toEqual({ ...main, ...MAC_KEYS });
		// Each Mac key changes something: the frameless window stays Windows' and Linux's.
		for (const [key, value] of Object.entries(MAC_KEYS)) expect(main[key], key).not.toEqual(value);
	});

	it("changes nothing but the window list, and leaves the version to the base file", () => {
		expect(Object.keys(mac).sort()).toEqual(["$schema", "app"]);
		expect(Object.keys(mac.app)).toEqual(["windows"]);
		expect(mac.version).toBeUndefined();
	});

	it("gets its extra permission (closing the window from the UI) on macOS alone", () => {
		const capability = read("capabilities/macos.json");
		expect(capability.platforms).toEqual(["macOS"]);
		expect(capability.windows).toEqual(["main"]);
		expect(capability.permissions).toEqual(["core:window:allow-destroy"]);
		const shared = read("capabilities/default.json");
		expect(shared.platforms).toBeUndefined();
		expect(shared.permissions).not.toContain("core:window:allow-destroy");
	});
});
