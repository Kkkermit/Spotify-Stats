import { beforeEach, describe, expect, it } from "vitest";
import { closeImmersive, openImmersive, switchImmersive, useFullscreen } from "./fullscreen";

describe("full-screen player views", () => {
	beforeEach(async () => {
		await closeImmersive();
		localStorage.clear();
	});

	it("opens the cover first, then whichever view was chosen last", async () => {
		await openImmersive();
		expect(useFullscreen.getState().view).toBe("cover");
		switchImmersive("both");
		await closeImmersive();
		await openImmersive();
		expect(useFullscreen.getState().view).toBe("both");
	});

	it("asking for lyrics opens lyrics, unless Both (which has them) is the favourite", async () => {
		await openImmersive("lyrics");
		expect(useFullscreen.getState().view).toBe("lyrics");
		switchImmersive("both");
		await closeImmersive();
		await openImmersive("lyrics");
		expect(useFullscreen.getState().view).toBe("both");
	});

	it("switching does nothing while the player is closed", () => {
		switchImmersive("lyrics");
		expect(useFullscreen.getState().view).toBeNull();
	});
});
