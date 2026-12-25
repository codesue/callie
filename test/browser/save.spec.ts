// The callie command, run the way an author would run it.

import { execFile } from "node:child_process";
import {
	cp,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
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
			write: async (name, text) => {
				const file = path.join(folder, name);
				await mkdir(path.dirname(file), { recursive: true });
				await writeFile(file, text);
			},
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

\`\`\`python run hide-output ${PYODIDE}
6 * 7
\`\`\`

\`\`\`python run hide-output ${PYODIDE}
1 / 0
\`\`\`

\`\`\`python run ${PYODIDE}
input("Moon? ")
\`\`\`
`;
	await site.write("a.md", source);
	const { code, said } = await site.callie("save", "a.md");
	expect(said).toBe(`a.md:1: not saved: ZeroDivisionError: division by zero
  To show this error on purpose, write it as the output yourself, and add keep to that.
a.md:9: skipped, because it runs on localhost:9. Save its output by hand.
a.md:13: kept as you wrote it
a.md:22: skipped, because it has hide-output
a.md:26: skipped, because it has hide-output. When it runs, it fails: ZeroDivisionError: division by zero
a.md:30: not saved: it asks a question with input(), and nobody is there to answer.
  Write its output by hand, and add keep to that.

6 blocks: 4 skipped, 2 with a problem.`);
	expect(code).toBe(1);
	expect(await site.read("a.md")).toBe(source);
});

test("takes out an output that hide-output hides", async ({ site }) => {
	const block = `\`\`\`python run hide-output ${PYODIDE}\n6 * 7\n\`\`\`\n`;
	await site.write("a.md", `${block}\n\`\`\`output\n42\n\`\`\`\n`);
	const checked = await site.callie("save", "--check", "a.md");
	expect(checked.said).toContain("a.md:1: out of date. It has hide-output");
	expect(checked.code).toBe(1);
	const { code, said } = await site.callie("save", "a.md");
	expect(said).toContain("a.md:1: took out its output");
	expect(code).toBe(0);
	expect((await site.read("a.md")).trim()).toBe(block.trim());
});

test("finds files by a pattern, and creates the folder for figures", async ({
	site,
}) => {
	const figure = `\`\`\`python run packages=matplotlib ${PYODIDE}\nimport matplotlib.pyplot as plt\nplt.plot([1, 2])\n\`\`\`\n`;
	await site.write("posts/a.md", figure);
	await site.write(
		"posts/2026/b.md",
		`\`\`\`python run ${PYODIDE}\n2\n\`\`\`\n`,
	);
	await site.write("posts/node_modules/c.md", "```python run\n3\n```\n");
	const save = ["save", "posts/**/*.md", "--figures", "public/images"];
	const checked = await site.callie(...save, "--check");
	expect(checked.said).toContain("2 blocks: 2 out of date.");
	expect((await site.callie("save", "public/*.md")).said).toContain(
		"No files match public/*.md.",
	);
	const { code, said } = await site.callie(...save);
	expect(said).toContain("2 blocks: 2 saved.");
	expect(code).toBe(0);
	expect(await site.read("posts/a.md")).toContain(
		'src="/images/a-figure-1.png"',
	);
	expect(await site.read("public/images/a-figure-1.png")).toContain("PNG");
	expect((await site.callie(...save, "--check")).code).toBe(0);
});

test("runs a page in a hidden folder", async ({ site }) => {
	await site.write(
		".site/a.html",
		`<script type="module" src="http://localhost:4173/dist/callie.js"></script>\n<callie-py pyodide-src="http://localhost:4173/pyodide/">6 * 7</callie-py>\n`,
	);
	const { said } = await site.callie("save", ".site/a.html");
	expect(said).toContain("1 block: 1 saved.");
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

test("saves from a page that a site builder wrote", async ({ site }) => {
	const code = "import matplotlib.pyplot as plt\nplt.plot([1, 2]);";
	const at = (name: string) => path.join(site.folder, name);
	for (const folder of ["src/pages", "public/pics", "dist/moons"])
		await mkdir(at(folder), { recursive: true });
	await cp(path.join(root, "dist"), at("dist/_astro"), { recursive: true });
	await site.write("src/pages/moons.md", `\`\`\`python run\n${code}\n\`\`\`\n`);
	await site.write(
		"dist/moons/index.html",
		`<!DOCTYPE html><title>Moons</title><a href="/index.html">Home</a>
<script type="module" src="/_astro/callie.js"></script>
<callie-py packages="matplotlib" ${PYODIDE}><pre><code>${code}</code></pre></callie-py>`,
	);
	const args = ["src/pages/moons.md", "--page", "dist/moons/index.html"];
	const saved = await site.callie("save", ...args, "--figures", "public/pics");
	expect(saved.said).toContain("1 block: 1 saved.");
	expect(await site.read("src/pages/moons.md")).toContain(
		'src="/pics/moons-figure-1.png"',
	);
	expect(await readdir(at("public/pics"))).toContain("moons-figure-1.png");
	await cp(at("public/pics"), at("dist/pics"), { recursive: true });
	const checked = await site.callie("save", "--check", ...args);
	expect(checked.said).toContain("1 block: 1 up to date.");
	// A copy in the built site doesn't hide that the file is gone.
	await rm(at("public/pics/moons-figure-1.png"));
	const gone = await site.callie("save", "--check", ...args);
	expect(gone.said).toContain("/pics/moons-figure-1.png is missing.");
	await site.callie("save", ...args);
	expect(await readdir(at("public/pics"))).toContain("moons-figure-1.png");
});

test("saves from a page on a site with a base, and finds its figures", async ({
	site,
}) => {
	const code = "import matplotlib.pyplot as plt\nplt.plot([1, 2]);";
	const at = (name: string) => path.join(site.folder, name);
	for (const folder of ["src", "public/pics", "dist/moons"])
		await mkdir(at(folder), { recursive: true });
	await cp(path.join(root, "dist"), at("dist/_astro"), { recursive: true });
	await site.write(
		"src/moons.md",
		`\`\`\`python run\n${code}\n\`\`\`\n\n<img slot="output" src="/blog/pics/mine.png" alt="A line">\n`,
	);
	await site.write(
		"dist/moons/index.html",
		`<!DOCTYPE html><title>Moons</title>
<script type="module" src="/blog/_astro/callie.js"></script>
<callie-py packages="matplotlib" ${PYODIDE}><pre><code>${code}</code></pre></callie-py>`,
	);
	const args = ["src/moons.md", "--page", "dist/moons/index.html"];
	const { said } = await site.callie("save", ...args);
	expect(said).toContain("1 block: 1 saved.");
	expect(await readdir(at("public/pics"))).toEqual(["mine.png"]);
	expect((await site.callie("save", "--check", ...args)).code).toBe(0);
});

test("never writes outside the site, or shows code its hidden files", async ({
	site,
}) => {
	const at = (name: string) => path.join(site.folder, name);
	await mkdir(at("site/sub"), { recursive: true });
	await site.write("mine.png", "mine");
	await site.write("site/.env", "SECRET=1");
	await site.write("site/data.txt", "moons");
	await symlink(site.folder, at("site/link"));
	const draw = `\`\`\`python run packages=matplotlib ${PYODIDE}
import matplotlib.pyplot as plt
plt.plot([1, 2]);
\`\`\``;
	const places = [
		"../mine.png",
		"/../mine.png",
		"/%2e%2e/new.png",
		"link/a.png",
	];
	const save = (...args: string[]) =>
		new Promise<string>((done) =>
			execFile(
				process.execPath,
				[path.join(root, "tools/callie.js"), "save", ...args],
				{ cwd: at("site") },
				(_, stdout, stderr) => done(stdout + stderr),
			),
		);
	await Promise.all(
		places.map(async (address, i) => {
			await site.write(
				`site/${i}.md`,
				`${draw}\n\n<img slot="output" src="${address}" alt="A">\n`,
			);
			expect(await save(`${i}.md`)).toContain(
				`${i}.md uses ${address}, which is outside the folder you're in.`,
			);
		}),
	);
	expect((await readdir(site.folder)).sort()).toEqual(["mine.png", "site"]);
	expect(await site.read("mine.png")).toBe("mine");

	await site.write(
		"site/reads.md",
		`\`\`\`python run ${PYODIDE}
from js import location
from pyodide.http import pyfetch
names = ["data.txt", ".env", "sub/../.env", "..%2fmine.png", "%zz"]
[(await pyfetch(f"{location.origin}/{name}")).status for name in names]
\`\`\`
`,
	);
	expect(await save("reads.md")).toContain("1 saved");
	expect(await site.read("site/reads.md")).toContain(
		"[200, 404, 404, 404, 404]",
	);
});

test("says what to do about an error", async ({ site }) => {
	const run = (code: string) =>
		`\`\`\`python run session=a ${PYODIDE}\n${code}\n\`\`\`\n`;
	await site.write(
		"a.md",
		[
			"import snowballstemmer",
			"open('a.csv')",
			"from urllib.request import urlopen\nurlopen('https://example.com')",
			"moons",
		]
			.map(run)
			.join("\n"),
	);
	const { said } = await site.callie("save", "a.md");
	expect(
		said,
	).toContain(`a.md:1: not saved: ModuleNotFoundError: No module named 'snowballstemmer'
  Add the package that it comes from to packages.
a.md:5: not saved: FileNotFoundError: [Errno 44] No such file or directory: 'a.csv'
  A browser can't see the files on your computer. Load it by its web address with open_url from pyodide.http, or put the data in the code.
a.md:9: not saved: RuntimeError: TLS not supported in this environment
  Python in a browser can't open its own connections. Load the address with open_url from pyodide.http first.
a.md:14: not saved: NameError: name 'moons' is not defined
  The block on line 1 shares its variables, and it failed first. Fix that one.`);

	await site.write(
		"b.html",
		'<!DOCTYPE html><script type="module" src="callie/callie.js"></script><callie-py>1</callie-py>',
	);
	const missing = await site.callie("save", "b.html");
	expect(missing.said).toMatch(
		/couldn't load http\S+\/callie\/callie\.js, so its blocks can't run/,
	);
});

test("doesn't save into a paragraph", async ({ site }) => {
	const source = `<p>Try <callie-py ${PYODIDE}>print("hi")</callie-py></p>\n<script type="module" src="http://localhost:4173/dist/callie.js"></script>`;
	await site.write("a.html", source);
	const { code, said } = await site.callie("save", "a.html");
	expect(said).toContain("a.html:1: not saved: it's in a paragraph");
	expect(code).toBe(1);
	expect(await site.read("a.html")).toBe(source);
});

const NOTEBOOK = JSON.stringify({
	nbformat: 4,
	metadata: { kernelspec: { language: "python" } },
	cells: [
		{ cell_type: "markdown", source: "# Moons\n\n$$T^2 = a^3$$" },
		{
			cell_type: "code",
			source: "%matplotlib inline\nimport matplotlib.pyplot as plt",
			outputs: [],
		},
		{
			cell_type: "code",
			source: "days = [1.769, 3.551]\ndisplay(days)\nprint('<b>')",
			outputs: [
				{
					output_type: "display_data",
					data: { "text/plain": "[1.769, 3.551]" },
				},
				{ output_type: "stream", name: "stdout", text: "<b>\n" },
			],
		},
		{
			cell_type: "code",
			source: "plt.plot(days);",
			outputs: [
				{
					output_type: "display_data",
					data: {
						// One clear pixel, which is out of date.
						"image/png":
							"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
					},
				},
			],
		},
	],
});

test("turns a notebook into Markdown that it can keep up to date", async ({
	site,
}) => {
	await site.write("moons.ipynb", NOTEBOOK);
	const { code, said } = await site.callie("import", "moons.ipynb");
	expect(said).toContain("Wrote moons.md, with 3 blocks and 1 picture.");
	expect(code).toBe(0);
	const text = await site.read("moons.md");
	await site.write(
		"moons.md",
		text.replaceAll("python run", `python run ${PYODIDE}`),
	);
	const checked = await site.callie("save", "--check", "moons.md");
	expect(checked.said).toContain("3 blocks: 1 out of date, 2 up to date.");
	expect((await site.callie("save", "moons.md")).code).toBe(0);
	const again = await site.callie("save", "--check", "moons.md");
	expect(again.said).toContain("3 blocks: 3 up to date.");
	expect((await site.callie("import", "moons.ipynb")).said).toContain(
		"moons.md is already there",
	);
});

test("turns a notebook into a page that works", async ({ site, browser }) => {
	await site.write("moons.ipynb", NOTEBOOK);
	await site.callie("import", "moons.ipynb", "moons.html");
	const html = (await site.read("moons.html"))
		.replace("callie/callie.js", "http://localhost:4173/dist/callie.js")
		.replace(
			"<title>",
			'<meta name="callie-pyodide-src" content="http://localhost:4173/pyodide/">\n<title>',
		);
	const url = "http://localhost:4173/moons.html";
	for (const javaScriptEnabled of [false, true]) {
		const context = await browser.newContext({
			javaScriptEnabled,
			viewport: { width: 360, height: 740 },
		});
		const page = await context.newPage();
		await page.route(url, (route) =>
			route.fulfill({ body: html, contentType: "text/html" }),
		);
		await page.goto(url);
		await expect(page.locator("math")).toBeVisible();
		// Callie shows its own copy of the saved text.
		const saved = javaScriptEnabled ? ".output" : "[slot=output]";
		await expect(page.locator("callie-py").nth(1).locator(saved)).toContainText(
			"[1.769, 3.551]\n<b>",
		);
		if (javaScriptEnabled) {
			const { violations } = await new AxeBuilder({ page }).analyze();
			expect(violations).toEqual([]);
			await page.getByRole("button", { name: "Run all 3" }).click();
			await expect(
				page.locator("callie-py").nth(2).locator("img.figure"),
			).toBeVisible({ timeout: 60_000 });
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - innerWidth,
			);
			expect(overflow).toBeLessThanOrEqual(0);
		}
		await context.close();
	}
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

	expect(await says("import")).toContain("callie import needs a notebook.");
	expect(await says("import", "a.md")).toContain("a.md isn't a notebook.");
	await site.write("a.ipynb", "{}");
	expect(await says("import", "a.ipynb")).toContain(
		"a.ipynb isn't a notebook that callie can read.",
	);
	expect(await says("import", "a.ipynb", "a.pdf")).toContain(
		"callie can't write a.pdf.",
	);
	expect(await says("import", "a.ipynb", "b.md", "c.md")).toContain(
		"callie import takes one notebook at a time.",
	);
	expect((await site.callie("import", "--help")).code).toBe(0);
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
