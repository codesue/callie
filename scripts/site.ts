// Builds the project page into _site/ with Bartleby, then adds the demo, Callie's
// own files, and the PyTorch wheel, which this repo doesn't keep a copy of.

import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TORCH_WHEEL, torchWheel } from "./torch-wheel.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const site = path.join(root, "_site");

// Bartleby lists files from earlier builds but doesn't delete them, so start over.
await rm(site, { recursive: true, force: true });
execFileSync("npx", ["bartleby", "build", "site"], {
	cwd: root,
	stdio: "inherit",
});
// The demo isn't in site/index.md, because markdownlint reads its Python comments
// as headings.
const page = path.join(site, "index.html");
const demo = await readFile(
	path.join(root, "scripts/widgets/demo.html"),
	"utf8",
);
const marker = '<div class="wide" data-widget="demo"></div>';
const [before, after] = (await readFile(page, "utf8")).split(marker);
if (after === undefined) throw new Error(`site/index.md has no ${marker}`);
await writeFile(page, before + demo.trimEnd() + after);

await cp(path.join(root, "dist"), path.join(site, "callie"), {
	recursive: true,
});
await mkdir(path.join(site, "wheels"), { recursive: true });
await writeFile(path.join(site, "wheels", TORCH_WHEEL), await torchWheel());
