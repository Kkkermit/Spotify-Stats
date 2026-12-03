#!/usr/bin/env node
/**
 * Saves the repository's releases for the website (site/), which shows its downloads and
 * changelog from this file rather than asking GitHub's API from every visitor's browser.
 *
 *   node scripts/site-releases.mjs [output]   (default: site/public/releases.json)
 *
 * GITHUB_REPOSITORY picks the repository (default Kkkermit/Statsify), and GITHUB_TOKEN, when set,
 * is sent so the request isn't held to the anonymous rate limit. Drafts are left out.
 *
 * The file is published with the website, so only what the page uses is written, and only once
 * it has been checked: version tags, dates, whole-number sizes, text cut to a sane length, and
 * links that lead to this repository on GitHub. Anything else is dropped. The page checks the
 * file again when it reads it, and shows every part of it as text.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const repository = process.env.GITHUB_REPOSITORY || "Kkkermit/Statsify";
const output = resolve(process.argv[2] || "site/public/releases.json");
const MAX_RESPONSE = 5_000_000;

if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
	console.error(`GITHUB_REPOSITORY isn't owner/name: ${repository}`);
	process.exit(1);
}

const headers = {
	Accept: "application/vnd.github+json",
	"User-Agent": "statsify-site",
	"X-GitHub-Api-Version": "2022-11-28",
};
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

const response = await fetch(`https://api.github.com/repos/${repository}/releases?per_page=20`, {
	headers,
	signal: AbortSignal.timeout(30_000),
});
if (!response.ok) {
	console.error(`GitHub answered ${response.status} ${response.statusText} for ${repository}'s releases.`);
	process.exit(1);
}
const raw = await response.text();
if (raw.length > MAX_RESPONSE) {
	console.error(`GitHub's answer for ${repository}'s releases is larger than expected (${raw.length} bytes).`);
	process.exit(1);
}

/** A link to this repository on GitHub (its release pages and downloads), or nothing. */
const repoLink = (value) => {
	if (typeof value !== "string" || value.length > 500) return undefined;
	const base = `https://github.com/${repository}/`.toLowerCase();
	return value.toLowerCase().startsWith(base) && !/[\s"'<>\\]/.test(value) ? value : undefined;
};
const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
const VERSION_TAG = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

const releases = [];
const data = JSON.parse(raw);
for (const r of Array.isArray(data) ? data : []) {
	if (typeof r !== "object" || r === null || r.draft !== false) continue;
	const tag = text(r.tag_name, 64);
	const url = repoLink(r.html_url);
	const time = Date.parse(r.published_at);
	if (!VERSION_TAG.test(tag) || !url || Number.isNaN(time)) continue;
	const assets = [];
	for (const a of Array.isArray(r.assets) ? r.assets.slice(0, 50) : []) {
		const link = repoLink(a?.browser_download_url);
		if (!link || typeof a.name !== "string" || !Number.isSafeInteger(a.size) || a.size < 0) continue;
		assets.push({ name: text(a.name, 200), size: a.size, url: link });
	}
	releases.push({
		tag,
		name: text(r.name, 200),
		date: new Date(time).toISOString(),
		url,
		prerelease: r.prerelease === true,
		body: text(r.body, 50_000),
		assets,
	});
}

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(releases, null, "\t")}\n`);
console.log(`Saved ${releases.length} releases of ${repository} to ${output}.`);
