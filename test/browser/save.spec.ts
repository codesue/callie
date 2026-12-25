// The callie save command, run the way an author would run it.

import { execFile } from "node:child_process";
import {
	cp,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test as plainTest } from "@playwright/test";

const root = fileURLToPath(new URL("../..", import.meta.url));
const PYODIDE = 'pyodide-src="http://localhost:4173/pyodide/"';

interface Site {
	folder: string;
	write(name: string, text: string): Promise<void>;
	read(name: string): Promise<string>;
	callie(...args: string[]): Promise<{ code: number; said: string }>;
}

const test = plainTest.extend<{ site: Site }>({
	// biome-ignore lint/correctness/noEmptyPattern: Playwright needs the braces
	site: async ({}, use) => {
		const folder = await mkdtemp(path.join(tmpdir(), "callie-save-"));
		await use({
			folder,
			write: (name, text) => writeFile(path.join(folder, name), text),
			read: (name) => readFile(path.join(folder, name), "utf8"),
			callie: (...args) =>
				new Promise((done) => {
					execFile(
						process.execPath,
						[path.join(root, "tools/callie.js"), ...args],
						{ cwd: folder },
						(error, stdout, stderr) =>
							done({
								code: error ? Number(error.code) : 0,
								said: (stdout + stderr).trim(),
							}),
					);
				}),
		});
		await rm(folder, { recursive: true });
	},
});

// The command always uses Chromium, so testing it in the others adds nothing.
test.skip(({ browserName }) => browserName !== "chromium");

test("saves what each block shows, and then finds nothing to change", async ({
	site,
}) => {
	await site.write(
		"moons.md",
		`# Moons

\`\`\`python run session=moons ${PYODIDE}
days = 16.689
print("Callisto")
days
\`\`\`

\`\`\`python run session=moons ${PYODIDE}
365 // days
\`\`\`

\`\`\`output
Something old
\`\`\`

The end.
`,
	);
	await site.write(
		"page.html",
		`<!DOCTYPE html>
<script type="module" src="http://localhost:4173/dist/callie.js"></script>
<callie-py ${PYODIDE}>
  print("1 < 2")
</callie-py>
`,
	);
	const checked = await site.callie("save", "--check", "moons.md");
	expect(checked.code).toBe(1);
	expect(checked.said).toBe(`moons.md:3: out of date. It has no saved output.
moons.md:9: out of date. Line 1 differs.
  saved: Something old
  now:   21.0

2 blocks: 2 out of date.
Run the same command without --check to update them.`);
	expect(await site.read("moons.md")).toContain("Something old");

	const saved = await site.callie("save", "moons.md", "page.html");
	expect(saved.said).toContain("3 blocks: 3 saved.");
	expect(saved.code).toBe(0);
	const text = await site.read("moons.md");
	expect(text).toContain(
		"```\n\n```output\nCallisto\n16.689\n```\n\n```python",
	);
	expect(text).toContain("```\n\n```output\n21.0\n```\n\nThe end.\n");
	expect(await site.read("page.html")).toContain(
		'  print("1 < 2")\n  <pre slot="output"><samp>1 &lt; 2</samp></pre>\n</callie-py>',
	);

	const again = await site.callie("save", "--check", "moons.md", "page.html");
	expect(again.said).toContain("3 blocks: 3 up to date.");
	expect(again.code).toBe(0);
	expect(await site.read("moons.md")).toBe(text);
});

test("saves a figure for light pages and one for dark", async ({ site }) => {
	const code = `\`\`\`python run packages=matplotlib ${PYODIDE}
import matplotlib.pyplot as plt
plt.figure(figsize=(2, 1))
plt.plot([1, 2])
print("drawn")
\`\`\`
`;
	await site.write("waves.md", code);
	const first = await site.callie("save", "waves.md");
	expect(first.said).toContain("waves.md:1: saved text and a figure");
	expect(first.said).toContain("figure 1 has no description");
	const written = await site.read("waves.md");
	expect(written).toMatch(
		/<source srcset="waves-figure-1-dark.png" .*\n<img src="waves-figure-1.png" width="\d+" height="\d+" alt="">/,
	);
	const picture = (name: string) => readFile(path.join(site.folder, name));
	const light = await picture("waves-figure-1.png");
	const dark = await picture("waves-figure-1-dark.png");
	expect(light.equals(dark)).toBe(false);

	// The author describes it, and swaps in a figure that no longer fits.
	await site.write(
		"waves.md",
		written.replace('alt=""', 'alt="A line"').replaceAll("waves-", "old-"),
	);
	await writeFile(path.join(site.folder, "old-figure-1.png"), dark);
	await writeFile(path.join(site.folder, "old-figure-1-dark.png"), dark);
	const check = await site.callie("save", "--check", "waves.md");
	expect(check.said).toContain(
		"out of date. old-figure-1.png looks different.",
	);
	expect(check.code).toBe(1);
	expect((await picture("old-figure-1.png")).equals(dark)).toBe(true);

	const last = await site.callie("save", "waves.md");
	expect(last.said).not.toContain("no description");
	expect(await site.read("waves.md")).toContain('alt="A line"');
	expect((await picture("old-figure-1.png")).equals(light)).toBe(true);
	expect((await readdir(site.folder)).length).toBe(5);
});

test("leaves a block alone when it can't save it", async ({ site }) => {
	const source = `\`\`\`python run ${PYODIDE}
1 / 0
\`\`\`

\`\`\`output
Something old
\`\`\`

\`\`\`python run jupyter-url="http://localhost:9"
1
\`\`\`

\`\`\`python run ${PYODIDE}
import random
random.random()
\`\`\`

\`\`\`output keep
0.5
\`\`\`

\`\`\`python run ${PYODIDE}
input("Moon? ")
\`\`\`
`;
	await site.write("a.md", source);
	const { code, said } = await site.callie("save", "a.md");
	expect(said).toBe(`a.md:1: not saved: ZeroDivisionError: division by zero
a.md:9: skipped, because it runs on localhost:9. Save its output by hand.
a.md:13: kept as you wrote it
a.md:22: not saved: it asks a question with input(). Write its output by hand, with data-keep on it.

4 blocks: 2 skipped, 2 with a problem.`);
	expect(code).toBe(1);
	expect(await site.read("a.md")).toBe(source);
});

test("runs the blocks on the page they belong to", async ({ site }) => {
	await site.write("a.md", '```python run\nprint("a")\n```\n');
	await site.write(
		"other.html",
		`<!DOCTYPE html>
<script type="module" src="http://localhost:4173/dist/callie.js"></script>
<callie-py ${PYODIDE}>print("b")</callie-py>`,
	);
	const other = await site.callie("save", "a.md", "--page", "other.html");
	expect(other.said).toContain("a.md:1: This code isn't on the page.");
	expect(other.code).toBe(1);

	await site.write("plain.html", "<!DOCTYPE html><title>Plain</title>");
	const plain = await site.callie("save", "a.md", "--page", "plain.html");
	expect(plain.said).toMatch(
		/plain\.html doesn't load Callie, so its blocks can't run\.\nAdd Callie's script/,
	);
	expect(plain.code).toBe(2);
});

test("says what's wrong with what was typed", async ({ site }) => {
	await site.write("a.md", "# Nothing here\n");
	const says = async (...args: string[]) => {
		const { code, said } = await site.callie(...args);
		expect(code).toBe(2);
		return said;
	};
	expect(await says("save")).toContain("callie save needs a file.");
	expect(await says("save", "a.md")).toContain("Found no blocks in a.md.");
	expect(await says("save", "b.md")).toContain("There's no file called b.md.");
	expect(await says("save", ".")).toContain(". is a folder.");
	expect(await says("save", "a.md", "--chek")).toContain("--chek");
	expect(await says("sav")).toContain("callie has no command called sav.");
	expect((await site.callie("save", "--help")).code).toBe(0);
});

test("says how to get Playwright", async ({ site }) => {
	// Away from this repo, there's no Playwright to find.
	for (const name of ["tools", "dist"])
		await cp(path.join(root, name), path.join(site.folder, name), {
			recursive: true,
		});
	await site.write("package.json", '{ "type": "module" }');
	await site.write("a.md", "```python run\n1\n```\n");
	const { code, said } = await new Promise<{ code: number; said: string }>(
		(done) =>
			execFile(
				process.execPath,
				["tools/callie.js", "save", "a.md"],
				{ cwd: site.folder, env: { ...process.env, NODE_PATH: "" } },
				(error, _, stderr) =>
					done({ code: Number(error?.code), said: stderr.trim() }),
			),
	);
	expect(said).toBe(
		"callie save runs your code in a browser, and it needs Playwright to open one.\nRun npm install --save-dev playwright, then npx playwright install chromium.",
	);
	expect(code).toBe(2);
});
