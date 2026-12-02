import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Env from "./env";

// Run the bridge as the desktop app would.
vi.mock("./env", async (importOriginal) => ({ ...(await importOriginal<typeof Env>()), IS_DESKTOP: true }));
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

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
