import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Content Security Policy for hosted web builds (the desktop app gets its CSP from Tauri).
 * The inline theme-bootstrap script is allowed by hash, never by 'unsafe-inline'.
 */
function webCsp(): Plugin {
	return {
		name: "statsify-web-csp",
		apply: "build",
		transformIndexHtml(html) {
			if (process.env.TAURI_ENV_PLATFORM) return html;
			// Every inline script (any case, any attributes); those loaded with src need no hash.
			const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)]
				.filter((m) => !/\bsrc\s*=/i.test(m[1]))
				.map((m) => `'sha256-${createHash("sha256").update(m[2]).digest("base64")}'`);
			const policy = [
				"default-src 'self'",
				`script-src 'self' ${hashes.join(" ")} https://sdk.scdn.co`,
				"style-src 'self' 'unsafe-inline'",
				"img-src 'self' data: blob: https://*.scdn.co https://*.spotifycdn.com https://*.fbsbx.com https://*.fbcdn.net",
				"font-src 'self' data:",
				"connect-src 'self' https://api.spotify.com https://accounts.spotify.com https://*.spotify.com wss://*.spotify.com https://lrclib.net",
				"media-src 'self' blob: https://*.scdn.co https://*.spotifycdn.com",
				"frame-src https://open.spotify.com https://sdk.scdn.co",
				"worker-src 'self' blob:",
				"object-src 'none'",
				"base-uri 'none'",
				"form-action 'none'",
			].join("; ");
			return html.replace("<head>", `<head>\n\t\t<meta http-equiv="Content-Security-Policy" content="${policy}" />`);
		},
	};
}

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

// Spotify rejects "localhost" redirect URIs, so the dev server is pinned to the loopback IP
// literal. Register http://127.0.0.1:5173/callback in the Spotify dashboard.
export default defineConfig({
	plugins: [react(), tailwindcss(), webCsp()],
	define: {
		__APP_VERSION__: JSON.stringify(version),
	},
	// Keeps the Rust compiler's output visible while `npm run desktop:dev` runs Vite.
	clearScreen: false,
	server: {
		host: "127.0.0.1",
		port: 5173,
		strictPort: true,
	},
	preview: {
		host: "127.0.0.1",
		port: 4173,
		strictPort: true,
	},
	// TAURI_ENV_* lets the UI know when it is running inside the desktop shell.
	envPrefix: ["VITE_", "TAURI_ENV_"],
	build: {
		// Chromium 111+ / Safari 16.4+ — the floor for Tailwind 4 and WebView2.
		target: ["es2022", "chrome111", "safari16"],
		rolldownOptions: {
			output: {
				// Stable vendor chunks: cached across app updates and loaded in parallel.
				codeSplitting: {
					groups: [
						{ name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
						{ name: "router", test: /node_modules[\\/]react-router/ },
						{ name: "motion", test: /node_modules[\\/](framer-motion|motion-dom|motion-utils)/ },
						{ name: "query", test: /node_modules[\\/]@tanstack[\\/]/ },
					],
				},
			},
		},
	},
	worker: {
		format: "es",
	},
});
