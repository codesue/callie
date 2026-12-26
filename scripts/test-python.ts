// Runs the Python tests of runner.py. They need the packages in
// test/requirements.txt, so they use the same Python as the browser tests.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const { CALLIE_PYTHON = "python3" } = process.env;
const { status, error } = spawnSync(
	CALLIE_PYTHON,
	["-B", "-m", "unittest", "discover", "-s", "test/python"],
	{ cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "inherit" },
);
if (error) throw error;
process.exitCode = status ?? 1;
