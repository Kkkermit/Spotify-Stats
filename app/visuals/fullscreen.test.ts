import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

describe("pressing F quickly", () => {
	let element: Element | null = null;
	const tick = () => new Promise((resolve) => setTimeout(resolve, 15));
	beforeEach(async () => {
		await closeImmersive();
		element = null;
		// Like a browser: entering and leaving full screen take a moment.
		Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => element });
		document.documentElement.requestFullscreen = async () => {
			await tick();
			element = document.documentElement;
		};
		document.exitFullscreen = async () => {
			await tick();
			element = null;
		};
	});
	afterEach(async () => {
		await closeImmersive();
		Reflect.deleteProperty(document, "fullscreenElement");
		Reflect.deleteProperty(document, "exitFullscreen");
		Reflect.deleteProperty(document.documentElement, "requestFullscreen");
	});

	it("open then close at once leaves the window as it was, not stuck in full screen", async () => {
		await Promise.all([openImmersive(), closeImmersive()]);
		expect(useFullscreen.getState()).toMatchObject({ view: null, windowFullscreen: false });
		expect(element).toBeNull();
	});

	it("close then open at once keeps the player open in full screen, and closing it leaves full screen", async () => {
		await openImmersive();
		expect(element).not.toBeNull();
		await Promise.all([closeImmersive(), openImmersive()]);
		expect(useFullscreen.getState()).toMatchObject({ view: "cover", windowFullscreen: true });
		expect(element).not.toBeNull();
		await closeImmersive();
		expect(element).toBeNull();
	});
});
