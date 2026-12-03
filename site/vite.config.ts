import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/**
 * GitHub Pages can't send headers, so the policy is a <meta> tag: the page's own files only, and
 * the one inline script (it marks the page as scripted before the first paint) allowed by its hash.
 */
function siteCsp(): Plugin {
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

const root = fileURLToPath(new URL(".", import.meta.url));

// The website (site/), separate from the app: `npm run site:dev`, `site:build`, `site:preview`.
export default defineConfig({
	root,
	// Relative links, so it works at https://<owner>.github.io/<repository>/ and anywhere else.
	base: "./",
	// The release list the Pages workflow saves (scripts/site-releases.mjs) is served from here.
	publicDir: "public",
	plugins: [siteCsp()],
	server: { host: "127.0.0.1", port: 5174, strictPort: true },
	preview: { host: "127.0.0.1", port: 4174, strictPort: true },
	build: {
		outDir: "dist",
		emptyOutDir: true,
		target: "es2022",
		// The page's images are the README screenshots and the logo, outside site/.
		assetsInlineLimit: 0,
	},
});
