import { defineConfig, devices } from "@playwright/test";

const { CALLIE_BROWSERS = "chromium", HTTPS_PROXY } = process.env;

const projects = {
	chromium: { ...devices["Desktop Chrome"] },
	firefox: { ...devices["Desktop Firefox"] },
	webkit: { ...devices["Desktop Safari"] },
};

export default defineConfig({
	testDir: "test/browser",
	timeout: 90_000,
	expect: { timeout: 20_000 },
	fullyParallel: true,
	// Each test starts its own Python, which keeps a core busy.
	workers: 3,
	forbidOnly: Boolean(process.env.CI),
	reporter: process.env.CI ? [["github"], ["list"]] : "list",
	use: {
		baseURL: "http://localhost:4173",
		actionTimeout: 15_000,
		// Behind a proxy, everything but the test server goes through it.
		...(HTTPS_PROXY
			? { proxy: { server: HTTPS_PROXY, bypass: "localhost" } }
			: {}),
	},
	projects: CALLIE_BROWSERS.split(",").map((name) => ({
		name,
		use: projects[name as keyof typeof projects],
	})),
	webServer: {
		command: "node scripts/serve.ts",
		url: "http://localhost:4173/dist/callie.js",
		reuseExistingServer: true,
	},
});
