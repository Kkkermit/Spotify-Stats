import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.SITE_PORT) || 4174;
const origin = `http://127.0.0.1:${port}`;
const ci = Boolean(process.env.CI);

/**
 * The website's tests (`npm run site:test`), against its production build. Separate from the
 * app's end-to-end tests: the Pages workflow runs these when the site changes. Every test answers
 * releases.json from a fixture, so nothing depends on the real releases.
 */
export default defineConfig({
	testDir: "./e2e",
	timeout: 30_000,
	expect: { timeout: 10_000 },
	fullyParallel: true,
	forbidOnly: ci,
	retries: ci ? 1 : 0,
	reporter: ci ? [["github"], ["list"]] : "list",
	use: { baseURL: origin, screenshot: "only-on-failure" },
	projects: [
		{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } } },
		{ name: "phone", grep: /\[all sizes\]/, use: { ...devices["Pixel 7"] } },
	],
	webServer: {
		command: `${process.env.SITE_PREBUILT ? "" : "npm run site:build && "}npx vite preview --config site/vite.config.ts --port ${port}`,
		cwd: "..",
		url: origin,
		reuseExistingServer: !ci,
		timeout: 120_000,
	},
});
