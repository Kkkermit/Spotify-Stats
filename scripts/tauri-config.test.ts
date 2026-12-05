import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const path = (file: string) => join(process.cwd(), "src-tauri", file);
const read = (file: string) => JSON.parse(readFileSync(path(file), "utf8"));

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

/**
 * An update writes the new Statsify.exe where the old one was, and Tauri's NSIS template never
 * tells Windows, so Explorer kept drawing a blank icon on the shortcuts until they were clicked.
 * The installer hooks have the shell redraw its icons once the files and shortcuts are in place.
 */
describe("the Windows installer", () => {
	const hooks = read("tauri.conf.json").bundle.windows.nsis.installerHooks;

	/** The hooks without their comments (`;` or `#` in NSIS), so that only code counts. */
	const code = () =>
		readFileSync(path(hooks), "utf8")
			.split(/\r?\n/)
			.filter((line) => !/^\s*[;#]/.test(line))
			.join("\n");
	const body = (source: string | undefined, start: string, end: string) =>
		source?.match(new RegExp(`^\\s*${start}\\s*\\n([\\s\\S]*?)^\\s*${end}\\s*$`, "m"))?.[1];
	const macro = (name: string) => body(code(), `!macro ${name}`, "!macroend");
	const lines = (source: string | undefined) => source?.trim().split(/\s*\n\s*/);

	it("is built with Statsify's hooks", () => {
		expect(hooks).toBe("windows/installer-hooks.nsh");
		expect(existsSync(path(hooks))).toBe(true);
	});

	it("hooks only the end of the install and the finish page, never uninstalling (which can erase app data)", () => {
		const hooked = [...code().matchAll(/^\s*!macro (NSIS_HOOK_\w+)/gm)].map((match) => match[1]);
		expect(hooked).toEqual(["NSIS_HOOK_POSTINSTALL", "NSIS_HOOK_PREFINISHPAGE"]);
	});

	it("tells the shell that icons changed once the files and shortcuts are in place", () => {
		// SHCNE_ASSOCCHANGED with SHCNF_IDLIST | SHCNF_FLUSHNOWAIT: drop the cached icons and redraw,
		// without waiting on Explorer.
		expect(lines(macro("StatsifyRefreshShellIcons"))).toEqual([
			"System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x3000, p 0, p 0)'",
		]);
		expect(lines(macro("NSIS_HOOK_POSTINSTALL"))).toEqual(["!insertmacro StatsifyRefreshShellIcons"]);
	});

	it("does so again after the finish page makes the desktop shortcut", () => {
		const finish = macro("NSIS_HOOK_PREFINISHPAGE");
		expect(finish).toMatch(/^\s*!undef MUI_FINISHPAGE_SHOWREADME_FUNCTION\s*$/m);
		const name = finish?.match(/^\s*!define MUI_FINISHPAGE_SHOWREADME_FUNCTION (\w+)\s*$/m)?.[1];
		expect(name).toBeDefined();
		// Tauri's own function makes or updates the shortcut; the refresh follows it.
		expect(lines(body(finish, `Function ${name}`, "FunctionEnd"))).toEqual([
			"Call CreateOrUpdateDesktopShortcut",
			"!insertmacro StatsifyRefreshShellIcons",
		]);
	});
});
