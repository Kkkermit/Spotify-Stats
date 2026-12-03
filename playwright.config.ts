import { defineConfig, devices } from "@playwright/test";

/** E2E_PORT runs the suite on another port, so several runs can share a machine. */
const port = Number(process.env.E2E_PORT) || 4173;
const origin = `http://127.0.0.1:${port}`;
const ci = Boolean(process.env.CI);

/**
 * Tablet and phone run app.spec.ts (every page at every size) and, from the other specs, the tests
 * whose title says "[all sizes]"; the rest run on the desktop project alone. They're filtered out
 * here rather than skipped inside each test, so they're never queued, and CI's shards split only
 * tests that run. Playwright matches these against "<project> <file> <describe titles> <title>".
 */
const ALL_SIZES = [/\[all sizes\]/, /(^| )app\.spec\.ts /];

/**
 * End-to-end tests run against the production build in demo mode (no Spotify account or
 * network needed). Three form factors: laptop, tablet and phone.
 */
export default defineConfig({
	testDir: "./e2e",
	timeout: 45_000,
	expect: { timeout: 10_000 },
	fullyParallel: true,
	forbidOnly: ci,
	retries: ci ? 1 : 0,
	// Two browsers per CI job (half of a 4-core runner): the waves render in software, and the
	// timing and pixel checks need the rest of the machine.
	workers: ci ? 2 : undefined,
	reporter: ci ? [["github"], ["list"]] : "list",
	use: {
		baseURL: origin,
		screenshot: "only-on-failure",
	},
	projects: [
		{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } } },
		{
			name: "tablet",
			grep: ALL_SIZES,
			use: { ...devices["Desktop Chrome"], viewport: { width: 820, height: 1180 }, hasTouch: true },
		},
		{ name: "phone", grep: ALL_SIZES, use: { ...devices["Pixel 7"] } },
	],
	webServer: {
		// CI builds once and gives every end-to-end job that dist/ (E2E_PREBUILT); otherwise the
		// tests build what is checked out.
		command: `${process.env.E2E_PREBUILT ? "" : "npm run build && "}npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
		url: origin,
		reuseExistingServer: !ci,
		timeout: 180_000,
	},
});
