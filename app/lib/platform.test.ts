import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Env from "./env";

// Run the bridge as the desktop app would.
vi.mock("./env", async (importOriginal) => ({ ...(await importOriginal<typeof Env>()), IS_DESKTOP: true }));
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const setTheme = vi.fn(async (_theme: string | null) => undefined);
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ setTheme }) }));

describe("window material bridge", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		invoke.mockReset();
	});

	it("offers materials only in the Windows app (or when the build doesn't say)", async () => {
		const { windowMaterialsAvailable } = await import("./platform");
		vi.stubEnv("TAURI_ENV_PLATFORM", "windows");
		expect(windowMaterialsAvailable()).toBe(true);
		for (const other of ["darwin", "linux", "android", "ios"]) {
			vi.stubEnv("TAURI_ENV_PLATFORM", other);
			expect(windowMaterialsAvailable(), other).toBe(false);
		}
		vi.stubEnv("TAURI_ENV_PLATFORM", "");
		expect(windowMaterialsAvailable()).toBe(true);
	});

	it("offers none to the fake desktop when it plays a Mac (no build platform, a Mac's user agent)", async () => {
		const { windowMaterialsAvailable } = await import("./platform");
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)");
		vi.stubEnv("TAURI_ENV_PLATFORM", "");
		expect(windowMaterialsAvailable()).toBe(false);
		// A build's own platform still decides.
		vi.stubEnv("TAURI_ENV_PLATFORM", "windows");
		expect(windowMaterialsAvailable()).toBe(true);
	});

	it("sends the shell exactly the arguments window_set_material reads", async () => {
		invoke.mockResolvedValue(null);
		const { desktopMaterialWindow } = await import("./platform");
		const win = desktopMaterialWindow();
		await win.setMaterial("acrylic", false);
		await win.setMaterial("mica", true);
		await win.setMaterial("none", false);
		expect(invoke.mock.calls).toEqual([
			["window_set_material", { material: "acrylic", reassert: false }],
			["window_set_material", { material: "mica", reassert: true }],
			["window_set_material", { material: "none", reassert: false }],
		]);
	});

	it("passes a refusal on, so the controller sends the material afresh next time", async () => {
		invoke.mockRejectedValue("refused");
		const { desktopMaterialWindow } = await import("./platform");
		await expect(desktopMaterialWindow().setMaterial("acrylic", false)).rejects.toBe("refused");
	});
});

describe("window theme", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		setTheme.mockClear();
	});

	it("follows the app on Windows (the material's tint) and macOS (the frame), not on Linux", async () => {
		const { setWindowTheme } = await import("./platform");
		for (const [platform, followed] of [
			["windows", true],
			["darwin", true],
			["linux", false],
		] as const) {
			setTheme.mockClear();
			vi.stubEnv("TAURI_ENV_PLATFORM", platform);
			await setWindowTheme("dark");
			await setWindowTheme(null);
			expect(setTheme.mock.calls, platform).toEqual(followed ? [["dark"], [null]] : []);
		}
	});
});

describe("developer log", () => {
	afterEach(() => {
		invoke.mockReset();
	});

	it("records which settings were saved and read back, never their values (the sign-in's tokens)", async () => {
		const { clearDevlog, getDevlog } = await import("./devlog");
		const { invokeDesktop } = await import("./platform");
		clearDevlog();
		const auth = JSON.stringify({ accessToken: "secret-access", refreshToken: "secret-refresh" });
		invoke.mockResolvedValueOnce(3).mockResolvedValueOnce({ generation: 3, entries: { "ss.auth": auth, "ss.demo": null } });
		await invokeDesktop("state_save", { changes: { "ss.auth": auth, "ss.demo": null } });
		await invokeDesktop("state_load");
		const logged = JSON.stringify(getDevlog());
		expect(logged).not.toContain("secret");
		expect(getDevlog().map((e) => e.data)).toEqual([
			{ args: { saved: ["ss.auth"], removed: ["ss.demo"] }, result: 3 },
			{ args: undefined, result: { generation: 3, keys: ["ss.auth", "ss.demo"] } },
		]);
	});

	it("records how many plays a staged part of a rewrite holds, never the plays or the account", async () => {
		const { clearDevlog, getDevlog } = await import("./devlog");
		const { invokeDesktop } = await import("./platform");
		clearDevlog();
		invoke.mockResolvedValueOnce(2);
		const insert = [[1_700_000_000_000, 1, "Private song", "Artist", "Album", null, 0, null, null, null, null], [1_700_000_000_001, 1, "Private song", "Artist", "Album", null, 0, null, null, null, null]];
		await invokeDesktop("history_stage", { owner: "user-id", stage: { id: "r", first: true, insert } });
		expect(JSON.stringify(getDevlog())).not.toMatch(/Private song|user-id/);
		expect(getDevlog()[0].data).toEqual({ args: { owner: "(your account)", first: true, insert: "2 plays" }, result: 2 });
	});
});
