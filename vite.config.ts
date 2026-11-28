import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Spotify no longer accepts "localhost" redirect URIs, so the dev server is pinned to the
// loopback IP literal. Register http://127.0.0.1:5173/callback in the Spotify dashboard.
export default defineConfig({
	plugins: [react(), tailwindcss()],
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
		sourcemap: false,
		chunkSizeWarningLimit: 500,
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
