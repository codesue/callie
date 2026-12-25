import { defineConfig } from "@playwright/test";
import callie from "../../playwright.config.ts";

const { CALLIE_PYTHON = "python3" } = process.env;
const url = "http://localhost:4175";

export default defineConfig({
	...callie,
	testDir: ".",
	use: { ...callie.use, baseURL: url },
	webServer: {
		command: `${CALLIE_PYTHON} -m http.server 4175 --directory ../..`,
		url: `${url}/dist/callie.js`,
		reuseExistingServer: true,
	},
});
