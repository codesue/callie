// Runs PyTorch on the experiment's page, and compares what it learns with what
// the same code learns in regular CPU PyTorch.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import type { CalliePy } from "../../src/element.ts";

const { CALLIE_PYTHON = "python3" } = process.env;

const regular = (code: string) =>
	execFileSync(CALLIE_PYTHON, ["-c", code], { encoding: "utf8" }).trim();

/** Runs the page's block, with other code if there is some. */
async function run(page: Page, code?: string): Promise<string> {
	const block = page.locator("callie-py");
	await block.evaluate((element, code) => {
		if (code) (element as CalliePy).code = code;
		return (element as CalliePy).run();
	}, code);
	await expect(block.locator(".traceback")).toHaveCount(0);
	return (await block.locator(".output").innerText()).trim();
}

test.beforeEach(async ({ page }) => {
	test.setTimeout(180_000);
	await page.goto("/experiments/pytorch/");
});

test("the page's example prints what it saved, and what regular PyTorch prints", async ({
	page,
}) => {
	const block = page.locator("callie-py");
	const code = await block.evaluate((element) => (element as CalliePy).code);
	const saved = await block.locator("[slot=output]").textContent();
	expect(await run(page)).toBe(saved);
	expect(saved).toBe(regular(code));
});

test("a linear regression learns what regular PyTorch learns", async ({
	page,
}) => {
	const file = new URL("../../test/regression.py", import.meta.url);
	const code = readFileSync(file, "utf8");
	const numbers = (text: string) => text.split(/\s+/).map(Number);
	const expected = numbers(regular(code));
	const found = numbers(await run(page, code));
	expect(found).toHaveLength(expected.length);
	for (const [index, value] of found.entries())
		expect(value).toBeCloseTo(expected[index] ?? Number.NaN, 5);
});
