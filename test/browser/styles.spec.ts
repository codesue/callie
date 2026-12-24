import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { block, expect, open, parts, test, type } from "./helpers.ts";

const read = (path: string) =>
	readFile(new URL(`../../${path}`, import.meta.url), "utf8");

const bartleby = await read(
	"node_modules/@codesue/bartleby/assets/bartleby.css",
);
const follow = await read("dist/bartleby.css");
const docsLook = await read("site/looks/docs.css");
const bareLook = await read("site/looks/bare.css");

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
	const { code, run, reset, copy, output, host } = parts(page);
	const press = (key: string) => page.keyboard.press(key);

	await press("Tab");
	await expect(page.getByRole("link", { name: "Before" })).toBeFocused();
	await press("Tab");
	await expect(code).toBeFocused();
	expect(await computed(page, ".block", "outline-style")).toBe("solid");
	await press("Tab");
	await expect(run).toBeFocused();
	expect(await computed(page, ".run", "outline-style")).toBe("solid");
	await press("Tab");
	await expect(reset).toBeFocused();
	await press("Tab");
	await expect(copy).toBeFocused();
	await press("Tab");
	await expect(page.getByRole("link", { name: "After" })).toBeFocused();
	for (let i = 0; i < 4; i++) await press("Shift+Tab");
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
		const { run, stop, reset, copy, status } = parts(page);
		const fits = () =>
			page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			);
		const rowOf = async (part: typeof run) =>
			Math.round((await part.boundingBox())?.y ?? -1);
		expect(await fits()).toBe(true);
		expect(await rowOf(reset)).toBe(await rowOf(run));
		expect(await rowOf(copy)).toBe(await rowOf(run));
		await run.click();
		await expect(status).toHaveText("Running");
		expect(await fits()).toBe(true);
		await page.waitForTimeout(450);
		await stop.click();
		await expect(status).toHaveText(/^Stopped/);
		await parts(page, 1).run.click();
		await expect(parts(page, 1).output).toContainText("xxx");
		expect(await fits()).toBe(true);
	});
}

/** How much an element's text stands out from its own solid background, from 1 to 21. */
function contrast(part: Locator): Promise<number> {
	return part.evaluate((element) => {
		const { color, backgroundColor } = getComputedStyle(element);
		const [text = 0, behind = 0] = [color, backgroundColor].map((value) => {
			const [red = 0, green = 0, blue = 0, alpha = 1] = (
				value.match(/[\d.]+/g) ?? []
			).map(Number);
			if (alpha !== 1) throw new Error(`${value} isn't solid`);
			const [r = 0, g = 0, b = 0] = [red, green, blue].map((part) => {
				const share = part / 255;
				return share <= 0.04045
					? share / 12.92
					: ((share + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		});
		return (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05);
	});
}

test("Run and Stop are readable in every look", async ({ page }) => {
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
			await code.hover();
			expect(await contrast(stop)).toBeGreaterThan(4.5);
			await stop.click();
			await expect(run).toBeVisible();
		}
	}
});

test("has the Bartleby look on any page, in the page's color scheme", async ({
	page,
}) => {
	const light = "rgb(247, 246, 243)";
	const dark = "rgb(48, 45, 41)";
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
	expect(await computed(page, ".run", "background-color")).toBe(
		"rgb(95, 184, 168)",
	);
});

test("follows a Bartleby page's live accent and theme", async ({ page }) => {
	await open(page, block("x = 'Io'"), { head: css(bartleby, follow) });
	const root = page.locator("html");
	const run = () => computed(page, ".run", "background-color");
	const string = () => computed(page, ".token-string", "color");
	const panel = () => computed(page, ".block", "background-color");
	expect(await run()).toBe("rgb(111, 160, 216)");
	await root.evaluate((html) => html.setAttribute("data-accent", "plum"));
	expect(await run()).toBe("rgb(184, 139, 201)");
	expect(await string()).toBe("rgb(132, 76, 158)");
	await root.evaluate((html) => html.setAttribute("data-theme", "dark"));
	expect(await string()).toBe("rgb(205, 166, 221)");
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
		"rgb(31, 122, 108)",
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
	const { code, copy, status } = parts(page);
	await type(page, code, "x = 2");
	await copy.click();
	await expect(status).toHaveText("Copied");
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
		"x = 2",
	);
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
	for (const index of [0, 1])
		await expect(about(index)).toHaveText(
			"Shares variables with 1 other block (a)",
		);
});
