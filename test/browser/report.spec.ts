// What run() resolves with, for scripts on the page and the callie command.

import type { Page } from "@playwright/test";
import type { CalliePy } from "../../src/element.ts";
import { block, expect, open, parts, test } from "./helpers.ts";

const SAVED = '<pre slot="output"><samp>saved</samp></pre>';

const run = (page: Page, index = 0) =>
	parts(page, index).host.evaluate((element) => (element as CalliePy).run());

test("reports what a run showed, in order", async ({ page }) => {
	const code = `import matplotlib.pyplot as plt
print("a\\rb")
print("c")
display("d")
plt.figure(figsize=(2, 1))
plt.show()
class Table:
    def _repr_html_(self): return "<b>e</b>"
Table()`;
	await open(
		page,
		block(code, 'packages="matplotlib" figure-alt="Nothing" rich-output'),
	);
	const { result, outputs, problems } = await run(page);
	expect([result, problems]).toEqual(["done", []]);
	const { src, width, height } = await parts(page)
		.host.locator("img.figure")
		.evaluate((image: HTMLImageElement) => ({
			src: image.src,
			width: Number(image.getAttribute("width")),
			height: Number(image.getAttribute("height")),
		}));
	expect(outputs).toEqual([
		{ kind: "text", text: "b\nc\n" },
		{ kind: "text", text: "'d'" },
		{ kind: "figure", src, width, height, alt: "Nothing" },
		{ kind: "html", html: "<b>e</b>" },
	]);
	expect(src).toMatch(/^data:image\/png;base64,/);
	// The next run's report starts over.
	await parts(page).host.evaluate((element) => {
		(element as CalliePy).code = "1";
	});
	expect((await run(page)).outputs).toEqual([{ kind: "text", text: "1" }]);
});

test("reports an error, and what the code showed before it", async ({
	page,
}) => {
	await open(page, block("print('a')\n1 / 0") + block("x = = 1"));
	expect(await run(page)).toEqual({
		result: "failed",
		outputs: [{ kind: "text", text: "a\n" }],
		problems: [
			{
				kind: "error",
				type: "ZeroDivisionError",
				message: "ZeroDivisionError: division by zero",
			},
		],
	});
	expect((await run(page, 1)).problems).toEqual([
		{
			kind: "error",
			type: "SyntaxError",
			message: "SyntaxError: invalid syntax",
		},
	]);
});

test("reports a run that shows more than Callie does", async ({ page }) => {
	await open(page, block("print('x' * 300_000)"));
	const { result, outputs, problems } = await run(page);
	expect(result).toBe("done");
	expect(outputs).toEqual([{ kind: "text", text: "x".repeat(200_000) }]);
	expect(problems.map(({ kind }) => kind)).toEqual(["cut"]);
});

test("reports code that interrupts itself as not done", async ({ page }) => {
	await open(page, block("raise KeyboardInterrupt"));
	const { result, problems } = await run(page);
	expect(result).toBe("failed");
	expect(problems.map(({ kind }) => kind)).toEqual(["interrupted"]);
});

test("reports a run that the reader stopped", async ({ page }) => {
	await open(page, block("print('a')\nwhile True: pass"));
	const report = run(page);
	await expect(parts(page).output).toHaveText("a");
	await parts(page).stop.click();
	expect(await report).toEqual({
		result: "stopped",
		outputs: [{ kind: "text", text: "a\n" }],
		problems: [],
	});
});

test("reports Python that isn't there, and not the saved output", async ({
	page,
}) => {
	await open(page, block("6 * 7", "", SAVED), {
		pyodide: "http://localhost:4173/nowhere/",
	});
	const { result, outputs, problems } = await run(page);
	expect([result, outputs]).toEqual(["failed", []]);
	expect(problems.map(({ kind }) => kind)).toEqual(["unavailable"]);
	expect(problems[0]?.message).not.toContain("saved output");
	await expect(parts(page).output).toContainText("saved");
});

test("reports a block that never started", async ({ page }) => {
	await open(page, block("6 * 7", 'jupyter-url="http://localhost:8890"'));
	const { host } = parts(page);
	const nothing = { result: "skipped", outputs: [], problems: [] };
	expect(await host.evaluate((element) => (element as CalliePy).host)).toBe(
		"localhost:8890",
	);
	const report = run(page);
	await host.getByRole("button", { name: "Cancel" }).click();
	expect(await report).toEqual(nothing);
	expect(
		await page.evaluate(() => document.createElement("callie-py").run()),
	).toEqual(nothing);
});
