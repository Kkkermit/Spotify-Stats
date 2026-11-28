import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/** Windows and macOS ignore case in file names; Linux (where CI runs) doesn't. */
describe("file names", () => {
	it("never differ only by case (they would clash on Windows and macOS)", () => {
		const root = process.cwd();
		const seen = new Map<string, string>();
		const clashes: string[] = [];
		const walk = (dir: string) => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				if (["node_modules", ".git", "target", "dist", "test-results", "playwright-report", "gen"].includes(entry.name)) continue;
				const path = join(dir, entry.name);
				const key = relative(root, path).toLowerCase();
				const other = seen.get(key);
				if (other) clashes.push(`${other} <> ${relative(root, path)}`);
				else seen.set(key, relative(root, path));
				if (entry.isDirectory()) walk(path);
			}
		};
		for (const dir of ["app", "e2e", "public", "docs", "src-tauri"]) walk(join(root, dir));
		expect(clashes).toEqual([]);
	});
});
