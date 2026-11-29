import { describe, expect, it } from "vitest";
import { formatPeriod } from "./format";

const local = (y: number, m: number, d: number) => new Date(y, m, d).getTime();

describe("period names", () => {
	it("names whole months and years the way people say them", () => {
		expect(formatPeriod({ from: local(2026, 2, 1), to: local(2026, 3, 1) }, "Custom")).toMatch(/March.*2026/);
		expect(formatPeriod({ from: local(2025, 0, 1), to: local(2026, 0, 1) }, "Custom")).toBe("2025");
		// December runs into the next year.
		expect(formatPeriod({ from: local(2025, 11, 1), to: local(2026, 0, 1) }, "Custom")).toMatch(/December.*2025/);
	});

	it("gives other periods their dates, and open-ended ones their label", () => {
		const span = formatPeriod({ from: local(2026, 2, 2), to: local(2026, 2, 30) }, "Custom");
		expect(span).toMatch(/2.*–.*29/);
		expect(formatPeriod({ from: local(2026, 2, 2), to: local(2026, 2, 3) }, "Custom")).not.toContain("–");
		expect(formatPeriod({}, "All time")).toBe("All time");
	});
});
