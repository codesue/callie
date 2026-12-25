// The project page's own blocks and its demo, on the page as it's published.

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { CalliePy } from "../../src/element.ts";
import { expect, open, test } from "./helpers.ts";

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

/** Makes choices in the demo, such as ["look", "Docs"]. */
async function choose(page: Page, ...choices: [group: string, name: string][]) {
	for (const [group, name] of choices)
		await page
			.getByRole("group", { name: group, exact: true })
			.getByRole("radio", { name: new RegExp(`^${name}`) })
			.check();
}

for (const [label, example] of [
	["Orbits"],
	["Galileo's notes", "text"],
	["Learning Kepler's third law", "PyTorch"],
] as const) {
	test(`the saved output of "${label}" is what it prints`, async ({ page }) => {
		test.setTimeout(180_000);
		await page.goto(PAGE);
		if (example) await choose(page, ["Example", example]);
		const saved = page.locator(`callie-py[label="${label}"] [slot=output]`);
		const text = await saved.textContent();
		const block = await run(page, label);
		await expect(block.locator(".output-label")).toHaveCount(0);
		// Spaces matter in Galileo's notes, so this compares every one but the last.
		const printed = await block.locator(".output").innerText();
		expect(printed.trimEnd()).toBe(text);
	});
}

test("the figure on the page draws again, the same size", async ({ page }) => {
	await page.goto(PAGE);
	await choose(page, ["Example", "figure"]);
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

test("the HTML the demo shows looks and runs the same", async ({ page }) => {
	// Colors don't fade from one to the next, so there's no halfway to catch.
	await page.emulateMedia({ reducedMotion: "reduce" });
	const look = (selector: string) =>
		page.locator(selector).evaluate((block) => {
			const style = (part: string) => {
				const found = block.shadowRoot?.querySelector(part);
				if (!found) throw new Error(`There's no ${part}.`);
				const { color, background, fontFamily } = getComputedStyle(found);
				return { color, background, fontFamily };
			};
			return [".block", ".code", ".token-keyword", ".run", ".copy"].map(style);
		});
	for (const choices of [
		[],
		[["Accent", "Plum"]],
		[
			["Accent", "Coral"],
			["Theme", "Night"],
		],
		[["Look", "Docs"]],
		[["Look", "Bare"]],
	] as [string, string][][]) {
		await page.goto(PAGE);
		await choose(page, ...choices);
		await page.mouse.move(0, 0);
		const shown = await look("#example-text");
		// Its Python stops after the first line, so the rest comes from the block.
		const code = await page
			.locator("#example-text")
			.evaluate((block) => (block as CalliePy).code);
		const [first, ...rest] = code
			.replaceAll("&", "&amp;")
			.replaceAll("<", "&lt;")
			.replace(/^(?=.)/gm, "  ")
			.split("\n");
		const written = await page.locator("#written").textContent();
		expect(written).toContain(`${first}\n  …\n`);
		const html = `${written}`.replace("  …", () => rest.join("\n"));
		const saved = await page
			.locator("#example-text [slot=output]")
			.textContent();

		// The same HTML, on a plain page. A bare block takes the page's font and ink.
		await open(page, html.replace(/^<script.*\n/, ""), {
			head: `<style>
				:root { color-scheme: light dark; }
				body { color: #1f1e1c; font-family: "Hanken Grotesk", ui-sans-serif, system-ui, sans-serif; }
			</style>`,
		});
		expect(await look("callie-py"), choices.join()).toEqual(shown);
		if (choices.length > 0) continue;
		const block = page.locator("callie-py");
		await block.evaluate((element) => (element as CalliePy).run());
		const printed = await block.locator(".output").innerText();
		expect(printed.trimEnd()).toBe(saved);
	}
});

test("the demo's HTML lines up with the controls and the block", async ({
	page,
}) => {
	await page.goto(PAGE);
	const edges = async (selector: string) => {
		const box = await page.locator(selector).boundingBox();
		if (!box) throw new Error(`${selector} isn't on the page.`);
		return { left: box.x, right: box.x + box.width };
	};
	const html = await edges(".write pre");
	expect(html.left).toBeCloseTo((await edges(".controls .tabs")).left, 0);
	expect(html.right).toBeCloseTo((await edges("#example-text")).right, 0);
});

test("the demo works with only a keyboard", async ({ page }) => {
	await page.goto(PAGE);
	const demo = page.locator("#demo");
	await demo.getByRole("radio", { name: "text" }).focus();
	await page.keyboard.press("ArrowRight");
	await expect(page.locator("#example-figure")).toBeVisible();
	await expect(page.locator("#example-text")).toBeHidden();
	await page.keyboard.press("Tab");
	await expect(demo.getByRole("radio", { name: "Default" })).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await expect(demo.locator("#written")).toContainText("--callie-surface");
	// The docs look brings its own accent, so Tab passes the others by.
	await page.keyboard.press("Tab");
	await expect(demo.getByRole("radio", { name: "Auto" })).toBeFocused();
});

for (const colorScheme of ["light", "dark"] as const) {
	test(`the page is accessible and fits a phone in ${colorScheme}`, async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
		await page.setViewportSize({ width: 360, height: 740 });
		await page.goto(PAGE);
		await expect(
			page.getByRole("button", { name: "Run", exact: true }),
		).toHaveCount(2);
		// The moons would jump to the next line if there weren't room for them.
		const { rows, room } = await page
			.locator("#example-text .output-label + *")
			.evaluate((output) => ({
				rows: output.textContent?.split("\n").length,
				room:
					output.clientHeight / parseFloat(getComputedStyle(output).lineHeight),
			}));
		expect(Math.round(room)).toBe(rows);
		for (const look of ["Default", "Docs", "Bare"])
			for (const theme of ["Day", "Night"]) {
				await choose(page, ["Look", look], ["Theme", theme]);
				// Output takes its new color over 1 ms, which is how a block notices.
				await page.evaluate(
					() =>
						new Promise((done) =>
							requestAnimationFrame(() => setTimeout(done, 100)),
						),
				);
				const { violations } = await new AxeBuilder({ page }).analyze();
				expect(violations, `${look}, ${theme}`).toEqual([]);
				const overflow = await page.evaluate(
					() => document.documentElement.scrollWidth - innerWidth,
				);
				expect(overflow).toBeLessThanOrEqual(0);
			}
	});
}

test("the page reads well without JavaScript", async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await page.goto(PAGE);
	await expect(page.locator("callie-py")).toHaveCount(4);
	for (const block of await page.locator("callie-py").all())
		await expect(block).toBeVisible();
	await expect(page.locator(".controls")).toBeHidden();
	await expect(page.locator(".write")).toBeHidden();
	await expect(page.locator("#demo figcaption")).toBeHidden();
	await context.close();
});
