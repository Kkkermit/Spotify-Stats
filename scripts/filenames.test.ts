import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/** Windows and macOS ignore case in file names; Linux (where CI runs) doesn't. */
describe("file names", () => {
	it("never differ only by case (they would clash on Windows and macOS)", () => {
		const root = process.cwd();
		const seen = new Map<string, string>();
		const clashes: string[] = [];
		const note = (key: string, path: string) => {
			const other = seen.get(key);
			if (other && other !== path) clashes.push(`${other} <> ${path}`);
			else seen.set(key, path);
		};
		const walk = (dir: string) => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				if (["node_modules", ".git", "target", "dist", "test-results", "playwright-report", "gen"].includes(entry.name)) continue;
				const path = relative(root, join(dir, entry.name));
				note(path.toLowerCase(), path);
				// Imports leave the extension off, so Foo.tsx and foo.ts are the same module there.
				const module = path.replace(/\.(tsx?|jsx?)$/, "");
				if (module !== path) note(`module:${module.toLowerCase()}`, path);
				if (entry.isDirectory()) walk(join(dir, entry.name));
			}
		};
		for (const dir of ["app", "e2e", "public", "docs", "src-tauri"]) walk(join(root, dir));
		expect(clashes).toEqual([]);
	});
});
