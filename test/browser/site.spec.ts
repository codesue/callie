// The project page's own blocks and its demo, on the page as it's published.

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { CalliePy } from "../../src/element.ts";
import type { Node } from "../../src/plugins/blocks.ts";
import callieRemark from "../../src/plugins/remark.ts";
import { expect, open, test } from "./helpers.ts";

const PAGE = "http://localhost:4173/";

/** What Galileo's notes print. The demo starts without it, so Run has something to show. */
const MOONS = `             IO    CG
            E O I    G C
          EI  O   G       C
           G  O  E         C
       G   I  O  E         C
        G E   O I       C
             GO     C
              I C  G`;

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

test("the demo starts without output, and Run shows the moons", async ({
	page,
}) => {
	await page.goto(PAGE);
	const output = page.locator("#example-text .output");
	await expect(page.locator("#example-text .run")).toBeVisible();
	await expect(output).toBeHidden();
	await run(page, "Galileo's notes");
	// Spaces matter here, so this compares every one but the last.
	expect((await output.innerText()).trimEnd()).toBe(MOONS);
});

test("a longer watch in the demo shows more nights", async ({ page }) => {
	await page.goto(PAGE);
	/** Changes how many nights a block watches, as the page suggests. */
	const watch = async (label: string, nights: number) => {
		await page
			.locator(`callie-py[label="${label}"]`)
			.evaluate((element, nights) => {
				const block = element as CalliePy;
				block.code = block.code.replace(
					/^nights = \d+$/m,
					`nights = ${nights}`,
				);
			}, nights);
		return (await run(page, label)).locator(".output");
	};
	const notes = await watch("Galileo's notes", 17);
	const rows = (await notes.innerText()).trimEnd().split("\n");
	expect(rows).toHaveLength(17);
	expect(rows.slice(0, 8).join("\n")).toBe(MOONS);
	await choose(page, ["Example", "figure"]);
	const figure = await watch("What Galileo saw", 40);
	await expect(figure.locator("img")).toBeVisible();
	await expect(figure.locator(".error")).toHaveCount(0);
});

test("the post's saved output is what it prints", async ({ page }) => {
	await page.goto(PAGE);
	const post = page.locator('callie-py[label="A year on Io"]');
	const saved = await post.locator("[slot=output]").textContent();
	await run(page, "A year on Io");
	await expect(post.locator(".output")).toHaveAccessibleName("Output");
	await expect(post.locator(".output")).toHaveText(`${saved}`);
});

test("the steps run in order, and show what's saved", async ({ page }) => {
	await page.goto(PAGE);
	const last = page.locator('callie-py[label="How the orbits compare"]');
	const saved = await last.locator("[slot=output]").textContent();
	await page.getByRole("button", { name: /^Run both/ }).click();
	const output = last.locator(".output");
	await expect(output).toHaveAccessibleName("Output");
	await expect(output).toHaveText(`${saved}`);
});

test("the Markdown on the page makes the post beside it", async ({ page }) => {
	await page.goto(PAGE);
	const tree = fromMarkdown(
		await page.locator(".file code").innerText(),
	) as Node;
	callieRemark()(tree, {
		fail(message) {
			throw new Error(message);
		},
	});
	// The plugin hands saved output to remark as HTML elements.
	const words = ({ value, children, data }: Node): string =>
		value ??
		((data as { hChildren?: Node[] })?.hChildren ?? children ?? [])
			.map(words)
			.join("\n");
	const [heading, text, block] = (tree.children ?? []).map(words);
	const post = page.locator(".post");
	await expect(post.locator("h3")).toHaveText(`${heading}`);
	await expect(post.locator("h3 + p")).toHaveText(`${text}`);
	const shown = await post
		.locator("callie-py")
		.evaluate((element) => [...element.children].map((pre) => pre.textContent));
	expect(shown.join("\n")).toBe(block);
});

test("the figure on the page fits, and has a description", async ({ page }) => {
	await page.goto(PAGE);
	await choose(page, ["Example", "figure"]);
	const block = await run(page, "What Galileo saw");
	const figure = block.getByAltText(/^Four waves over 20 nights/);
	await expect(figure).toBeVisible();
	const [inside, around] = await Promise.all([
		figure.boundingBox(),
		block.locator(".output").boundingBox(),
	]);
	expect(inside?.width).toBeGreaterThan(500);
	expect(inside?.width).toBeLessThanOrEqual(around?.width ?? 0);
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
		[["Accent", "Teal"]],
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
		expect(printed.trimEnd()).toBe(MOONS);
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
		).toHaveCount(4);
		// The moons would jump to the next line if there weren't room for them.
		await run(page, "Galileo's notes");
		const { rows, room } = await page
			.locator("#example-text .output > *")
			.evaluate((output) => ({
				rows: output.textContent?.trimEnd().split("\n").length,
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
	await expect(page.locator("callie-py")).toHaveCount(5);
	for (const block of await page.locator("callie-py").all())
		await expect(block).toBeVisible();
	await expect(page.locator(".controls")).toBeHidden();
	await expect(page.locator(".write")).toBeHidden();
	await expect(page.locator("#demo figcaption")).toBeHidden();
	await context.close();
});

test("everything on the page is big enough to tap", async ({
	browser,
	browserName,
}) => {
	const context = await browser.newContext({
		viewport: { width: 360, height: 740 },
		hasTouch: true,
		isMobile: browserName !== "firefox",
	});
	const page = await context.newPage();
	await page.goto(PAGE);
	// The demo hides the example that isn't picked, and then nothing else moves.
	await expect(page.locator("#example-figure")).toBeHidden();
	const targets = await page
		.locator(
			".controls label, callie-py button:visible, callie-py .code:visible",
		)
		.evaluateAll((elements) =>
			elements.map((element) => {
				// A choice is its label, plus the radio button that can reach past it.
				const boxes = [
					element,
					...element.querySelectorAll("input[type=radio]"),
				].map((part) => part.getBoundingClientRect());
				const width = Math.max(...boxes.map((box) => box.width));
				const height = Math.max(...boxes.map((box) => box.height));
				return { what: element.outerHTML, size: Math.min(width, height) };
			}),
		);
	expect(targets.length).toBeGreaterThan(20);
	for (const { what, size } of targets)
		expect(size, what).toBeGreaterThanOrEqual(44);
	await context.close();
});
