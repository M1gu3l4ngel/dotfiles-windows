import { defineConfig, devices } from "@playwright/test";

// Browser tests: what only a real browser and the real server show. A business rule goes to the
// unit tests, which are faster and say better what broke.
//
// Playwright starts the server with the command below and stops it when the run ends.

const IS_CI = Boolean(process.env.CI);
const BASE_URL = `http://localhost:${process.env.PORT ?? 3000}`;

export default defineConfig({
	testDir: "e2e",
	fullyParallel: true,
	// Playwright recommends one worker in CI, whose runners have few cores.
	workers: IS_CI ? 1 : undefined,
	// A test that only passes on a retry hides a defect.
	retries: 0,
	forbidOnly: IS_CI,
	// A run that hangs ends by itself instead of spending the job's minutes.
	globalTimeout: IS_CI ? 15 * 60_000 : undefined,
	reporter: IS_CI ? [["github"], ["list"]] : "list",
	use: {
		baseURL: BASE_URL,
		// Without a limit, an action waits for a missing element until the whole test times out.
		actionTimeout: 15_000,
		// Open it with `pnpm exec playwright show-trace <file>`: each step with its page and console.
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
	},
	projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
	webServer: {
		command: "pnpm start",
		url: BASE_URL,
		reuseExistingServer: !IS_CI,
	},
});
