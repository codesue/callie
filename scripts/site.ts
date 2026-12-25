// Builds the project page into _site/ with Bartleby, then adds the figures in
// scripts/widgets/ and Callie's own files.

import { execFileSync } from "node:child_process";
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const site = path.join(root, "_site");

// Bartleby lists files from earlier builds but doesn't delete them, so start over.
await rm(site, { recursive: true, force: true });
execFileSync("npx", ["bartleby", "build", "site"], {
	cwd: root,
	stdio: "inherit",
});
// They aren't in site/index.md, because markdownlint reads their Python comments
// as headings.
const page = path.join(site, "index.html");
let html = await readFile(page, "utf8");
const widgets = path.join(root, "scripts/widgets");
for (const name of await readdir(widgets)) {
	const widget = await readFile(path.join(widgets, name), "utf8");
	const marker = `<div class="wide" data-widget="${path.parse(name).name}"></div>`;
	const [before, after] = html.split(marker);
	if (after === undefined) throw new Error(`site/index.md has no ${marker}`);
	html = before + widget.trimEnd() + after;
}
await writeFile(page, html);

// The HTML that the demo shows should work anywhere, so it loads Callie from the
// CDN address in the README. The page still loads its own copy.
const readme = await readFile(path.join(root, "README.md"), "utf8");
const [address] = /https:\/\/cdn[^"\s]*\/callie\.js/.exec(readme) ?? [];
if (!address) throw new Error("README.md has no CDN address for Callie");
const demo = path.join(site, "demo.js");
const script = await readFile(demo, "utf8");
const local = 'src="callie/callie.js"';
if (!script.includes(local)) throw new Error(`site/demo.js has no ${local}`);
await writeFile(demo, script.replace(local, `src="${address}"`));

await cp(path.join(root, "dist"), path.join(site, "callie"), {
	recursive: true,
});
