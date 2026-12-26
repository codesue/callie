import type { CalliePy } from "../../src/element.ts";
import { block, expect, open, parts, test, type } from "./helpers.ts";

test("loads Pyodide's own packages and shows download sizes", async ({
	page,
}) => {
	const seen: string[] = [];
	await page.exposeFunction("saw", (text: string) => seen.push(text));
	await open(
		page,
		block("import numpy as np\nnp.arange(6).reshape(2, 3)", 'packages="numpy"'),
	);
	const { run, output, host } = parts(page);
	await host.evaluate((element) => {
		const status = element.shadowRoot?.querySelector(".status");
		if (status)
			new MutationObserver(() =>
				(window as unknown as { saw(text: string): void }).saw(
					status.textContent ?? "",
				),
			).observe(status, {
				childList: true,
				characterData: true,
				subtree: true,
			});
	});
	await run.click();
	await expect(output).toHaveText("array([[0, 1, 2],\n       [3, 4, 5]])");
	expect(
		seen.some((text) =>
			/^Downloading Python: \d+\.\d of \d+\.\d MB$/.test(text),
		),
	).toBe(true);
	expect(
		seen.some((text) => /^Installing numpy: \d+\.\d of \d+\.\d MB$/.test(text)),
	).toBe(true);
});

test("installs a pure-Python package from PyPI", async ({ page }) => {
	await open(
		page,
		block(
			"import humanize\nhumanize.intcomma(4820.6)",
			'packages="humanize==4.12.0"',
		),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toHaveText("'4,820.6'");
});

test("installs a WebAssembly wheel from PyPI", async ({ page }) => {
	await open(
		page,
		block(
			"import uuid_utils\nlen(str(uuid_utils.uuid7()))",
			'packages="uuid-utils"',
		),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toHaveText("36");
});

test("installs a wheel by URL", async ({ page }) => {
	const url =
		"https://files.pythonhosted.org/packages/f1/13/63c0a02c44024ee16f664e0b36eefeb22d54e93531630bd99e237986f534/cowsay-6.1-py3-none-any.whl";
	await open(
		page,
		block(
			"import cowsay\nprint(cowsay.get_output_string('cow', 'moo'))",
			`packages="${url}"`,
		),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toContainText("| moo |");
});

test("says plainly when a package can't run in the browser", async ({
	page,
}) => {
	await open(
		page,
		block(
			"import tensorflow as tf\ntf.constant(1)",
			'packages="tensorflow"',
			'<pre slot="output"><samp>saved</samp></pre>',
		) +
			block("import nope", 'packages="surely-not-a-real-package-callie"') +
			block("import torchmetrics", 'packages="torchmetrics"'),
	);
	const [heavy, unknown, needy] = [0, 1, 2].map((n) => parts(page, n));
	if (!heavy || !unknown || !needy) throw new Error("Missing blocks");
	await heavy.run.click();
	await expect(heavy.output).toContainText(
		"tensorflow can't run in the browser. PyPI has no WebAssembly build of it.",
	);
	await expect(heavy.output).toContainText(
		"The saved output is still below.saved",
	);
	await expect(heavy.output).toHaveAccessibleName("Saved output");
	await unknown.run.click();
	await expect(unknown.output).toContainText(
		"Couldn't find surely-not-a-real-package-callie on PyPI.",
	);
	await needy.run.click();
	await expect(needy.output).toContainText(
		"torchmetrics can't run in the browser. It needs torch, and PyPI has no WebAssembly build of that.",
	);
});

test("names the version that runs when a pin can't be met", async ({
	page,
}) => {
	await open(
		page,
		block("import numpy", 'packages="numpy==1.26.4"') +
			block("import humanize", 'packages="humanize==0.0.1"'),
	);
	await parts(page, 0).run.click();
	await expect(parts(page, 0).output).toContainText(
		/numpy==1\.26\.4 isn't available in the browser\. The version that runs here is \d+\.\d+/,
	);
	await parts(page, 1).run.click();
	await expect(parts(page, 1).output).toContainText(
		"PyPI has no version of humanize that matches humanize==0.0.1 and runs in the browser.",
	);
});

test("tells a bad connection from a bad package name", async ({ page }) => {
	await open(
		page,
		block("'ready'") + block("import humanize", 'packages="humanize"'),
	);
	const [first, second] = [parts(page, 0), parts(page, 1)];
	await first.run.click();
	await expect(first.output).toHaveText("'ready'");
	await page.context().setOffline(true);
	await second.run.click();
	await expect(second.output).toContainText("Couldn't download humanize.");
	await page.context().setOffline(false);
	await second.run.click();
	await expect(second.status).toHaveText("Done, with nothing to show");
	await expect(second.output).toBeHidden();
});

test("says so when a wheel can't download", async ({ page }) => {
	await open(
		page,
		block(
			"import moons",
			'packages="http://localhost:1/moons-1.0-py3-none-any.whl"',
		),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toContainText(
		"Couldn't download moons. Check your connection, then press Run to try again.",
	);
});

test("installs only what the author listed", async ({ page }) => {
	await open(
		page,
		block("import numpy") +
			block("import pandas", 'packages="numpy"') +
			block("import humanize"),
	);
	const [none, some, pypi] = [parts(page, 0), parts(page, 1), parts(page, 2)];
	await none.run.click();
	await expect(none.output).toContainText(
		"ModuleNotFoundError: No module named 'numpy'",
	);
	await expect(none.output).toContainText(
		"numpy isn't available here. This block can use Python's standard library.",
	);
	await expect(none.output).not.toContainText("micropip");
	await some.run.click();
	await expect(some.output).toContainText(
		"pandas isn't available here. This block can use Python's standard library and numpy.",
	);
	await pypi.run.click();
	await expect(pypi.output).toContainText("humanize isn't available here.");
});

test("shows figures with the author's alt text", async ({ page }) => {
	const code = `import matplotlib.pyplot as plt

print("before")
plt.plot([1, 2, 3])
plt.show()
print("between")
plt.figure()
plt.bar(["Io", "Europa"], [1, 2])`;
	await open(
		page,
		block(
			code,
			'packages="matplotlib" figure-alt="A line going up | Two bars"',
		) +
			block(
				"import matplotlib.pyplot as plt\nplt.plot([1, 2])",
				'packages="matplotlib"',
				'<img slot="output" alt="Saved description" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==">',
			),
	);
	const [two, saved] = [parts(page, 0), parts(page, 1)];
	await expect(saved.host.getByAltText("Saved description")).toBeVisible();
	await two.run.click();
	const figures = two.output.locator("img");
	await expect(figures).toHaveCount(2);
	await expect(figures.nth(0)).toHaveAttribute("alt", "A line going up");
	await expect(figures.nth(1)).toHaveAttribute("alt", "Two bars");
	const width = await figures
		.nth(0)
		.evaluate((image: HTMLImageElement) => image.naturalWidth);
	expect(width).toBeGreaterThan(800);
	// The figure from plt.show() sits between the two prints, and handles aren't shown.
	expect(
		await two.output.evaluate((output) =>
			[...output.children].map((child) => child.textContent || child.tagName),
		),
	).toEqual(["before\n", "IMG", "between\n", "IMG"]);

	await saved.run.click();
	await expect(saved.output.getByAltText("Saved description")).toHaveAttribute(
		"src",
		/^data:image\/png;base64,/,
	);
	await expect(saved.run).toBeVisible();
	await type(
		page,
		saved.code,
		"import matplotlib.pyplot as plt\nplt.plot([2, 1])",
	);
	await saved.run.click();
	await expect(
		saved.output.getByAltText(
			"Figure 1, from edited code. The original showed: Saved description",
		),
	).toBeVisible();
});

test("shows a figure once when it's also the last value", async ({ page }) => {
	const code =
		"import matplotlib.pyplot as plt\n\nfirst, ax = plt.subplots()\nsecond, ax = plt.subplots()\nfirst";
	await open(
		page,
		block(code, 'packages="matplotlib" figure-alt="One | Two"') +
			block(
				"import numpy as np\nnp.zeros((12000, 12000), dtype='int8')",
				'packages="numpy"',
			),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(output.getByRole("img")).toHaveCount(2);
	await expect(output.getByRole("img", { name: "One" })).toBeVisible();
	await expect(output.getByRole("img", { name: "Two" })).toBeVisible();
	await expect(run).toBeVisible();
	await expect(output.getByRole("img")).toHaveCount(2);
	// A big array shows as fast as a small one.
	const big = parts(page, 1);
	const took = await big.host.evaluate(async (element) => {
		let started = Number.NaN;
		element.addEventListener("callie-state", (event) => {
			if ((event as CustomEvent).detail.state === "running")
				started = performance.now();
		});
		await (element as CalliePy).run();
		return performance.now() - started;
	});
	expect(took).toBeLessThan(4000);
	await expect(big.output).toContainText("array([[0");
});

test("rich HTML follows the page's colors and fonts", async ({ page }) => {
	const code =
		"class Table:\n    def _repr_html_(self):\n        return '<table><tr><td>1</td></tr></table>'\n\nTable()";
	// The colors follow even for readers who turn motion off.
	await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
	await open(page, block(code, "rich-output"), {
		head: "<style>:root { color-scheme: light dark; } callie-py { --callie-font-body: Georgia; --callie-text-small: 20px; }</style>",
	});
	const { host, run, output } = parts(page);
	await run.click();
	const cell = output.frameLocator("iframe").getByText("1");
	await expect(cell).toHaveCSS("color", "rgb(31, 30, 28)");
	await expect(cell).toHaveCSS("font-family", "Georgia");
	await expect(cell).toHaveCSS("font-size", "20px");
	await page.emulateMedia({ colorScheme: "dark" });
	// The output takes the block's new color a moment later, and so does the table.
	const box = host.locator(".block");
	await expect(box).not.toHaveCSS("color", "rgb(31, 30, 28)");
	const ink = await box.evaluate((element) => getComputedStyle(element).color);
	await expect(output).toHaveCSS("color", ink);
	await expect(cell).toHaveCSS("color", ink);
	await host.evaluate((element) => element.setAttribute("theme", "light"));
	await expect(cell).toHaveCSS("color", "rgb(31, 30, 28)");
});

test("shows rich HTML only when the author asks for it", async ({ page }) => {
	const code = `class Moon:
    def _repr_html_(self):
        return "<b>Io</b><script>parent.hacked = 1</script><img src=x onerror='parent.hacked = 1'>"
    def __repr__(self):
        return "<Moon Io>"
Moon()`;
	await open(page, block(code) + block(code, "rich-output"));
	const [plain, rich] = [parts(page, 0), parts(page, 1)];
	await plain.run.click();
	await expect(plain.output).toHaveText("<Moon Io>");
	await expect(plain.output.locator("iframe")).toHaveCount(0);
	await rich.run.click();
	const frame = rich.output.frameLocator("iframe");
	await expect(frame.locator("b")).toHaveText("Io");
	await page.waitForTimeout(300);
	expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});

test("runs from another origin, with Callie's default Pyodide", async ({
	page,
}) => {
	await open(page, block("import sys\nsys.version_info[:2]"), {
		scripts: "http://localhost:4174",
		pyodide: undefined,
	});
	const { run, output, code, host } = parts(page);
	await run.click();
	await expect(output).toHaveText("(3, 14)");
	// The editor comes from the other origin too.
	await type(page, code, "'edited'");
	await expect(host.locator(".cm-content")).toBeVisible();
	await run.click();
	await expect(output).toHaveText("'edited'");
});
