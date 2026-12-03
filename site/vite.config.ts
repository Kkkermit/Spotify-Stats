import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { groupChanges, parseTags, type Release } from "./releases.ts";

const root = fileURLToPath(new URL(".", import.meta.url));

function git(...args: string[]): string {
	return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

/**
 * The newest releases from the repository's version tags, each with the pull requests merged since
 * the release before it. A clone without tags (or without git) gives none, and the page then links
 * to GitHub Releases instead.
 */
function releasesFromGit(): Release[] {
	let tags: ReturnType<typeof parseTags>;
	try {
		// versionsort.suffix sorts v1.3.0-beta.1 before v1.3.0, not after it.
		tags = parseTags(
			git(
				"-c",
				"versionsort.suffix=-",
				"tag",
				"--list",
				"v*",
				"--sort=-v:refname",
				"--format=%(refname:short) %(creatordate:iso-strict)",
			),
		);
	} catch {
		return [];
	}
	return tags.slice(0, 6).map((tag, i) => {
		const prerelease = tag.version.includes("-");
		// A full release counts from the full release before it, over any pre-releases between.
		const previous = tags.slice(i + 1).find((t) => prerelease || !t.version.includes("-"))?.version;
		let subjects: string[] = [];
		if (previous) {
			try {
				subjects = git("log", "--no-merges", "--format=%s", `v${previous}..v${tag.version}`)
					.split("\n")
					.filter(Boolean);
			} catch {
				// A shallow clone may not have the commits between two tags.
			}
		}
		return { ...tag, prerelease, previous, groups: groupChanges(subjects) };
	});
}

/** `import releases from "virtual:releases"`. SITE_RELEASES names a JSON file to use instead (the tests' fixture). */
function releases(): Plugin {
	const id = "virtual:releases";
	return {
		name: "statsify-site-releases",
		resolveId: (source) => (source === id ? `\0${id}` : undefined),
		load(resolved) {
			if (resolved !== `\0${id}`) return undefined;
			const fixture = process.env.SITE_RELEASES;
			const data: Release[] = fixture ? JSON.parse(readFileSync(fixture, "utf8")) : releasesFromGit();
			return `export default ${JSON.stringify(data)};`;
		},
	};
}

/**
 * GitHub Pages can't send headers, so the policy is a <meta> tag: the page's own files only, and its
 * one inline script allowed by its hash.
 */
function csp(): Plugin {
	return {
		name: "statsify-site-csp",
		apply: "build",
		transformIndexHtml(html) {
			const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)]
				.filter((m) => !/\bsrc\s*=/i.test(m[1]))
				.map((m) => `'sha256-${createHash("sha256").update(m[2]).digest("base64")}'`);
			const policy = [
				"default-src 'self'",
				`script-src 'self' ${hashes.join(" ")}`,
				"style-src 'self'",
				"img-src 'self' data:",
				"font-src 'self' data:",
				"connect-src 'self'",
				"object-src 'none'",
				"base-uri 'none'",
				"form-action 'none'",
			].join("; ");
			return html.replace("<head>", `<head>\n\t\t<meta http-equiv="Content-Security-Policy" content="${policy}" />`);
		},
	};
}

export default defineConfig({
	root,
	// Relative links, so the site works at https://<owner>.github.io/<repository>/ or anywhere else.
	base: "./",
	publicDir: false,
	plugins: [releases(), csp()],
	server: { host: "127.0.0.1", port: 5174, strictPort: true },
	preview: { host: "127.0.0.1", port: 4174, strictPort: true },
	build: {
		outDir: "dist",
		emptyOutDir: true,
		target: "es2022",
		assetsInlineLimit: 0,
	},
});
