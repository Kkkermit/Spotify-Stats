/**
 * Splits the end-to-end tests between CI's parallel jobs.
 *
 *   node e2e/shard.ts 2 4 shard.txt && npx playwright test --test-list shard.txt
 *
 * writes the second of four lists to shard.txt and runs it. Playwright's own `--shard` cuts the
 * ordered tests into consecutive runs of equal count, so the job that starts with the slowest
 * specs (a11y, app, autostart) took about twice as long as the job with the phone's tests. This
 * deals the tests out in turn instead, like cards, so every job gets its share of every spec and
 * they finish close together. Every test lands in exactly one list.
 *
 * The list is checked against what Playwright then selects from it: a test it didn't recognise
 * would otherwise be dropped without a word (an empty list passes).
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

interface JsonSuite {
	title: string;
	file: string;
	specs?: { title: string; tests: { projectName: string }[] }[];
	suites?: JsonSuite[];
}

const [shard, total] = process.argv.slice(2, 4).map(Number);
const out = process.argv[4];
if (!Number.isInteger(shard) || !Number.isInteger(total) || shard < 1 || shard > total || !out) {
	console.error("Usage: node e2e/shard.ts <shard> <total> <output file>, e.g. 2 4 shard.txt");
	process.exit(2);
}

/** Playwright's JSON listing, with or without a test list to pick from. */
function list(...args: string[]): JsonSuite[] {
	const json = execFileSync("npx", ["playwright", "test", "--list", "--reporter=json", ...args], {
		encoding: "utf8",
		maxBuffer: 256 * 1024 * 1024,
	});
	return (JSON.parse(json) as { suites: JsonSuite[] }).suites;
}

/** One line per test, in the --test-list format: "[project] › file › describe › title". */
function lines(suites: JsonSuite[]): string[] {
	const found: string[] = [];
	const walk = (suite: JsonSuite, titles: string[]) => {
		for (const spec of suite.specs ?? [])
			for (const test of spec.tests)
				found.push([`[${test.projectName}]`, suite.file, ...titles, spec.title].join(" › "));
		for (const child of suite.suites ?? []) walk(child, [...titles, child.title]);
	};
	// The top-level suites are the files themselves, titled with their path.
	for (const file of suites) walk(file, []);
	return found;
}

const mine = lines(list()).filter((_, i) => i % total === shard - 1);
writeFileSync(out, `${mine.join("\n")}\n`);
const picked = lines(list("--test-list", out)).length;
if (mine.length === 0 || picked !== mine.length) {
	console.error(`Shard ${shard}/${total}: wrote ${mine.length} tests, but Playwright picks ${picked} of them.`);
	process.exit(1);
}
console.log(`Shard ${shard}/${total}: ${mine.length} tests in ${out}.`);
