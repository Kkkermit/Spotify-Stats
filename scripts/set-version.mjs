#!/usr/bin/env node
/**
 * The app's version lives in six places that must agree: package.json and package-lock.json (twice;
 * the web build), src-tauri/tauri.conf.json (what installers and the About box show), and
 * src-tauri/Cargo.toml and Cargo.lock (the Rust crate).
 *
 *   npm run version:set -- 1.2.0            set it everywhere
 *   npm run version:set -- --check 1.2.0    fail unless every place already says 1.2.0 (CI)
 *   npm run version:set -- --print          print the current version
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const CRATE = "spotify-stats";

const read = (file) => readFileSync(join(root, file), "utf8");
const write = (file, text) => writeFileSync(join(root, file), text);
/** Keep each JSON file's own indentation (tabs here, two spaces in the lockfile). */
const indentOf = (text) => /\n([ \t]+)"/.exec(text)?.[1] ?? "\t";
const json = (file) => JSON.parse(read(file));
const writeJson = (file, value, like) => write(file, `${JSON.stringify(value, null, indentOf(like))}\n`);

/** The crate's own [package] version, not a dependency's. */
const CARGO_TOML = /^(\[package\][^[]*?\nversion\s*=\s*")([^"]+)(")/m;
const CARGO_LOCK = new RegExp(`(\\[\\[package\\]\\]\\nname = "${CRATE}"\\nversion = ")([^"]+)(")`);

function current() {
	const lock = json("package-lock.json");
	return {
		"package.json": json("package.json").version,
		"package-lock.json": lock.version,
		"package-lock.json (root package)": lock.packages?.[""]?.version,
		"src-tauri/tauri.conf.json": json("src-tauri/tauri.conf.json").version,
		"src-tauri/Cargo.toml": CARGO_TOML.exec(read("src-tauri/Cargo.toml"))?.[2],
		"src-tauri/Cargo.lock": CARGO_LOCK.exec(read("src-tauri/Cargo.lock"))?.[2],
	};
}

function set(version) {
	for (const file of ["package.json", "src-tauri/tauri.conf.json"]) {
		const text = read(file);
		writeJson(file, { ...JSON.parse(text), version }, text);
	}
	const lockText = read("package-lock.json");
	const lock = JSON.parse(lockText);
	lock.version = version;
	if (lock.packages?.[""]) lock.packages[""].version = version;
	writeJson("package-lock.json", lock, lockText);
	for (const [file, pattern] of [
		["src-tauri/Cargo.toml", CARGO_TOML],
		["src-tauri/Cargo.lock", CARGO_LOCK],
	]) {
		const text = read(file);
		if (!pattern.test(text)) throw new Error(`Couldn't find the version in ${file}`);
		write(file, text.replace(pattern, `$1${version}$3`));
	}
}

const args = process.argv.slice(2);
const versions = current();
if (args[0] === "--print") {
	console.log(versions["package.json"]);
} else if (args[0] === "--check") {
	const want = (args[1] ?? "").replace(/^v/, "");
	const wrong = Object.entries(versions).filter(([, v]) => v !== want);
	if (!SEMVER.test(want) || wrong.length) {
		console.error(`Expected version ${want || "(none given)"} everywhere:`);
		for (const [file, v] of Object.entries(versions)) console.error(`  ${v === want ? "ok " : "NO "} ${file}: ${v}`);
		console.error("Run `npm run version:set -- <version>`, commit, then tag that commit.");
		process.exit(1);
	}
	console.log(`Version ${want} everywhere.`);
} else {
	const version = (args[0] ?? "").replace(/^v/, "");
	if (!SEMVER.test(version)) {
		console.error("Usage: npm run version:set -- 1.2.0   (or --check 1.2.0, or --print)");
		process.exit(1);
	}
	set(version);
	console.log(`Set version ${version} in ${Object.keys(versions).length} places. Commit it and merge it into main: the Release workflow then publishes v${version}.`);
}
