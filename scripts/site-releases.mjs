#!/usr/bin/env node
/**
 * Saves the repository's releases for the website (site/), which shows its downloads and
 * changelog from this file rather than asking GitHub's API from every visitor's browser.
 *
 *   node scripts/site-releases.mjs [output]   (default: site/public/releases.json)
 *
 * GITHUB_REPOSITORY picks the repository (default Kkkermit/Statsify), and GITHUB_TOKEN, when set,
 * is sent so the request isn't held to the anonymous rate limit. Drafts are left out.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const repository = process.env.GITHUB_REPOSITORY || "Kkkermit/Statsify";
const output = resolve(process.argv[2] || "site/public/releases.json");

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

const releases = (await response.json())
	.filter((r) => !r.draft)
	.map((r) => ({
		tag: r.tag_name,
		name: r.name,
		date: r.published_at,
		url: r.html_url,
		prerelease: r.prerelease,
		body: r.body ?? "",
		assets: r.assets.map((a) => ({ name: a.name, size: a.size, url: a.browser_download_url })),
	}));

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(releases, null, "\t")}\n`);
console.log(`Saved ${releases.length} releases of ${repository} to ${output}.`);
