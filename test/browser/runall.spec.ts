import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { block, expect, open, parts, test } from "./helpers.ts";

const SESSION = 'session="moons"';

test("runs every block in order, and says how far it is", async ({ page }) => {
	await open(
		page,
		block("days = [1.769]", SESSION) +
			block("import time\ntime.sleep(2)\ndays.append(3.551)", SESSION) +
			block("print('Not in it')") +
			block("days", SESSION),
	);
	const [first, , alone, last] = [0, 1, 2, 3].map((i) => parts(page, i));
	const all = first?.host.locator(".all");
	if (!first || !alone || !last || !all) throw new Error("Missing blocks");
	await expect(all).toHaveText("Run all 3 They share variables (moons)");
	await expect(page.locator(".all:visible")).toHaveCount(1);
	await all.click();
	await expect(all).toHaveText("Stop all Running 2 of 3");
	await expect(last.output).toHaveText("[1.769, 3.551]");
	await expect(all).toHaveText("Run all 3 They share variables (moons)");
	await expect(alone.output).toBeHidden();
});

test("a page with 200 blocks in a session is ready at once", async ({
	page,
}) => {
	const first = "x = 1";
	await open(page, block(first, SESSION).repeat(200), {
		head: "<script>addEventListener('load', () => { window.ready = performance.now() })</script>",
	});
	await expect(parts(page).host.locator(".all")).toHaveText(
		"Run all 200 They share variables (moons)",
	);
	const ready = await page.evaluate(
		() => (window as unknown as { ready: number }).ready,
	);
	expect(ready).toBeLessThan(5000);
	const sharing = page.locator(".session:visible");
	await expect(sharing.last()).toHaveText(
		"Shares variables with 199 other blocks (moons)",
	);

	// One that leaves is one fewer for all the others.
	await page.evaluate(() => document.querySelector("callie-py")?.remove());
	await expect(parts(page).host.locator(".all")).toHaveText(/^Run all 199/);
	await expect(sharing.last()).toContainText("198 other blocks");
});

test("stops at the first error, and at the reader's word", async ({ page }) => {
	await open(
		page,
		block("x = 1", SESSION) +
			block("x / 0", SESSION) +
			block("print('after')", SESSION),
	);
	const [first, second, third] = [0, 1, 2].map((i) => parts(page, i));
	if (!first || !second || !third) throw new Error("Missing blocks");
	const all = first.host.locator(".all");
	await all.click();
	await expect(all).toHaveText("Run all 3 Stopped at block 2");
	await expect(first.spoken).toHaveText("Stopped at block 2");
	await expect(second.error).toContainText("ZeroDivisionError");
	await expect(third.output).toBeHidden();

	// Once a block runs again, that news is old.
	await second.host.evaluate((element) => {
		(element as HTMLElement & { code: string }).code = "while True: pass";
	});
	await first.run.click();
	await expect(all).toHaveText("Run all 3 They share variables (moons)");
	await expect(first.status).toHaveText("Done, with nothing to show");

	await all.click();
	await expect(second.status).toHaveText("Running");
	await all.click();
	await expect(all).toHaveText("Run all 3 Stopped at block 2");
	await expect(second.status).toHaveText(/^Stopped/);
	await expect(third.output).toBeHidden();
});

/** Three blocks that share a total. The middle one takes a while. */
const TOTAL =
	block("runs = globals().get('runs', 0) + 1\ntotal = 0\nruns", SESSION) +
	block("import asyncio\nawait asyncio.sleep(3)\ntotal += 5", SESSION) +
	block("print('total', globals().get('total'))", SESSION);

/** Opens those, and notes which block starts each time one does. */
async function openTotal(page: Page) {
	await open(page, TOTAL);
	await page.evaluate(() => {
		const starts: number[] = [];
		Object.assign(window, { starts });
		document.addEventListener("callie-state", ({ target, detail }) => {
			const blocks = [...document.querySelectorAll("callie-py")];
			if (detail.state === "running")
				starts.push(
					blocks.indexOf(target as HTMLElementTagNameMap["callie-py"]),
				);
		});
	});
	return {
		one: parts(page, 0),
		two: parts(page, 1),
		three: parts(page, 2),
		all: parts(page).host.locator(".all"),
		starts: () =>
			page.evaluate(() => (window as unknown as { starts: number[] }).starts),
	};
}

const WAITING = "Waiting for the other blocks to finish";
const FINISHED = "Run all 3 They share variables (moons)";

test("a block that's run again waits for Run all", async ({ page }) => {
	const { one, two, three, all, starts } = await openTotal(page);
	await all.click();
	await expect(two.status).toHaveText("Running");
	await one.run.click();
	await expect(one.status).toHaveText(WAITING);
	await expect(three.output).toHaveText("total 5");
	await expect(one.output).toHaveText("2");
	await expect(all).toHaveText(FINISHED);
	expect(await starts()).toEqual([0, 1, 2, 0]);
});

test("a block that's run before its turn runs once, in its turn", async ({
	page,
}) => {
	const { one, two, three, all, starts } = await openTotal(page);
	await all.click();
	await expect(two.status).toHaveText("Running");
	await three.run.click();
	await expect(three.status).toHaveText(WAITING);
	// One that's waiting can still be stopped.
	await one.run.click();
	await one.stop.click();
	await expect(one.status).toHaveText("Stopped");
	await expect(three.output).toHaveText("total 5");
	await expect(all).toHaveText(FINISHED);
	await expect(three.run).toBeVisible();
	expect(await starts()).toEqual([0, 1, 2]);
});

test("Stop all stops the blocks that wait, too", async ({ page }) => {
	const { one, two, three, all, starts } = await openTotal(page);
	await all.click();
	await expect(two.status).toHaveText("Running");
	await one.run.click();
	await all.click();
	await expect(all).toHaveText("Run all 3 Stopped at block 2");
	await expect(one.status).toHaveText("Stopped");
	await expect(two.status).toHaveText(/^Stopped/);
	// If the first block still had a turn, it would come before this one's.
	await three.run.click();
	await expect(three.output).toContainText("total");
	expect(await starts()).toEqual([0, 1, 2]);
});

test("Stop all stops a block that waited before Run all", async ({ page }) => {
	const { one, two, three, all, starts } = await openTotal(page);
	await one.run.click();
	await expect(one.output).toHaveText("1");
	await two.run.click();
	await expect(two.status).toHaveText("Running");
	await three.run.click();
	await all.click();
	await expect(all).toHaveText(/^Stop all/);
	await all.click();
	await expect(one.status).toHaveText("Stopped");
	await expect(three.status).toHaveText("Stopped");
	// The one that was already running isn't part of it.
	await expect(two.status).toHaveText("Done, with nothing to show");
	expect(await starts()).toEqual([0, 1]);
});

test("Run all works with only a keyboard", async ({ page }) => {
	await open(page, block("x = 2", SESSION) + block("x * 21", SESSION));
	const all = parts(page).host.locator(".all");
	await page.keyboard.press("Tab");
	await expect(all).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(parts(page, 1).output).toHaveText("42");
	await expect(all).toBeFocused();
	await page.keyboard.press("Tab");
	await expect(parts(page).copy).toBeFocused();
});

test("Run all is there only while blocks share a session", async ({ page }) => {
	await open(
		page,
		block("1", SESSION) +
			block("2", `${SESSION} jupyter-url="http://localhost:8890"`),
	);
	const all = page.locator(".all:visible");
	await expect(parts(page).run).toBeVisible();
	await expect(all).toHaveCount(0);
	const main = page.locator("main");
	await main.evaluate((element) => {
		const added = document.createElement("callie-py");
		added.setAttribute("session", "moons");
		added.textContent = "0";
		element.prepend(added);
	});
	// The new block comes first, so the button is on that one.
	await expect(parts(page, 0).host.locator(".all")).toHaveText(/^Run both/);
	await expect(all).toHaveCount(1);
	await main.evaluate((element) => element.firstElementChild?.remove());
	await main.evaluate((element) =>
		element.querySelector("callie-py")?.remove(),
	);
	await expect(all).toHaveCount(0);
});

test("Stop all stays where it was pressed when a block is added above", async ({
	page,
}) => {
	await open(
		page,
		block("import time\nwhile True: time.sleep(0.01)", SESSION) +
			block("2", SESSION),
	);
	const old = page.locator("callie-py").first();
	await old.evaluate((element) => element.setAttribute("id", "old"));
	const all = page.locator("#old .all");
	await all.click();
	await expect(parts(page).status).toHaveText("Running", { timeout: 60_000 });
	await page.locator("main").evaluate((element) => {
		const added = document.createElement("callie-py");
		added.setAttribute("session", "moons");
		added.textContent = "0";
		element.prepend(added);
	});
	await expect(page.locator(".all:visible")).toHaveCount(1);
	await expect(all).toHaveText(/^Stop all/);
	await all.click();
	await expect(all).toBeHidden();
	await expect(parts(page).host.locator(".all")).toHaveText(/^Run all 3/);
	await expect(parts(page, 1).status).toContainText("Stopped");
});

test("saying no to a server ends it quietly", async ({ page }) => {
	const server = `${SESSION} jupyter-url="http://localhost:8890"`;
	await open(page, block("1", server) + block("2", server));
	const { host } = parts(page);
	await host.locator(".all").click();
	await host.getByRole("button", { name: "Cancel" }).click();
	await expect(host.locator(".all")).toHaveText(
		"Run both They share variables (moons)",
	);
	await expect(parts(page, 1).host.locator(".ask")).toBeHidden();
});

const LOOKS = {
	default: ["", ""],
	docs: ["", readFileSync("site/looks/docs.css", "utf8")],
	bare: ["bare", readFileSync("site/looks/bare.css", "utf8")],
} as const;

for (const [look, [attribute, css]] of Object.entries(LOOKS))
	test(`Run all is readable and fits a phone in the ${look} look`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await open(
			page,
			block("x = 1", `${SESSION} ${attribute}`) +
				block("x / 0", `${SESSION} ${attribute}`),
			{
				head: `<style>:root { color-scheme: light dark; background: Canvas; } ${css}</style>`,
			},
		);
		const all = parts(page).host.locator(".all");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			await all.click();
			await expect(all).toHaveText("Run both Stopped at block 2");
			for (const mouse of ["on it", "away"]) {
				if (mouse === "away") await page.mouse.move(0, 0);
				// Its tint changes over 120 ms.
				await page.waitForTimeout(250);
				const { violations } = await new AxeBuilder({ page }).analyze();
				expect(violations, `${colorScheme}, mouse ${mouse}`).toEqual([]);
			}
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - innerWidth,
			);
			expect(overflow).toBeLessThanOrEqual(0);
			const [button, first] = await Promise.all([
				all.boundingBox(),
				parts(page).host.locator(".block").boundingBox(),
			]);
			// It stands apart from the first block, as wide as it is.
			const end = (button?.y ?? 0) + (button?.height ?? 0);
			expect((first?.y ?? 0) - end).toBeGreaterThanOrEqual(15);
			expect(button?.width).toBeCloseTo(first?.width ?? 0, 0);
		}
	});
