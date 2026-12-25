// What the docs say about sizes, versions, and each other.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import lock from "pyodide/pyodide-lock.json" with { type: "json" };
import { expect, it } from "vitest";
import { PYODIDE_FILES, PYODIDE_VERSION } from "../../src/pyodide.generated.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const DOCS = [
	...["README.md", "AGENTS.md", "CHANGELOG.md", "RELEASING.md"],
	...["site/index.md", "binder/README.md", "experiments/pytorch/README.md"],
	...readdirSync(path.join(root, "docs"))
		.filter((name) => name.endsWith(".md"))
		.map((name) => `docs/${name}`),
];
const everywhere = DOCS.map(read).join("\n");
/** Every number that a pattern finds in the docs, once each. */
const said = (pattern: RegExp) => [
	...new Set([...everywhere.matchAll(pattern)].map(([, number]) => number)),
];

it("gives the sizes that readers download", () => {
	const size = (name: string) =>
		`${Math.round(gzipSync(readFileSync(path.join(root, "dist", name))).length / 1000)}`;
	expect(said(/script is (\d+) KB/g)).toEqual([size("callie.js")]);
	expect(said(/It's (\d+) KB gzipped/g)).toEqual([size("callie-editor.js")]);
	const python =
		PYODIDE_FILES.reduce((sum, { download }) => sum + download, 0) / 1e6;
	expect(said(/(?:Python is a|which is) (\d+) MB/g)).toEqual([
		python.toFixed(0),
	]);
	expect(said(/downloads (\S+) MB from jsDelivr/g)).toEqual([
		python.toFixed(1),
	]);
});

it("names the versions that Callie uses", () => {
	expect(said(/\b(31\d\.\d+\.\d+)(?![-.\w])/g)).toEqual([PYODIDE_VERSION]);
	expect(said(/which is Python (\S+) compiled/g)).toEqual([lock.info.python]);
});

it("has a page or a heading behind every link to this repo", () => {
	const anchors = (file: string) =>
		[...read(file).matchAll(/^#+ (.+)$/gm)].map(([, heading = ""]) =>
			heading
				.toLowerCase()
				.replace(/[^\p{L}\p{N} -]/gu, "")
				.replaceAll(" ", "-"),
		);
	const here = "https://github.com/codesue/callie";
	const raw =
		"https://raw.githubusercontent.com/codesue/callie/refs/heads/main/";
	let links = 0;
	for (const file of DOCS) {
		const text = read(file).replace(/^( *)(`{3,}).*?^\1\2$/gms, "");
		for (const [, to = ""] of text.matchAll(/(?:\]\(|href=")([^)"\s]+)/g)) {
			const own = to
				.replace(raw, "/")
				.replace(here, "")
				.replace(/^\/blob\/main\//, "/");
			if (/^https?:/.test(own) || /^\/(issues|releases)/.test(own)) continue;
			const [name = "", anchor] = own.split("#");
			const target = own.startsWith("/")
				? name.slice(1)
				: name && path.join(path.dirname(file), name);
			const page = target || (to.startsWith(here) ? "README.md" : file);
			expect(existsSync(path.join(root, page)), `${file}: ${to}`).toBe(true);
			if (anchor) expect(anchors(page), `${file}: ${to}`).toContain(anchor);
			links++;
		}
	}
	expect(links).toBeGreaterThan(30);
});

// The release takes this file out, after it applies it.
it.runIf(existsSync(path.join(root, "first-release.patch")))(
	"can still apply the patch for the first release",
	() => {
		execFileSync("git", ["apply", "--check", "first-release.patch"], {
			cwd: root,
			stdio: "pipe",
		});
	},
);
