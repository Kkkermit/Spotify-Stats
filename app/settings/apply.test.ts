import { describe, expect, it } from "vitest";
import { windowEffectFor } from "./apply";

describe("window material", () => {
	it("stands in plain blur for Acrylic while the window isn't active (Windows greys Acrylic out)", () => {
		expect(windowEffectFor("acrylic", true)).toBe("acrylic");
		expect(windowEffectFor("acrylic", false)).toBe("blur");
		expect(windowEffectFor("mica", false)).toBe("mica");
		expect(windowEffectFor("none", false)).toBe("none");
	});
});
