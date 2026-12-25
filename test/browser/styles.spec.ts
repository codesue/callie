import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { CalliePy } from "../../src/element.ts";
import { block, expect, open, parts, test, type } from "./helpers.ts";

const read = (path: string) =>
	readFile(new URL(`../../${path}`, import.meta.url), "utf8");

const bartleby = await read(
	"node_modules/@codesue/bartleby/assets/bartleby.css",
);
const follow = await read("dist/bartleby.css");
/** A look from the project page, for only the blocks that match a selector. */
const look = async (name: string, selector: string) =>
	(await read(`site/looks/${name}.css`)).replaceAll("callie-py", selector);
const docsLook = await look("docs", "callie-py.docs");
const bareLook = await look("bare", "callie-py[bare]");

const css = (...sheets: string[]) => `<style>${sheets.join("\n")}</style>`;

/** A property's value on part of a block, as the browser computes it. */
function computed(page: Page, selector: string, property: string, index = 0) {
	return page
		.locator("callie-py")
		.nth(index)
		.locator(selector)
		.evaluate(
			(element, name) => getComputedStyle(element).getPropertyValue(name),
			property,
		);
}

const CODE = "# Two moons\nmoons = ['Io', 'Europa']\nlen(moons) + missing";
const SAVED = '<pre slot="output"><samp>2</samp></pre>';

for (const scheme of ["light", "dark"] as const) {
	test(`passes an accessibility check in ${scheme}, in all three looks`, async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme: scheme });
		await open(
			page,
			block(CODE, 'session="a"', SAVED) +
				block(CODE, 'class="docs" label="Docs look"', SAVED) +
				block(CODE, 'bare label="Bare look"', SAVED) +
				block("x = 1", 'session="a"'),
			{ head: css(bartleby, follow, docsLook, bareLook) },
		);
		const atRest = await new AxeBuilder({ page }).analyze();
		expect(atRest.violations).toEqual([]);

		for (const index of [0, 1, 2]) {
			const { run, output } = parts(page, index);
			await run.click();
			await expect(output).toContainText("NameError");
		}
		const { code, host, reset } = parts(page);
		await type(page, code, "edited = 'Io'  # changed\nedited");
		await expect(host.locator(".cm-content")).toBeVisible();
		await reset.focus();
		const afterRunning = await new AxeBuilder({ page }).analyze();
		expect(afterRunning.violations).toEqual([]);
	});
}

test("works with only a keyboard, and never traps Tab", async ({ page }) => {
	await open(
		page,
		`<p><a href="#">Before</a></p>${block("n = 2\nn * 21")}<p><a href="#">After</a></p>`,
	);
	const { code, run, copy, output, host } = parts(page);
	const press = (key: string) => page.keyboard.press(key);

	await press("Tab");
	await expect(page.getByRole("link", { name: "Before" })).toBeFocused();
	await press("Tab");
	await expect(copy).toBeFocused();
	expect(await computed(page, ".copy", "outline-style")).toBe("solid");
	await press("Tab");
	await expect(code).toBeFocused();
	expect(await computed(page, ".block", "outline-style")).toBe("solid");
	await press("Tab");
	await expect(run).toBeFocused();
	expect(await computed(page, ".run", "outline-style")).toBe("solid");
	await press("Tab");
	await expect(page.getByRole("link", { name: "After" })).toBeFocused();
	await press("Shift+Tab");
	await press("Shift+Tab");
	await expect(code).toBeFocused();

	// Typing brings the fuller editor, which Tab leaves just the same.
	await press("ControlOrMeta+End");
	await page.keyboard.type(" + 0");
	await expect(host.locator(".cm-content")).toBeFocused();
	expect(await computed(page, ".block", "outline-style")).toBe("solid");
	await press("Shift+Enter");
	await expect(output).toHaveText("42");
	await expect(host.locator(".cm-content")).toBeFocused();
	await press("Tab");
	await expect(run).toBeFocused();
	await press("Enter");
	await expect(output).toHaveText("42");
	await press("Shift+Tab");
	await expect(host.locator(".cm-content")).toBeFocused();
	await press("Shift+Tab");
	await expect(copy).toBeFocused();
	await press("Shift+Tab");
	await expect(page.getByRole("link", { name: "Before" })).toBeFocused();
});

test("keeps typing, indentation, and undo through the editor's arrival", async ({
	page,
}) => {
	await open(page, block("def f():\n    return 1"));
	const { code, host } = parts(page);
	const text = () =>
		host.evaluate((element) => (element as unknown as { code: string }).code);
	await code.focus();
	await page.keyboard.press("ControlOrMeta+End");
	// Fast typing, so the editor arrives in the middle of it.
	await page.keyboard.type("\nif x:\npass", { delay: 15 });
	await expect(host.locator(".cm-content")).toBeFocused();
	expect(await text()).toBe("def f():\n    return 1\n    if x:\n        pass");
	for (let i = 0; i < 12; i++) await page.keyboard.press("ControlOrMeta+z");
	expect(await text()).toBe("def f():\n    return 1");
});

test("Shift+Enter runs a block without a label that says so", async ({
	page,
}) => {
	await open(page, block("6 * 7"));
	const { host, run, code, output, status } = parts(page);
	await expect(status).toBeEmpty();
	await expect(run).toHaveAttribute("aria-keyshortcuts", "Shift+Enter");
	await expect(code).toHaveAccessibleDescription("Press Shift+Enter to run.");
	await code.focus();
	await page.keyboard.press("Shift+Enter");
	await expect(output).toHaveText("42");
	await expect(status).toBeEmpty();
	await expect(host).toHaveJSProperty("code", "6 * 7");
});

test("tells screen readers what happened", async ({ page }) => {
	await open(page, block("print('two', 'moons')") + block("1 / 0"));
	const [ok, broken] = [parts(page, 0), parts(page, 1)];
	await ok.run.click();
	await expect(ok.spoken).toHaveText("Done. Output: two moons");
	await broken.run.click();
	await expect(broken.spoken).toHaveText(
		"ZeroDivisionError on line 1: division by zero",
	);
});

for (const scheme of ["light", "dark"] as const) {
	test(`fits a 360px screen in ${scheme}`, async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await page.emulateMedia({ colorScheme: scheme });
		await open(
			page,
			block(
				`moons = ["Io", "Europa", "Ganymede", "Callisto", "Amalthea", "Himalia"]\nwhile True: pass`,
				'session="a"',
			) + block("print('x' * 500)"),
			{ head: css(bartleby, follow) },
		);
		const { run, stop, reset, status } = parts(page);
		const fits = () =>
			page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			);
		const rowOf = async (part: typeof run) =>
			Math.round((await part.boundingBox())?.y ?? -1);
		expect(await fits()).toBe(true);
		await run.click();
		await expect(status).toHaveText("Running");
		expect(await fits()).toBe(true);
		await page.waitForTimeout(450);
		await stop.click();
		await expect(status).toHaveText(/^Stopped/);
		expect(await rowOf(reset)).toBe(await rowOf(run));
		await parts(page, 1).run.click();
		await expect(parts(page, 1).output).toContainText("xxx");
		expect(await fits()).toBe(true);
	});
}

type Color = [red: number, green: number, blue: number];

/** The colors behind an element's text, as a reader sees them, most first. */
async function painted(part: Locator): Promise<Color[]> {
	const shot = await part.screenshot({
		animations: "disabled",
		// Only what's behind the text counts, so the text steps aside.
		style: ".toolbar * { color: transparent !important; }",
	});
	const picture = shot.toString("base64");
	return part.evaluate(async (_, source) => {
		const image = new Image();
		image.src = `data:image/png;base64,${source}`;
		await image.decode();
		// The middle, where text goes, without any border above or below it.
		const height = Math.round(image.height * 0.7);
		const width = image.width;
		const canvas = new OffscreenCanvas(width, height).getContext("2d");
		canvas?.drawImage(image, 0, -image.height * 0.15);
		const { data } = canvas?.getImageData(0, 0, width, height) ?? {
			data: [],
		};
		const seen = new Map<string, number>();
		for (let i = 0; i < data.length; i += 4) {
			const color = [data[i], data[i + 1], data[i + 2]].join();
			seen.set(color, (seen.get(color) ?? 0) + 1);
		}
		return [...seen]
			.filter(([, count]) => count > (width * height) / 10)
			.sort(([, a], [, b]) => b - a)
			.map(([color]) => color.split(",").map(Number) as Color);
	}, picture);
}

/** How much an element's text stands out from everything behind it, from 1 to 21. */
async function contrast(part: Locator, behind = part): Promise<number> {
	const text = await part.evaluate((element) => {
		const canvas = new OffscreenCanvas(1, 1).getContext("2d");
		if (!canvas) throw new Error("This browser has no canvas.");
		canvas.fillStyle = getComputedStyle(element).color;
		canvas.fillRect(0, 0, 1, 1);
		return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3) as Color;
	});
	const light = (color: Color) => {
		const [red = 0, green = 0, blue = 0] = color.map((part) => {
			const share = part / 255;
			return share <= 0.04045
				? share / 12.92
				: ((share + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05;
	};
	const ratios = (await painted(behind)).map((color) => {
		const [a, b] = [light(text), light(color)];
		return Math.max(a, b) / Math.min(a, b);
	});
	expect(ratios.length).toBeGreaterThan(0);
	return Math.min(...ratios);
}

/** Run's color at rest: 22% of the soft accent, over the panel. */
const tint = (panel: Color, soft: Color) =>
	panel.map((part, i) => part * 0.78 + (soft[i] ?? 0) * 0.22) as Color;

/** Checks a color, give or take what browsers round differently. */
function expectColor(actual: Color | undefined, expected: Color): void {
	for (const [i, part] of expected.entries())
		expect(
			Math.abs((actual?.[i] ?? -99) - part),
			`${actual} should be ${expected}`,
		).toBeLessThanOrEqual(3);
}

test("Run, Stop, and messages are readable in every look", async ({ page }) => {
	const loop = "while True:\n    pass";
	for (const colorScheme of ["light", "dark"] as const) {
		await page.emulateMedia({ colorScheme });
		await open(page, block(loop) + block(loop, 'class="docs"'), {
			head: css(bartleby, follow, docsLook),
		});
		for (const index of [0, 1]) {
			const { run, stop, status, code } = parts(page, index);
			expect(await contrast(run)).toBeGreaterThan(4.5);
			await run.hover();
			expect(await contrast(run)).toBeGreaterThan(4.5);
			await run.click();
			await expect(status).toHaveText("Running");
			expect(await contrast(stop)).toBeGreaterThan(4.5);
			expect(await contrast(status, stop)).toBeGreaterThan(4.5);
			await code.hover();
			expect(await contrast(stop)).toBeGreaterThan(4.5);
			await stop.click();
			await expect(status).toHaveText(/^Stopped/);
			expect(await contrast(status, run)).toBeGreaterThan(4.5);
		}
	}
});

test("Run is readable in every Bartleby accent", async ({ page }) => {
	await open(page, block("1"), { head: css(bartleby, follow) });
	const { run, copy } = parts(page);
	for (const theme of ["light", "dark"])
		for (const accent of ["blue", "coral", "moss", "teal", "plum"]) {
			await page.locator("html").evaluate(
				(html, values) => {
					for (const [name, value] of values)
						html.setAttribute(`data-${name}`, value);
				},
				[
					["accent", accent],
					["theme", theme],
				] as const,
			);
			for (const part of [copy, run]) {
				await part.hover();
				expect(await contrast(run), `${accent}, ${theme}`).toBeGreaterThan(4.5);
			}
		}
});

test("the whole line between the code and its output is Run", async ({
	page,
}) => {
	await open(page, block("6 * 7", "", SAVED));
	const { host, run, reset, output } = parts(page);
	const box = async (part: Locator) => {
		const found = await part.boundingBox();
		if (!found) throw new Error("This part isn't on the page.");
		return found;
	};
	const panel = await box(host.locator(".block"));
	const line = await box(run);
	expect(panel.width - line.width).toBeLessThanOrEqual(2);
	// Its far end works as well as its label does.
	await run.click({ position: { x: line.width - 4, y: line.height - 4 } });
	await expect(output).toHaveText("42");
	// Now there's something to put back, so Reset gets the end of the line.
	const [shorter, end] = [await box(run), await box(reset)];
	expect(end.x - (shorter.x + shorter.width)).toBeLessThanOrEqual(1);
	expect(panel.x + panel.width - (end.x + end.width)).toBeLessThanOrEqual(1);
});

test("Reset shows up only when there's something to put back", async ({
	page,
}) => {
	await open(page, block("6 * 7", "", SAVED) + block("x = 1"));
	const { host, run, reset, code, output } = parts(page);
	await expect(run).toBeVisible();
	await expect(reset).toBeHidden();
	// After a run, and with the keyboard, which goes on to Run.
	await run.click();
	await expect(output).toHaveText("42");
	await reset.focus();
	await page.keyboard.press("Enter");
	await expect(output).toHaveText("2");
	await expect(output).toHaveAccessibleName("Saved output");
	await expect(reset).toBeHidden();
	await expect(run).toBeFocused();
	// After an edit, in the plain field and then in the fuller editor.
	await code.click();
	await page.keyboard.type("1");
	await expect(host.locator(".cm-content")).toBeVisible();
	await reset.click();
	await expect(host).toHaveJSProperty("code", "6 * 7");
	await expect(reset).toBeHidden();
	await code.click();
	await page.keyboard.type("1");
	await expect(reset).toBeVisible();
	await expect(parts(page, 1).reset).toBeHidden();
	// After a script changes the code, but not when a script makes the block.
	await parts(page, 1).host.evaluate((element) => {
		const made = document.createElement("callie-py");
		made.code = "x = 3";
		element.after(made);
		(element as CalliePy).code = "x = 2";
	});
	await expect(parts(page, 1).reset).toBeVisible();
	await expect(parts(page, 2).run).toBeVisible();
	await expect(parts(page, 2).reset).toBeHidden();
});

test("Copy never hides code for good", async ({ page }) => {
	const long = `# ${"moon ".repeat(13)}end`;
	await page.setViewportSize({ width: 640, height: 700 });
	await open(page, block(`${long}\nx = 1`) + block("x = 1  # short"));
	const { host, code, copy } = parts(page);
	/** Where the first line's text ends, scrolled as far as it goes. */
	const endOfLine = (selector: string) =>
		host.evaluate((element, name) => {
			const root = element.shadowRoot;
			const line = root?.querySelector(name);
			if (!line) throw new Error(`There's no ${name}.`);
			for (const box of root?.querySelectorAll(".code, .cm-scroller") ?? [])
				box.scrollLeft = box.scrollWidth;
			const range = document.createRange();
			range.selectNodeContents(line);
			return Math.max(...[...range.getClientRects()].map((rect) => rect.right));
		}, selector);
	const start = async () => (await copy.boundingBox())?.x ?? 0;
	expect(await endOfLine(".source .token-comment")).toBeLessThanOrEqual(
		await start(),
	);
	await code.click();
	await page.keyboard.press("ControlOrMeta+End");
	await page.keyboard.type("0");
	await expect(host.locator(".cm-content")).toBeVisible();
	expect(await endOfLine(".cm-line")).toBeLessThanOrEqual(await start());
	// A short line doesn't scroll at all.
	const scrolls = await parts(page, 1).host.evaluate((element) => {
		const box = element.shadowRoot?.querySelector(".code");
		return (box?.scrollWidth ?? 0) - (box?.clientWidth ?? 0);
	});
	expect(scrolls).toBe(0);
	// The same goes for a phone, in the fuller editor and in the plain field.
	await page.setViewportSize({ width: 360, height: 740 });
	const clear = async (selector: string) =>
		(await start()) - (await endOfLine(selector));
	// The editor measures itself a moment after the page changes size.
	await expect.poll(() => clear(".cm-line")).toBeGreaterThanOrEqual(0);
	await open(page, block(`${long}\nx = 1`));
	await expect
		.poll(() => clear(".source .token-comment"))
		.toBeGreaterThanOrEqual(0);
});

test("touch screens get code big enough that an iPhone won't zoom in", async ({
	browser,
	browserName,
}) => {
	test.skip(browserName === "firefox", "Firefox can't act as a phone.");
	const context = await browser.newContext({ hasTouch: true, isMobile: true });
	const page = await context.newPage();
	await open(page, block("x = 1") + block("x = 1", "bare"));
	for (const index of [0, 1])
		expect(
			parseFloat(await computed(page, ".input", "font-size", index)),
		).toBeGreaterThanOrEqual(16);
	await context.close();
});

test("everything a finger presses is at least 44px tall", async ({
	browser,
	browserName,
}) => {
	test.skip(browserName === "firefox", "Firefox can't act as a phone.");
	const context = await browser.newContext({
		hasTouch: true,
		isMobile: true,
		viewport: { width: 360, height: 740 },
	});
	const page = await context.newPage();
	const ask = 'input("Which moon? ")';
	await open(
		page,
		["", 'class="docs"', "bare"]
			.map((look, i) => block(ask, `${look} session="${i}"`))
			.join("") + block("1", 'session="0"'),
		{ head: css(bartleby, follow, docsLook, bareLook) },
	);
	for (const index of [0, 1, 2]) {
		const { host, run, stop } = parts(page, index);
		const answer = host.locator(".answer");
		// Near the edge, where a finger is as likely to land.
		await host.locator(".code").tap({ position: { x: 16, y: 3 } });
		await expect(host.locator(".input")).toBeFocused();
		await run.tap();
		await expect(answer).toBeVisible();
		await run.or(stop).focus();
		const small = await host.evaluate((element) =>
			[
				...(element.shadowRoot?.querySelectorAll("button, .code, .question") ??
					[]),
			]
				.filter((part) => part.checkVisibility())
				.map((part) => ({
					part: part.className,
					height: part.getBoundingClientRect().height,
				}))
				.filter(({ height }) => height < 43.9),
		);
		expect(small).toEqual([]);
		await host.locator(".question").tap({ position: { x: 60, y: 3 } });
		await expect(answer).toBeFocused();
		await stop.tap();
	}
	await context.close();
});

test("high contrast modes draw no stray lines", async ({ page }) => {
	await page.emulateMedia({ forcedColors: "active" });
	await open(page, block("x = 1"));
	expect(await computed(page, ".copy", "border-bottom-width")).toBe("0px");
});

for (const [name, attributes, beside] of [
	["code", "", ".source .token-keyword"],
	["title", 'session="moons"', ".about"],
])
	test(`Copy lines up with the ${name} beside it`, async ({ page }) => {
		await open(page, block("import math\nmath.tau", attributes));
		const { host } = parts(page);
		/** The middle of what's drawn, without the space around it. */
		const middle = (selector: string | undefined) =>
			host.evaluate((element, wanted) => {
				const found = element.shadowRoot?.querySelector(wanted ?? "");
				if (!found) throw new Error(`There's no ${wanted}.`);
				const range = document.createRange();
				range.selectNodeContents(found);
				const text = found.textContent ? range : found;
				const { top, bottom } = text.getBoundingClientRect();
				return (top + bottom) / 2;
			}, selector);
		const apart = (await middle(".sheets")) - (await middle(beside));
		expect(Math.abs(apart)).toBeLessThanOrEqual(2);
	});

test("one property changes the accent everywhere", async ({ page }) => {
	await open(page, block("x = 'Io'"), {
		head: "<style>callie-py { --callie-accent: #1f7a6c; }</style>",
	});
	expect(await computed(page, ".token-string", "color")).toBe(
		"rgb(31, 122, 108)",
	);
	const { run } = parts(page);
	expectColor((await painted(run))[0], tint([247, 246, 243], [31, 122, 108]));
	expect(await contrast(run)).toBeGreaterThan(4.5);
});

test("a message on the line doesn't get in Stop's way", async ({ page }) => {
	await open(page, block("while True: pass", 'session="s"'));
	const { run, stop, status } = parts(page);
	await run.click();
	await expect(status).toHaveText("Running");
	const message = await status.boundingBox();
	if (!message) throw new Error("The message isn't on the page.");
	await page.mouse.click(message.x + 90, message.y + message.height / 2);
	await expect(status).toHaveText(/^Stopped\. Python restarted/);
	// A long message makes the line taller, and Run still covers all of it.
	await page.setViewportSize({ width: 540, height: 700 });
	const heights = await Promise.all(
		[run, page.locator("callie-py .toolbar")].map(
			async (part) => (await part.boundingBox())?.height ?? 0,
		),
	);
	expect(heights[0]).toBeGreaterThan(45);
	expect((heights[1] ?? 0) - (heights[0] ?? 0)).toBeLessThanOrEqual(1);
	await expect(stop).toBeHidden();
});

for (const scheme of ["light", "dark"] as const) {
	test(`the line fills as Python downloads in ${scheme}`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		let send = () => {};
		const held = new Promise<void>((done) => {
			send = done;
		});
		await page.route("**/pyodide.asm.wasm", async (route) => {
			await held;
			await route.continue();
		});
		await open(page, block("6 * 7"), { head: css(bartleby, follow) });
		const { run, stop, status, output } = parts(page);
		await run.click();
		// Everything but the last file is here, so the line is part full.
		await expect(status).toHaveText(/^Downloading Python: [1-9]/);
		await expect.poll(async () => (await painted(stop)).length).toBe(2);
		expect(await contrast(stop)).toBeGreaterThan(4.5);
		expect(await contrast(status, stop)).toBeGreaterThan(4.5);
		send();
		await expect(output).toHaveText("42");
	});
}

test("a quick run doesn't make the page jump on a phone", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await open(page, block("import time\ntime.sleep(0.1)\n6 * 7", "", SAVED));
	const { host, run, output } = parts(page);
	await run.click();
	await expect(output).toHaveText("42");
	const heights = await host.evaluate(async (element) => {
		const toolbar = element.shadowRoot?.querySelector(".toolbar");
		if (!toolbar) throw new Error("There's no toolbar.");
		const seen: number[] = [];
		const watcher = new ResizeObserver(([entry]) =>
			seen.push(entry?.contentRect.height ?? 0),
		);
		watcher.observe(toolbar);
		await (element as CalliePy).run();
		await new Promise((done) => setTimeout(done, 500));
		watcher.disconnect();
		return new Set(seen).size;
	});
	expect(heights).toBe(1);
});

test("has the Bartleby look on any page, in the page's color scheme", async ({
	page,
}) => {
	const light = "rgb(247, 246, 243)";
	const dark = "rgb(48, 45, 41)";
	const PLUM: Color = [184, 139, 201];
	await page.emulateMedia({ colorScheme: "dark" });
	await open(
		page,
		block("1") + block("1", 'theme="dark"') + block("1", 'theme="light"'),
	);
	// This page never said it has a dark theme, so the block stays light with it.
	expect(await computed(page, ".block", "background-color")).toBe(light);
	expect(await computed(page, ".block", "background-color", 1)).toBe(dark);
	await page.addStyleTag({ content: ":root { color-scheme: light dark; }" });
	expect(await computed(page, ".block", "background-color")).toBe(dark);
	expect(await computed(page, ".block", "background-color", 2)).toBe(light);
	expectColor((await painted(parts(page, 0).run))[0], tint([48, 45, 41], PLUM));
	expectColor(
		(await painted(parts(page, 2).run))[0],
		tint([247, 246, 243], PLUM),
	);
});

test("follows a Bartleby page's live accent and theme", async ({ page }) => {
	await open(page, block("x = 'Io'"), { head: css(bartleby, follow) });
	const root = page.locator("html");
	const run = async () => (await painted(parts(page).run))[0];
	const string = () => computed(page, ".token-string", "color");
	const panel = () => computed(page, ".block", "background-color");
	expectColor(await run(), tint([247, 246, 243], [111, 160, 216]));
	await root.evaluate((html) => html.setAttribute("data-accent", "teal"));
	expectColor(await run(), tint([247, 246, 243], [95, 184, 168]));
	expect(await string()).toBe("rgb(31, 122, 108)");
	await root.evaluate((html) => html.setAttribute("data-theme", "dark"));
	expect(await string()).toBe("rgb(134, 209, 195)");
	expect(await panel()).toBe("rgb(48, 45, 41)");
	await root.evaluate((html) => html.style.setProperty("--surface", "red"));
	expect(await panel()).toBe("rgb(255, 0, 0)");
});

test("ignores other design systems' generic names", async ({ page }) => {
	await open(page, block("x = 'Io'"), {
		// The bare numbers are how some systems store HSL colors.
		head: css(
			":root { --accent: 210 40% 96%; --ink: 0 0% 0%; --surface: 1; --radius-md: 9px; --font-mono: Papyrus; --_accent: red; }",
		),
	});
	expect(await computed(page, ".token-string", "color")).toBe(
		"rgb(132, 76, 158)",
	);
	expect(await computed(page, ".block", "background-color")).toBe(
		"rgb(247, 246, 243)",
	);
	expect(await computed(page, ".block", "border-top-left-radius")).toBe("8px");
	expect(await computed(page, ".source", "font-family")).toContain(
		"IBM Plex Mono",
	);
});

test("changes its look in 15 lines of CSS or fewer", async ({ page }) => {
	for (const sheet of [docsLook, bareLook]) {
		const lines = sheet
			.replace(/\/\*[\s\S]*?\*\//g, "")
			.split("\n")
			.filter((line) => line.trim());
		expect(lines.length).toBeLessThanOrEqual(15);
	}
	await open(
		page,
		block("x = 'Io'") +
			block("x = 'Io'", 'class="docs"') +
			block("x = 'Io'", "bare"),
		{ head: css(docsLook, bareLook) },
	);
	const panels = await Promise.all(
		[0, 1, 2].map((n) => computed(page, ".block", "background-color", n)),
	);
	expect(panels).toEqual([
		"rgb(247, 246, 243)",
		"rgb(26, 30, 35)",
		"rgba(0, 0, 0, 0)",
	]);
	// Bare drops the look and keeps the layout: the same parts, in the same places.
	expect(await computed(page, ".token-string", "color", 2)).toBe(
		"rgb(0, 0, 0)",
	);
	expect(await computed(page, ".toolbar", "display", 2)).toBe("flex");
	const { run } = parts(page, 2);
	await run.click();
	await expect(parts(page, 2).status).toHaveText("Done, with nothing to show");
});

test("lines up the field with the code behind it", async ({ page }) => {
	await open(
		page,
		block(
			"moons = ['Io', 'Europa', 'Ganymede']\nfor moon in moons:\n    print(moon)",
		) +
			block(
				"moons = ['Io', 'Europa', 'Ganymede']\nfor moon in moons:\n    print(moon)",
				"bare",
			),
		{ head: css(bartleby) },
	);
	for (const index of [0, 1]) {
		const host = page.locator("callie-py").nth(index);
		const source = await host.locator(".source").boundingBox();
		const input = await host.locator(".input").boundingBox();
		expect(input).toEqual(source);
		for (const property of [
			"font",
			"letter-spacing",
			"line-height",
			"tab-size",
		])
			expect(await computed(page, ".input", property, index)).toBe(
				await computed(page, ".source", property, index),
			);
	}
});

test("copies the code as it is now", async ({ page, browserName }) => {
	test.skip(
		browserName !== "chromium",
		"Only Chromium can grant clipboard access.",
	);
	await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
	await open(page, block("x = 1"));
	const { host, code, copy, spoken } = parts(page);
	await type(page, code, "x = 2");
	const [sheets, check] = [host.locator(".sheets"), host.locator(".check")];
	await expect(sheets).toBeVisible();
	await expect(check).toBeHidden();
	await copy.click();
	await expect(check).toBeVisible();
	await expect(sheets).toBeHidden();
	await expect(spoken).toHaveText("Copied.");
	await expect(copy).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
		"x = 2",
	);
	await expect(sheets).toBeVisible();
	await expect(check).toBeHidden();
});

test("copies when the browser refuses its clipboard", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	const long = `x = "${"moon ".repeat(20)}"`;
	await open(page, `${block(long)}<textarea id="paste"></textarea>`, {
		head: `<script>Object.defineProperty(navigator, "clipboard", { value: undefined })</script>`,
	});
	const { host, copy, status } = parts(page);
	const place = () =>
		host.evaluate((element) => {
			const root = element.shadowRoot;
			const input = root?.querySelector<HTMLTextAreaElement>(".input");
			return {
				scrolled: root?.querySelector(".code")?.scrollLeft,
				selected: (input?.selectionEnd ?? 0) - (input?.selectionStart ?? 0),
				fields: root?.querySelectorAll("textarea").length,
			};
		});
	const before = await place();
	await copy.click();
	await expect(host.locator(".check")).toBeVisible();
	await expect(copy).toBeFocused();
	expect(await place()).toEqual(before);
	await page.locator("#paste").focus();
	await page.keyboard.press("ControlOrMeta+v");
	await expect(page.locator("#paste")).toHaveValue(long);
	// When that's refused too, the code is left selected for the reader to copy.
	await page.evaluate(() => {
		document.execCommand = () => false;
	});
	await copy.click();
	await expect(status).toHaveText("Press Ctrl+C or Command+C to copy");
	expect((await place()).selected).toBe(long.length);
});

test("typing with an input method keeps every character", async ({
	page,
	browserName,
}) => {
	test.skip(browserName !== "chromium", "Only Chromium can act out composing.");
	await open(page, block("# hi"));
	const { host, code } = parts(page);
	await code.click();
	await page.keyboard.press("End");
	const client = await page.context().newCDPSession(page);
	for (const text of ["に", "にほ", "にほん", "にほんご"]) {
		await client.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});
		// Long enough for the editor to arrive partway through.
		await page.waitForTimeout(150);
	}
	await client.send("Input.insertText", { text: "日本語" });
	await expect(host.locator(".cm-content")).toBeVisible();
	await expect(host).toHaveJSProperty("code", "# hi日本語");
});

test("readonly works before and after the editor arrives", async ({ page }) => {
	await open(page, block("x = 1"));
	const { host, code } = parts(page);
	await code.click();
	await page.keyboard.press("End");
	await page.keyboard.type("0");
	await expect(host.locator(".cm-content")).toBeVisible();
	await host.evaluate((element) => element.setAttribute("readonly", ""));
	await page.keyboard.type("9");
	await expect(host).toHaveJSProperty("code", "x = 10");
	await host.evaluate((element) => element.removeAttribute("readonly"));
	await page.keyboard.type("5");
	await expect(host).toHaveJSProperty("code", "x = 105");
});

test("shows where focus is, even in a bare block", async ({ page }) => {
	await open(page, block("1", "bare") + block("2", "bare readonly"));
	for (const index of [0, 1]) {
		const { host, code } = parts(page, index);
		const panel = host.locator(".block");
		await expect(panel).toHaveCSS("outline-style", "none");
		await code.focus();
		await expect(panel).toHaveCSS("outline-style", "solid");
	}
});

test("counts only blocks that really share variables", async ({ page }) => {
	const server = 'session="a" jupyter-url="http://localhost:8890/"';
	await open(page, block("1", 'session="a"') + block("2", server));
	const about = (index: number) => parts(page, index).host.locator(".about");
	await expect(about(0)).toHaveText("Keeps its variables between runs");
	await expect(about(1)).toContainText("Keeps its variables between runs");
	await parts(page, 1).host.evaluate((element) =>
		element.removeAttribute("jupyter-url"),
	);
	await expect(parts(page, 0).host.locator(".all")).toHaveText(
		"Run both They share variables (a)",
	);
	await expect(about(0)).toBeHidden();
	await expect(about(1)).toHaveText("Shares variables with 1 other block (a)");
});
