import { describe, expect, it } from "vitest";
import { desktopOs } from "./env";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WINDOWS =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const ANDROID =
	"Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";

describe("desktopOs", () => {
	it("follows the platform the desktop build was made for, whatever the user agent says", () => {
		for (const ua of [MAC, WINDOWS, ""]) {
			expect(desktopOs("darwin", ua)).toBe("macos");
			expect(desktopOs("windows", ua)).toBe("windows");
			expect(desktopOs("linux", ua)).toBe("linux");
		}
	});

	it("takes any other platform it is given for Linux", () => {
		expect(desktopOs("freebsd", MAC)).toBe("linux");
	});

	it("without a platform (the end-to-end tests' fake desktop), knows a Mac by its user agent and assumes Windows otherwise", () => {
		for (const platform of [undefined, ""]) {
			expect(desktopOs(platform, MAC)).toBe("macos");
			expect(desktopOs(platform, WINDOWS)).toBe("windows");
			expect(desktopOs(platform, ANDROID)).toBe("windows");
			expect(desktopOs(platform, "")).toBe("windows");
			// "like Mac OS X" is an iPad's, not a Mac's.
			expect(desktopOs(platform, IPAD)).toBe("windows");
		}
	});
});
