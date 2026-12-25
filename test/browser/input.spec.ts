import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { block, expect, open, parts, test } from "./helpers.ts";

const ISOLATED = {
	"cross-origin-opener-policy": "same-origin",
	"cross-origin-embedder-policy": "require-corp",
};

const GAME = `print("I'm thinking of a moon.")
while input("Which one? ") != "Io":
    print("Not that one.")
print("Yes!")`;

const CANT =
	"input() can't ask questions in this browser. Try a newer one, or set the value in the code.";

const SAVED = '<pre slot="output"><samp>Which one? Io</samp></pre>';

/** The question a block is asking. */
function question(page: Page, index = 0) {
	const { host } = parts(page, index);
	return {
		field: host.locator(".answer"),
		enter: host.getByRole("button", { name: "Enter", exact: true }),
	};
}

/** Whether Python in this browser can wait for an answer without the two headers. */
const canWait = (page: Page) =>
	page.evaluate(() => "Suspending" in WebAssembly);

/** Opens a page where input() works, whichever way this browser needs. */
async function openAsking(page: Page, body: string, head = "") {
	await open(page, body, { head });
	if (!(await canWait(page)))
		await open(page, body, { head, headers: ISOLATED });
}

async function play(page: Page) {
	const { host, run, status, output } = parts(page);
	const { field } = question(page);
	await run.focus();
	await page.keyboard.press("Enter");
	await expect(field).toBeFocused();
	await expect(field).toHaveAccessibleName("Which one?");
	await expect(status).toHaveText("Waiting for your answer");
	await page.keyboard.type("Europa");
	await page.keyboard.press("Enter");
	await expect(output).toContainText("Which one? Europa\nNot that one.");
	await expect(field).toBeFocused();
	await expect(field).toHaveValue("");
	await page.keyboard.type("Io");
	await page.keyboard.press("Enter");
	await expect(output).toHaveText(
		"I'm thinking of a moon.\nWhich one? Europa\nNot that one.\nWhich one? Io\nYes!",
	);
	await expect(field).toHaveCount(0);
	// Another Enter presses nothing, and Tab goes on from the output.
	await expect(output).toHaveCSS("outline-style", "none");
	await page.keyboard.press("Enter");
	await expect(host).toHaveJSProperty("state", "idle");
	await page.keyboard.press("Tab");
	await expect(parts(page, 1).copy).toBeFocused();
}

test("input() asks in the output, and works from the keyboard", async ({
	page,
}) => {
	await open(page, block(GAME, "", SAVED) + block("1"));
	if (await canWait(page)) return play(page);
	const { run, output, host } = parts(page);
	await run.click();
	await expect(output).toContainText(
		`${CANT} The saved output is still below.`,
	);
	await expect(output).toContainText("Which one? Io");
	await expect(host).toHaveJSProperty("state", "idle");
});

test("input() works on isolated pages in every browser", async ({ page }) => {
	await open(page, block(GAME) + block("1"), { headers: ISOLATED });
	await play(page);
});

/** Takes away what lets Python wait, as in a browser from before 2025. */
const cantWait = (page: Page) =>
	page.addInitScript(() => {
		const Plain = Blob;
		globalThis.Blob = class extends Plain {
			constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
				const script = options?.type === "text/javascript";
				super(
					script ? ["delete WebAssembly.Suspending;\n", ...parts] : parts,
					options,
				);
			}
		};
	});

test("says so where input() can't work, and keeps the saved output", async ({
	page,
}) => {
	await cantWait(page);
	await open(
		page,
		block(GAME, 'session="s"', SAVED) +
			block("print('Hi')\ninput()", 'session="s"') +
			block("1 + 1", 'session="s"'),
	);
	const [saved, unsaved, last] = [0, 1, 2].map((i) => parts(page, i));
	if (!saved || !unsaved || !last) throw new Error("Missing blocks");
	await saved.run.click();
	await expect(saved.output).toHaveText(
		`${CANT} The saved output is still below.Saved outputWhich one? Io`,
	);
	await expect(saved.spoken).toContainText(CANT);
	await unsaved.run.click();
	await expect(unsaved.output).toHaveText(`${CANT}Hi`);
	await last.run.click();
	await expect(last.output).toHaveText("2");
});

test("code that catches every error still ends where input() can't work", async ({
	page,
}) => {
	const loops = [
		// The way many beginners check a number.
		'while True:\n    try:\n        n = int(input("N? "))\n        break\n    except:\n        print("Not a number")',
		"while True:\n    try:\n        try:\n            input()\n        except BaseException:\n            pass\n    except: pass",
		"def ask():\n    try:\n        return input()\n    except BaseException:\n        return 'Io'\nprint(ask())",
		"import asyncio\nasync def ask():\n    while True:\n        try: input()\n        except: await asyncio.sleep(0)\nawait ask()",
		"import contextlib\nwith contextlib.suppress(BaseException):\n    input()",
	];
	await cantWait(page);
	await open(
		page,
		loops.map((code) => block(code, 'session="s"')).join("") +
			block("try:\n    1 / 0\nexcept:\n    print('fine')", 'session="s"'),
	);
	for (const i of loops.keys()) {
		const { run, output } = parts(page, i);
		await run.click();
		await expect(output, `loop ${i}`).toHaveText(CANT, { timeout: 30_000 });
		await expect(run).toHaveText("Run");
	}
	// The next run isn't held to it.
	const next = parts(page, loops.length);
	await next.run.click();
	await expect(next.output).toHaveText("fine");
});

test("Stop ends a question, and variables stay", async ({ page }) => {
	await openAsking(
		page,
		block("moon = 'Io'", 'session="s"') +
			block("moon = input('Moon? ')", 'session="s"') +
			block("moon", 'session="s"'),
	);
	const [first, asks, last] = [0, 1, 2].map((i) => parts(page, i));
	if (!first || !asks || !last) throw new Error("Missing blocks");
	await first.run.click();
	await expect(first.status).toHaveText("Done, with nothing to show");
	await asks.run.click();
	await expect(question(page, 1).field).toBeVisible();
	await asks.stop.click();
	await expect(asks.status).toHaveText("Stopped");
	await expect(question(page, 1).field).toHaveCount(0);
	await last.run.click();
	await expect(last.output).toHaveText("'Io'");
});

test("asks from anywhere Python can call input()", async ({ page }) => {
	await openAsking(
		page,
		block(
			`import asyncio, getpass
async def ask(n):
    return input(f"{n}? ")
answers = await asyncio.gather(ask(1), ask(2))
answers += sorted(["b"], key=lambda _: input("3? "))
answers.append(getpass.getpass())
answers`,
		),
	);
	const { run, output } = parts(page);
	const { field, enter } = question(page);
	await run.click();
	for (const [name, text] of [
		["1?", "one"],
		["2?", "two"],
		["3?", "three"],
	] as const) {
		await expect(field).toHaveAccessibleName(name);
		await field.fill(text);
		await enter.click();
	}
	await expect(field).toHaveAttribute("type", "password");
	await field.fill("hunter2");
	await enter.click();
	await expect(output).toHaveText(
		"1? one\n2? two\n3? three\nPassword: \n['one', 'two', 'b', 'hunter2']",
	);
});

test("a question doesn't take the keyboard from another field", async ({
	page,
}) => {
	await openAsking(
		page,
		`${block("import time\ntime.sleep(1)\ninput('Moon? ')")}<input id="notes" aria-label="Notes">`,
	);
	const { run, status } = parts(page);
	await run.click();
	await expect(status).toHaveText("Running");
	await page.locator("#notes").focus();
	await expect(status).toHaveText("Waiting for your answer");
	await expect(page.locator("#notes")).toBeFocused();
	await expect(parts(page).spoken).toContainText("Moon?");
});

test("Run all brings the reader to a question", async ({ page }) => {
	await openAsking(
		page,
		block("x = 1", 'session="s"') +
			block("y = input('y? ')", 'session="s"') +
			block("print(x, y)", 'session="s"'),
	);
	await parts(page).host.locator(".all").click();
	await expect(question(page, 1).field).toBeFocused();
	await page.keyboard.type("2");
	await page.keyboard.press("Enter");
	await expect(parts(page, 2).output).toHaveText("1 2");
});

const LOOKS = {
	default: ["", ""],
	docs: ["", readFileSync("site/looks/docs.css", "utf8")],
	bare: ["bare", readFileSync("site/looks/bare.css", "utf8")],
} as const;

for (const [look, [attribute, css]] of Object.entries(LOOKS))
	test(`a question is readable and fits a phone in the ${look} look`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await openAsking(
			page,
			block(GAME, attribute),
			`<style>:root { color-scheme: light dark; background: Canvas; } ${css}</style>`,
		);
		await parts(page).run.click();
		const { field, enter } = question(page);
		await expect(field).toBeVisible();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			// Output takes its new color over 1 ms, which is how a block notices.
			await page.waitForTimeout(100);
			const { violations } = await new AxeBuilder({ page }).analyze();
			expect(violations, colorScheme).toEqual([]);
		}
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - innerWidth,
		);
		expect(overflow).toBeLessThanOrEqual(0);
		const [box, button] = [
			await field.boundingBox(),
			await enter.boundingBox(),
		];
		expect(box?.width).toBeGreaterThan(100);
		expect(button?.height).toBeGreaterThanOrEqual(24);
	});
