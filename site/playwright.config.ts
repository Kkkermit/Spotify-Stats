import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.SITE_PORT) || 4174;
const origin = `http://127.0.0.1:${port}`;
const ci = Boolean(process.env.CI);

/**
 * The website's tests (`npm run site:test`). They build it with a fixture release list
 * (e2e/releases.json) into site/dist-test, so they never depend on the repository's real tags.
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
		command: `npx vite build --config site/vite.config.ts --outDir dist-test && npx vite preview --config site/vite.config.ts --outDir dist-test --port ${port}`,
		cwd: "..",
		env: { SITE_RELEASES: "site/e2e/releases.json" },
		url: origin,
		reuseExistingServer: !ci,
		timeout: 120_000,
	},
});
