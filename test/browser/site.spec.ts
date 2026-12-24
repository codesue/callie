// The project page's own blocks, on the page Bartleby built.

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { CalliePy } from "../../src/element.ts";
import { expect, test } from "./helpers.ts";

const PAGE = "http://localhost:4173/";

/** Runs a block, and waits until it's done. */
async function run(page: Page, label: string) {
	const block = page.locator(`callie-py[label="${label}"]`);
	await block.getByRole("button", { name: "Run", exact: true }).click();
	// While code runs, run() gives back the promise for the run that's going.
	await block.evaluate((element) => (element as CalliePy).run());
	await expect(block).toHaveJSProperty("state", "idle");
	return block;
}

for (const label of [
	"Orbits",
	"Callisto",
	"Bartleby",
	"A docs site",
	"Bare",
	"Learning Kepler's third law",
]) {
	test(`the saved output of "${label}" is what it prints`, async ({ page }) => {
		test.setTimeout(180_000);
		await page.goto(PAGE);
		const saved = await page
			.locator(`callie-py[label="${label}"] [slot=output]`)
			.textContent();
		if (label === "Callisto") await run(page, "Kepler's third law");
		const block = await run(page, label);
		await expect(block.locator(".output-label")).toHaveCount(0);
		await expect(block.locator(".output")).toHaveText(saved ?? "");
	});
}

test("the figure on the page draws again, the same size", async ({ page }) => {
	await page.goto(PAGE);
	const saved = page.getByAltText(/^Four waves over 20 nights/);
	const before = await saved.boundingBox();
	const block = await run(page, "What Galileo saw");
	const figure = block.locator(".output img");
	await expect(figure).toBeVisible();
	const after = await figure.boundingBox();
	expect(Math.abs((after?.width ?? 0) - (before?.width ?? 0))).toBeLessThan(3);
	expect(Math.abs((after?.height ?? 0) - (before?.height ?? 0))).toBeLessThan(
		12,
	);
});

for (const colorScheme of ["light", "dark"] as const) {
	test(`the page is accessible and fits a phone in ${colorScheme}`, async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme });
		await page.setViewportSize({ width: 360, height: 740 });
		await page.goto(PAGE);
		await expect(
			page.getByRole("button", { name: "Run", exact: true }),
		).toHaveCount(8);
		const { violations } = await new AxeBuilder({ page }).analyze();
		expect(violations).toEqual([]);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - innerWidth,
		);
		expect(overflow).toBeLessThanOrEqual(0);
	});
}
