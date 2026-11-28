import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against the production build in demo mode (no Spotify account or
 * network needed). Three form factors: laptop, tablet and phone.
 */
export default defineConfig({
	testDir: "./e2e",
	timeout: 45_000,
	expect: { timeout: 10_000 },
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? [["github"], ["list"]] : "list",
	use: {
		baseURL: "http://127.0.0.1:4173",
		trace: "off",
		screenshot: "only-on-failure",
	},
	projects: [
		{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } } },
		{ name: "tablet", use: { ...devices["Desktop Chrome"], viewport: { width: 820, height: 1180 }, hasTouch: true } },
		{ name: "phone", use: { ...devices["Pixel 7"] } },
	],
	webServer: {
		command: "npm run build && npm run preview",
		url: "http://127.0.0.1:4173",
		reuseExistingServer: !process.env.CI,
		timeout: 180_000,
	},
});
