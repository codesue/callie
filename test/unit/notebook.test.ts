import {
	mkdtemp,
	readdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isCleanHtml } from "../../src/cli/clean.ts";
import { importNotebook } from "../../src/cli/import.ts";
import { type Cell, readNotebook } from "../../src/cli/notebook.ts";
import { readBlocks } from "../../src/cli/source.ts";

/** A PNG of one clear pixel. */
const PNG =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const words = (source: string, more = {}) => ({
	cell_type: "markdown",
	source,
	...more,
});
const code = (source: string | string[], ...outputs: object[]) => ({
	cell_type: "code",
	source,
	outputs,
});
const print = (text: string | string[]) => ({
	output_type: "stream",
	name: "stdout",
	text,
});
const value = (data: object) => ({ output_type: "execute_result", data });
const book = (cells: object[], more = {}) =>
	JSON.stringify({ nbformat: 4, metadata: {}, cells, ...more });

const read = (...cells: object[]) => readNotebook("a.ipynb", book(cells));
const only = (...cells: object[]) =>
	read(...cells).filter(
		(cell): cell is Extract<Cell, { kind: "code" }> => cell.kind === "code",
	);

let folder = "";
let said: string[] = [];

beforeEach(async () => {
	folder = await mkdtemp(path.join(tmpdir(), "callie-import-"));
	said = [];
	vi.spyOn(console, "log").mockImplementation((text) => said.push(text));
});

afterEach(async () => {
	vi.restoreAllMocks();
	await rm(folder, { recursive: true });
});

/** Imports a notebook the way the command does. */
async function convert(source: string, to = "moons.md", tags = false) {
	const notebook = path.join(folder, "moons.ipynb");
	const file = path.join(folder, to);
	await writeFile(notebook, source);
	await importNotebook({ notebook, to: file, tags });
	return readFile(file, "utf8");
}

it("lists the packages that the code imports, by the names they install with", () => {
	const [cell] = only(
		code("import os, numpy as np\nfrom sklearn.svm import SVC\nimport cv2"),
	);
	expect(cell?.packages).toEqual(["numpy", "scikit-learn", "opencv-python"]);
	expect(cell?.notes).toEqual([]);
});

it("finds an import after another statement on its line", () => {
	const [cell] = only(
		code("import os; import pandas as pd\ntry: import scipy.stats"),
	);
	expect(cell?.packages).toEqual(["pandas", "scipy"]);
});

it("never guesses at a package it doesn't know", () => {
	const [cell] = only(code("import helpers"));
	expect(cell?.packages).toEqual([]);
	expect(cell?.notes[0]).toContain("imports helpers");
});

it("moves pip install into packages, without a version Pyodide can't have", () => {
	const cells = only(
		code("%pip install -q numpy==1.26 'snowballstemmer>=2' -r more.txt"),
		code("import numpy, snowballstemmer"),
	);
	expect(cells).toHaveLength(1);
	expect(cells[0]?.packages).toEqual(["numpy", "snowballstemmer>=2"]);
	expect(cells[0]?.notes).toEqual([]);
});

it("drops lines that only set Jupyter up", () => {
	const [plot, timed] = only(
		code("%matplotlib inline\n%load_ext autoreload\nx = 1"),
		code(
			"%%time\n%time y = 2",
			print("CPU times: 1 ms\nWall time: 2 ms\nhi\n"),
		),
	);
	expect(plot).toMatchObject({ code: "x = 1", only: undefined });
	expect(timed).toMatchObject({
		code: "y = 2",
		only: undefined,
		shown: [{ kind: "text", text: "hi\n" }],
	});
});

it("knows what only Jupyter can run", () => {
	for (const [source, name] of [
		["!ls -l", "!ls -l"],
		["%%bash\nls", "%%bash"],
		["files = !ls", "!ls"],
		["np.array?", "np.array?"],
		["get_ipython().run_line_magic('ls', '')", "get_ipython()"],
	] as const)
		expect(only(code(source))[0]?.only, source).toBe(name);
	for (const source of ["x = 7 % y", "x != y", "'50%'", "print('!')"])
		expect(only(code(source))[0]?.only, source).toBeUndefined();
});

it("uses Callie's own display()", () => {
	const cells = only(
		code("from IPython.display import display\ndisplay(1)"),
		code("from IPython.display import HTML, display\nHTML('')"),
	);
	expect(cells.map((cell) => cell.code)).toEqual([
		"display(1)",
		"from IPython.display import HTML\nHTML('')",
	]);
});

it("keeps what each cell showed, the way a block would show it", () => {
	const [loop, plot, table, model, error] = only(
		code("a", print(["1\n", "2"]), print("\r3\n")),
		code(
			"b",
			value({ "text/plain": "<Axes: xlabel='Days'>" }),
			value({ "image/png": PNG, "text/plain": "<Figure size 640x480>" }),
		),
		code(
			"c",
			value({
				"text/html":
					'<div><style>td {}</style>\n<table border="1"><tr><td onclick="x()">Io</td></tr></table>\n</div>',
				"text/plain": "    0\n0  Io",
			}),
		),
		code(
			"d",
			value({
				"text/html": "<label>LinearRegression</label><table></table>",
				"text/plain": "LinearRegression()",
			}),
		),
		code("e", { output_type: "error", ename: "KeyError", evalue: "'Io'" }),
	);
	expect(loop?.shown).toEqual([{ kind: "text", text: "1\n3\n" }]);
	expect(plot?.shown).toMatchObject([
		{ kind: "figure", picture: { type: "png", width: 1, height: 1 } },
	]);
	expect(table?.shown).toEqual([
		{
			kind: "html",
			html: "<table><tbody><tr><td>Io</td></tr></tbody></table>",
		},
	]);
	expect(model?.shown).toEqual([{ kind: "text", text: "LinearRegression()" }]);
	expect(error?.shown).toEqual([{ kind: "text", text: "KeyError: 'Io'" }]);
	expect(error?.notes[0]).toContain("ends with an error");
});

it("says when it can't read a notebook", () => {
	for (const source of [
		"{",
		"null",
		"[]",
		'{"nbformat": 3, "cells": []}',
		book([null as unknown as object]),
		book([{ ...code("1"), outputs: 5 }]),
		book([code("1", null as unknown as object)]),
		book([words("a", { attachments: { "a.png": 1 } })]),
	])
		expect(() => readNotebook("a.ipynb", source)).toThrow("callie can read");
	const metadata = { kernelspec: { language: "R" } };
	expect(() => readNotebook("a.ipynb", book([], { metadata }))).toThrow(
		"is written in R",
	);
});

const MOONS = book([
	{ cell_type: "raw", source: "---\ntitle: Moons\n---" },
	words("# Moons\n\n![Io](attachment:io.png) `a < b`\n\n$$T^2$$", {
		attachments: { "io.png": { "image/png": PNG } },
	}),
	code("import numpy as np\ndays = np.array([1.769])"),
	code(
		"print('```')\ndays < 2",
		print("```\n"),
		value({ "text/plain": "array([ True])" }),
	),
	code("!ls", print("moons.ipynb\n")),
	code("days.plot()", value({ "image/png": PNG })),
]);

it("writes Markdown that callie save reads the same way", async () => {
	const text = await convert(MOONS);
	expect(text).toContain("---\ntitle: Moons\n---\n\n# Moons");
	expect(text).toContain("![Io](moons-figures/moons-figure-1.png)");
	expect(text).toContain("```python\n!ls\n```\n\n```text\nmoons.ipynb\n```");
	const blocks = readBlocks("moons.md", text);
	expect(
		blocks.map(({ code, attributes, saved }) => [code, attributes, saved]),
	).toEqual([
		[
			"import numpy as np\ndays = np.array([1.769])",
			[
				["session", "moons"],
				["packages", "numpy"],
			],
			[],
		],
		[
			"print('```')\ndays < 2",
			[["session", "moons"]],
			[{ kind: "text", text: "```\narray([ True])" }],
		],
		[
			"days.plot()",
			[["session", "moons"]],
			[
				{
					kind: "figure",
					light: "moons-figures/moons-figure-2.png",
					dark: undefined,
					alt: "",
					width: "1",
					height: "1",
				},
			],
		],
	]);
	expect((await readdir(path.join(folder, "moons-figures"))).sort()).toEqual([
		"moons-figure-1.png",
		"moons-figure-2.png",
	]);
	const lines = text.split("\n");
	const at = (start: string) =>
		lines.findIndex((line) => line.startsWith(start)) + 1;
	const file = path.relative(process.cwd(), path.join(folder, "moons.md"));
	expect(said[0]).toBe(
		`${file}:${at("!ls") - 1}: !ls only works in Jupyter, so this is an ordinary code block.`,
	);
	expect(said[1]).toContain(`${file}:${at("<img")}: this figure has no`);
	expect(said[2]).toContain("with 3 blocks and 2 pictures.");
});

it("writes tags and pages with the same blocks", async () => {
	const plain = readBlocks("moons.md", await convert(MOONS));
	const facts = (name: string, text: string) =>
		readBlocks(name, text).map(({ code, attributes, saved }) => ({
			code,
			attributes,
			saved,
		}));
	const wanted = plain.map(({ code, attributes, saved }) => ({
		code,
		attributes,
		saved,
	}));
	const tags = await convert(MOONS, "tags.md", true);
	expect(tags).toContain('<callie-py session="moons" packages="numpy">\n\n```');
	expect(facts("tags.md", tags)).toEqual(wanted);
	const page = await convert(MOONS, "moons.html");
	expect(facts("moons.html", page)).toEqual(wanted);
	expect(page).toContain("<title>Moons</title>");
	expect(page).toContain('display="block"');
	expect(page).toContain("days &lt; 2");
});

it("moves pip install into packages when the notebook has run", () => {
	const log = print(
		"Collecting snowballstemmer\n  Downloading snowballstemmer-3.1.1.whl (89 kB)\nSuccessfully installed snowballstemmer-3.1.1\nNote: you may need to restart the kernel to use updated packages.\n",
	);
	const [alone, mixed, ...others] = only(
		code("%pip install snowballstemmer", log),
		code("import snowballstemmer"),
		code("%pip install humanize\nprint('hi')", log, print("hi\n")),
	);
	expect(alone).toMatchObject({
		code: "import snowballstemmer",
		packages: ["snowballstemmer"],
		notes: [],
	});
	expect(mixed?.packages).toEqual(["humanize"]);
	expect(mixed?.shown).toEqual([{ kind: "text", text: "hi\n" }]);
	expect(others).toEqual([]);
});

it("writes nothing from a notebook that could run a script", async () => {
	const run = "window.PWNED = 1";
	const source = book([
		words(`# Moons
<script>${run}</script>

Hi <img src=x onerror="${run}"> [a](javascript:${run}) <iframe src="//a.com">

<div title="

[b](<onmouseover=${run}//>)`),
		code(
			"%pip install a>=1```<img/src=x/onerror=PWNED=1>\n1",
			value({ "text/html": `<table onclick="${run}"><tr><td>1</table>` }),
		),
		code("2", {
			...value({ "image/png": PNG }),
			metadata: { "image/png": { width: `1" onload="${run}`, height: 2 } },
		}),
		code("3", value({ "image/svg+xml": `<svg><script>${run}</script></svg>` })),
		code("4", value({ "image/png": "c2hvcnQ=", "text/plain": ["a", 5] })),
		code("!ls \u001b]0;PWNED\u0007"),
	]);
	const page = await convert(source, "moons.html");
	expect(
		isCleanHtml(page.slice(page.indexOf("<main>"), page.indexOf("<callie-py"))),
	).toBe(true);
	const text = await convert(source, "other.md");
	for (const written of [page, text]) {
		expect(written).not.toMatch(/<script>|<iframe|\son(?:error|load|click)=/);
		expect(written).toContain('width="1" height="1"');
	}
	expect(said.join("\n")).toContain("left out <script>, onerror, ");
	expect(said.join("\n")).toContain("has an SVG that can do more than draw");
	// A terminal takes orders from these.
	// biome-ignore lint/suspicious/noControlCharactersInRegex: that's the point
	expect(said.join("")).not.toMatch(/[\u0007\u001b]/);
	expect(await readdir(path.join(folder, "moons-figures"))).toEqual([
		"moons-figure-1.png",
	]);
});

it("takes a page's settings, and nothing after them", async () => {
	const raw = (source: string) => book([{ cell_type: "raw", source }]);
	expect(await convert(raw("---\ntitle: Moons\n---"), "a.md")).toBe(
		"---\ntitle: Moons\n---\n",
	);
	const more = "---\ntitle: Moons\n---\n<script>1</script>\n---";
	expect(await convert(raw(more), "b.md")).toBe("");
	// Some sites would run these.
	const js = await convert(book([words("---js\n{ a: 1 }\n---")]), "c.md");
	expect(js).toMatch(/^\\---js/);
});

it("doesn't write through a link that someone left in its way", async () => {
	const outside = path.join(folder, "outside.md");
	await symlink(outside, path.join(folder, "moons.md"));
	await expect(convert(MOONS)).rejects.toThrow("is already there");
	expect(await readdir(folder)).not.toContain("outside.md");
});

it("never replaces a file", async () => {
	await convert(MOONS);
	await expect(convert(MOONS)).rejects.toThrow("is already there");
	const picture = path.join(folder, "moons-figures/moons-figure-2.png");
	await writeFile(picture, "mine");
	await expect(convert(MOONS, "b.md")).rejects.toThrow("is already there");
	expect(await readFile(picture, "utf8")).toBe("mine");
	expect(await readdir(folder)).not.toContain("b.md");
});

it("names the page after the notebook's first heading", async () => {
	const page = await convert(book([words("# Moons & <planets>")]), "a.html");
	expect(page).toContain("<title>Moons &amp; &lt;planets&gt;</title>");
});
