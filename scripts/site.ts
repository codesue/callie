// Builds the project page into _site/ with Bartleby, then adds Callie's own
// files and the PyTorch wheel, which this repo doesn't keep a copy of.

import { execFileSync } from "node:child_process";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TORCH_WHEEL, torchWheel } from "./torch-wheel.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const site = path.join(root, "_site");

// Bartleby leaves files from earlier builds, so start over.
await rm(site, { recursive: true, force: true });
execFileSync("npx", ["bartleby", "build", "site"], {
	cwd: root,
	stdio: "inherit",
});
await cp(path.join(root, "dist"), path.join(site, "callie"), {
	recursive: true,
});
await mkdir(path.join(site, "wheels"), { recursive: true });
await writeFile(path.join(site, "wheels", TORCH_WHEEL), await torchWheel());
