import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "./clipboard";
import { useToasts } from "./notify";

const lastToast = () => useToasts.getState().toasts.at(-1);

describe("copying", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("copies and confirms", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		await expect(copyText("hello", "Copied")).resolves.toBe(true);
		expect(writeText).toHaveBeenCalledWith("hello");
		expect(lastToast()).toMatchObject({ title: "Copied", tone: "success" });
	});

	it("says so when the clipboard is refused or missing, instead of throwing", async () => {
		vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")) } });
		await expect(copyText("x", "Copied")).resolves.toBe(false);
		expect(lastToast()).toMatchObject({ title: "Couldn't copy", tone: "error" });
		vi.stubGlobal("navigator", {});
		await expect(copyText("x", "")).resolves.toBe(false);
	});
});
