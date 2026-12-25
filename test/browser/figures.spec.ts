// Figures match the block they're in, whatever its theme or look.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { block, expect, open, parts, test } from "./helpers.ts";

const PLOT =
	"import matplotlib.pyplot as plt\nplt.figure(figsize=(3, 2))\nplt.plot([1, 2])";
const PLOTS = 'packages="matplotlib" figure-alt="A line going up"';
const SCHEMES =
	"<style>:root { color-scheme: light dark; } body { background: Canvas; color: CanvasText; }</style>";

/** A picture of one color, as a data address. */
const flat = (color: string) =>
	`data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="60"><rect width="900" height="60" fill="${color}"/></svg>`,
	)}`;

const SAVED = `<picture slot="output">
<source srcset="${flat("navy")}" media="(prefers-color-scheme: dark)">
<img src="${flat("beige")}" width="900" height="60" alt="A flat color">
</picture>`;

/** The figure's corner, and whether any of it has the ink's color. */
async function look(figure: Locator, ink: string) {
	await expect(figure).toBeVisible();
	return figure.evaluate(async (image: HTMLImageElement, ink) => {
		await image.decode();
		const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
		const context = canvas.getContext("2d");
		context?.drawImage(image, 0, 0);
		const { data } = context?.getImageData(
			0,
			0,
			canvas.width,
			canvas.height,
		) ?? { data: [] };
		const near = (at: number) =>
			ink
				.match(/\d+/g)
				?.slice(0, 3)
				.every((part, i) => Math.abs((data[at + i] ?? 0) - Number(part)) < 4);
		let inked = 0;
		for (let at = 0; at < data.length; at += 4)
			if (data[at + 3] === 255 && near(at)) inked++;
		return { corner: data[3], inked: inked > 100 };
	}, ink);
}

const inkOf = (part: Locator) =>
	part.evaluate((element) => getComputedStyle(element).color);

/** How many times any block on the page has started its code. */
async function countRuns(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(() => {
		document.documentElement.dataset.runs = "0";
		document.addEventListener("callie-state", (event) => {
			const { dataset } = document.documentElement;
			if ((event as CustomEvent).detail.state === "running")
				dataset.runs = `${Number(dataset.runs) + 1}`;
		});
	});
	return () =>
		page.evaluate(() => Number(document.documentElement.dataset.runs));
}

for (const colorScheme of ["light", "dark"] as const)
	test(`figures take the block's ink in ${colorScheme}, in every look`, async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme });
		const docs = (
			await readFile(new URL("../../site/looks/docs.css", import.meta.url))
		).toString();
		await open(
			page,
			block(PLOT, PLOTS) +
				block(PLOT, `${PLOTS} class="docs"`) +
				block(PLOT, `${PLOTS} bare`),
			{
				head: `${SCHEMES}<style>${docs.replaceAll("callie-py", ".docs")}</style>`,
			},
		);
		for (const index of [0, 1, 2]) {
			const { run, output } = parts(page, index);
			await run.click();
			const figure = output.getByAltText("A line going up");
			expect(await look(figure, await inkOf(output))).toEqual({
				corner: 0,
				inked: true,
			});
		}
		const { violations } = await new AxeBuilder({ page }).analyze();
		expect(violations).toEqual([]);
	});

test("a theme change keeps the figure readable, and doesn't run the code", async ({
	page,
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
	await open(page, block(PLOT, PLOTS), { head: SCHEMES });
	const { host, run, output, status } = parts(page);
	const figure = output.getByAltText("A line going up");
	const runs = await countRuns(page);
	await run.focus();
	await page.keyboard.press("Enter");
	await expect(figure).toBeVisible();
	await expect(status).toBeEmpty();
	const light = await host
		.locator(".block")
		.evaluate((panel) => getComputedStyle(panel).backgroundColor);
	await expect(figure).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

	await page.emulateMedia({ colorScheme: "dark" });
	const offer = "This figure is for a light page. Run again to redraw it.";
	await expect(status).toHaveText(offer);
	await expect(figure).toHaveCSS("background-color", light);
	expect(await runs()).toBe(1);
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect(violations).toEqual([]);

	// Back in the first theme, there's nothing to redraw.
	await page.emulateMedia({ colorScheme: "light" });
	await expect(status).toBeEmpty();
	await expect(figure).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

	// The block can also change while it's hidden, and by its own attribute.
	await host.evaluate((element: HTMLElement) => {
		element.hidden = true;
		element.setAttribute("theme", "dark");
	});
	await page.waitForTimeout(100);
	await host.evaluate((element: HTMLElement) => {
		element.hidden = false;
	});
	await expect(status).toHaveText(offer);
	expect(await runs()).toBe(1);
	await run.focus();
	await page.keyboard.press("Enter");
	await expect(status).toBeEmpty();
	await expect(figure).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	expect(await runs()).toBe(2);
	expect(await look(figure, await inkOf(output))).toEqual({
		corner: 0,
		inked: true,
	});
});

test("code that picks its own style keeps it", async ({ page }) => {
	await page.emulateMedia({ colorScheme: "dark" });
	const session = `${PLOTS} session="style"`;
	await open(
		page,
		block("import matplotlib.pyplot as plt\nplt.style.use('ggplot')", session) +
			block(PLOT, session) +
			block(PLOT, PLOTS) +
			block(`${PLOT}\nplt.gcf().patch.set_facecolor('white')`, PLOTS),
		{ head: SCHEMES },
	);
	const at = (index: number) => parts(page, index);
	const figure = (index: number) =>
		at(index).output.getByAltText("A line going up");
	await at(0).run.click();
	await expect(at(0).status).toHaveText("Done, with nothing to show");
	for (const index of [1, 2, 3]) {
		await at(index).run.click();
		await expect(figure(index)).toBeVisible();
	}
	// The session keeps its style, and a block outside of it doesn't get it.
	expect((await look(figure(1), "rgb(0, 0, 0)")).corner).toBe(255);
	expect((await look(figure(2), "rgb(0, 0, 0)")).corner).toBe(0);
	expect(await look(figure(3), "rgb(0, 0, 0)")).toEqual({
		corner: 255,
		inked: true,
	});
	// There's nothing to redraw after a theme change, except the clear one.
	await page.emulateMedia({ colorScheme: "light" });
	await expect(at(2).status).toContainText("Run again to redraw it.");
	await expect(at(1).status).toBeEmpty();
	await expect(at(3).status).toBeEmpty();
});

test("a figure with its own style is the one Matplotlib would draw", async () => {
	const { CALLIE_PYTHON = "python3" } = process.env;
	const { stdout } = await promisify(execFile)(CALLIE_PYTHON, [
		"test/figures.py",
	]);
	expect(stdout).toBe("");
});

test("figures from a server take the block's ink too", async ({ page }) => {
	await page.emulateMedia({ colorScheme: "dark" });
	await open(
		page,
		block(PLOT, `${PLOTS} jupyter-url="http://localhost:8890/"`),
		{ head: SCHEMES },
	);
	const { host, run, output } = parts(page);
	await run.click();
	await host.getByRole("button", { name: "Run on localhost:8890" }).click();
	await host.getByRole("textbox", { name: "Token" }).fill("callie-test-token");
	await host.getByRole("button", { name: "Connect" }).click();
	expect(
		await look(output.getByAltText("A line going up"), await inkOf(output)),
	).toEqual({ corner: 0, inked: true });
});

test("a saved figure shows the version for the block's theme", async ({
	page,
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.emulateMedia({ colorScheme: "light" });
	await open(
		page,
		block(PLOT, PLOTS, SAVED) +
			block(PLOT, `${PLOTS} theme="dark"`, SAVED) +
			block(
				PLOT,
				`${PLOTS} style="--callie-surface: #111; --callie-ink: #eee"`,
				SAVED,
			),
		{ head: SCHEMES },
	);
	const shows = (index: number) =>
		page
			.getByAltText("A flat color")
			.nth(index)
			.evaluate((image: HTMLImageElement) =>
				decodeURIComponent(image.currentSrc).includes("navy")
					? "dark"
					: "light",
			);
	await expect.poll(() => shows(0)).toBe("light");
	await expect.poll(() => shows(1)).toBe("dark");
	await expect.poll(() => shows(2)).toBe("dark");
	await page.emulateMedia({ colorScheme: "dark" });
	await expect.poll(() => shows(0)).toBe("dark");
	await page.emulateMedia({ colorScheme: "light" });
	await expect.poll(() => shows(0)).toBe("light");
	await expect.poll(() => shows(1)).toBe("dark");
	// It fits, though it's wider than the screen.
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth - innerWidth,
		),
	).toBeLessThanOrEqual(0);
	// Reset brings back the right one, and a run uses its description.
	const { host, run, reset, output } = parts(page);
	await host.evaluate((element) => element.removeAttribute("figure-alt"));
	await run.click();
	await expect(output.getByAltText("A flat color")).toBeVisible();
	await page.emulateMedia({ colorScheme: "dark" });
	await reset.click();
	await expect.poll(() => shows(0)).toBe("dark");
});

test("saved text, tables, and figures stay in the author's order", async ({
	page,
}) => {
	const wide = Array.from({ length: 30 }, (_, i) => `<td>column${i}</td>`).join(
		"",
	);
	await open(
		page,
		block(
			PLOT,
			"",
			`<pre slot="output"><samp>First</samp></pre>
			<div slot="output"><table><tr>${wide}</tr></table></div>
			<pre slot="output"><samp>Third</samp></pre>
			${SAVED}`,
		),
	);
	const { output } = parts(page);
	const tops = await Promise.all(
		[
			output.getByText("First"),
			page.locator("callie-py table"),
			output.getByText("Third"),
			page.locator("callie-py img"),
		].map(async (item) => (await item.boundingBox())?.y ?? 0),
	);
	expect(tops).toEqual([...tops].sort((a, b) => a - b));
	// A table that doesn't fit can be scrolled with a keyboard.
	await expect(output).toHaveAttribute("tabindex", "0");
});

test("the line that names an error is in view under a tall figure", async ({
	page,
}) => {
	const code =
		"import matplotlib.pyplot as plt\nplt.figure(figsize=(6, 6))\nplt.plot([1, 2])\nplt.show()\n1 / 0";
	await open(page, block(code, PLOTS));
	const { run, output } = parts(page);
	await run.click();
	const error = output.locator(".error");
	await expect(error).toHaveText("ZeroDivisionError: division by zero");
	const bottoms = () =>
		Promise.all(
			[output, error].map((part) =>
				part.evaluate((element) => element.getBoundingClientRect().bottom),
			),
		);
	await expect
		.poll(async () => {
			const [panel = 0, line = 0] = await bottoms();
			return line - panel;
		})
		.toBeLessThanOrEqual(0);
});

for (const colorScheme of ["light", "dark"] as const)
	test(`a saved figure fits a ${colorScheme} page without JavaScript`, async ({
		browser,
	}) => {
		const context = await browser.newContext({
			javaScriptEnabled: false,
			colorScheme,
		});
		const page = await context.newPage();
		await open(page, block(PLOT, PLOTS, SAVED), { head: SCHEMES });
		const image = page.getByAltText("A flat color");
		await expect(image).toBeVisible();
		// Scripts are off for the page, but tests can still look at it.
		const source = await image.evaluate(
			(element: HTMLImageElement) => element.currentSrc,
		);
		expect(source).toContain(colorScheme === "dark" ? "navy" : "beige");
		await context.close();
	});
