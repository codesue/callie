import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { block, expect, open, parts, test, type } from "./helpers.ts";

test("runs, runs again, takes an edit, and resets", async ({ page }) => {
	await open(
		page,
		block(
			'name = "Io"\nprint(name)\nlen(name)',
			"",
			'<pre slot="output"><samp>Io\n2</samp></pre>',
		),
	);
	const { run, code, output, reset, stop, host } = parts(page);

	await expect(output).toHaveText("Io\n2");
	await expect(output).toHaveAccessibleName("Saved output");
	await run.click();
	await expect(stop).toBeVisible();
	await expect(output).toHaveText("Io\n2");
	await expect(run).toBeVisible();

	await run.click();
	await expect(run).toBeVisible();
	await expect(output).toHaveText("Io\n2");

	await type(page, code, 'name = "Callisto"\nprint(name)\nlen(name)');
	await expect(host.locator(".cm-content")).toBeVisible();
	await run.click();
	await expect(output).toHaveText("Callisto\n8");
	await expect(output).toHaveAccessibleName("Output");

	await reset.click();
	await expect(output).toHaveText("Io\n2");
	await expect(output).toHaveAccessibleName("Saved output");
	await expect(code).toHaveText('name = "Io"print(name)len(name)');
	await run.click();
	await expect(output).toHaveText("Io\n2");
});

test("an isolated block starts fresh every time", async ({ page }) => {
	await open(
		page,
		block("try:\n    count += 1\nexcept NameError:\n    count = 1\ncount"),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toHaveText("1");
	await run.click();
	await expect(run).toBeVisible();
	await expect(output).toHaveText("1");
});

test("shows printed HTML as text", async ({ page }) => {
	await open(
		page,
		block(
			'print("<b>hi</b>")\nprint("<img src=x onerror=alert(1)>")\n"<i>x</i>"',
		),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toHaveText(
		"<b>hi</b>\n<img src=x onerror=alert(1)>\n'<i>x</i>'",
	);
	await expect(output.locator("b, img, i")).toHaveCount(0);
});

test("trims a traceback to the reader's code", async ({ page }) => {
	await open(
		page,
		block(
			"import json\n\ndef load(text):\n    return json.loads(text)\n\nload('{')",
		),
	);
	const { run, error, spoken } = parts(page);
	await run.click();
	await expect(error).toContainText('File "<this block>", line 6, in <module>');
	await expect(error).toContainText('File "<this block>", line 4, in load');
	await expect(error).toContainText("JSONDecodeError: Expecting property name");
	await expect(error).not.toContainText("decoder.py");
	await expect(error).not.toContainText("callie_runner");
	await expect(spoken).toContainText("JSONDecodeError on line 4");
});

test("stops an infinite loop, says state is lost, and runs again", async ({
	page,
}) => {
	await open(
		page,
		block("moon = 'Io'", 'session="s"') +
			block("print('looping')\nwhile True: pass") +
			block("moon", 'session="s"'),
	);
	const [first, loop, last] = [parts(page, 0), parts(page, 1), parts(page, 2)];
	await first.run.click();
	await expect(first.status).toHaveText("Done, with nothing to show");

	await loop.run.click();
	await expect(loop.output).toHaveText("looping");
	// The page still answers while Python is stuck.
	expect(await page.evaluate(() => 1 + 1)).toBe(2);
	await page.waitForTimeout(500);
	await loop.stop.click();
	await expect(loop.status).toHaveText(
		"Stopped. Python restarted, so variables from earlier runs are gone.",
	);
	await expect(first.status).toHaveText(
		"Python restarted, so this block's variables are gone",
	);

	await last.run.click();
	await expect(last.error).toContainText("NameError");
	await first.run.click();
	await expect(first.status).toHaveText("Done, with nothing to show");
	await last.run.click();
	await expect(last.output).toHaveText("'Io'");
});

test("stops with an interrupt on isolated pages, and keeps state", async ({
	page,
}) => {
	await open(
		page,
		block("moon = 'Io'", 'session="s"') +
			block("while True: pass") +
			block("moon", 'session="s"'),
		{
			headers: {
				"cross-origin-opener-policy": "same-origin",
				"cross-origin-embedder-policy": "require-corp",
			},
		},
	);
	expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
	const [first, loop, last] = [parts(page, 0), parts(page, 1), parts(page, 2)];
	await first.run.click();
	await expect(first.status).toHaveText("Done, with nothing to show");
	await loop.run.click();
	await expect(loop.status).toHaveText("Running");
	await page.waitForTimeout(500);
	await loop.stop.click();
	await expect(loop.status).toHaveText("Stopped");
	await last.run.click();
	await expect(last.output).toHaveText("'Io'");
});

test("ends code that ignores the interrupt", async ({ page }) => {
	await open(
		page,
		block(
			"while True:\n    try:\n        while True: pass\n    except KeyboardInterrupt:\n        pass",
			'session="s"',
		),
		{
			headers: {
				"cross-origin-opener-policy": "same-origin",
				"cross-origin-embedder-policy": "require-corp",
			},
		},
	);
	const { run, stop, status } = parts(page);
	await run.click();
	await expect(status).toHaveText("Running");
	await page.waitForTimeout(500);
	await stop.click();
	await expect(status).toHaveText(/^Stopped\. Python restarted/);
});

test("shows printed text while the code is still running", async ({ page }) => {
	await open(
		page,
		block(
			"import time\nfor n in range(3):\n    print(n)\n    time.sleep(1.5)\nprint('end')",
		),
	);
	const { run, stop, output } = parts(page);
	await run.click();
	await expect(output).toHaveText("0");
	await expect(stop).toBeVisible();
	await expect(output).toHaveText("0\n1", { timeout: 2500 });
	await expect(output).toHaveText("0\n1\n2\nend");
});

test("survives far more output than it shows", async ({ page }) => {
	await open(page, block("for n in range(400_000):\n    print(n)"));
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toContainText(
		"This printed more than Callie shows, so the rest is left out after 200,000 characters.",
	);
	await expect(run).toBeVisible();

	// Text from C code gets here in pieces of its own size.
	await open(
		page,
		block("import os\nos.write(1, b'x' * 300_000 + b'\\n')\nprint('end')"),
	);
	await run.click();
	await expect(output).toHaveText(
		/^x{200000}\s*This printed more than Callie shows[^x]*$/,
	);
});

test("shows only so many results in HTML", async ({ page }) => {
	await open(
		page,
		block(
			"class Moon:\n    def _repr_html_(self): return '<p>Io</p>'\nfor n in range(200): display(Moon())",
			"rich-output",
		),
	);
	const { host, run, output } = parts(page);
	await run.click();
	await expect(output).toContainText("so the rest are left out");
	await expect(run).toBeVisible();
	await expect(host.locator("iframe")).toHaveCount(50);
});

test("Stop works at once, however fast the code shows things", async ({
	page,
}) => {
	const forever = [
		"while True: print('x' * 1000)",
		"while True: display('x' * 1000)",
		"while True: display(1)",
		"import os\nwhile True: os.write(1, b'x' * 100 + b'\\n')",
	];
	await open(page, block("1") + forever.map((code) => block(code)).join(""));
	await parts(page).run.click();
	await expect(parts(page).output).toHaveText("1");
	for (const i of forever.keys()) {
		const { run, stop, output, status } = parts(page, i + 1);
		await run.click();
		await expect(output).toContainText(/the rest (?:is|are) left out/);
		const start = Date.now();
		await stop.click();
		await expect(status).toHaveText("Stopped");
		expect(Date.now() - start).toBeLessThan(1000);
		// The note is there once, and there's a limit to what's above it.
		const { length = 0, notes } = await output.evaluate((element) => ({
			length: element.textContent?.length,
			notes: element.querySelectorAll(".note").length,
		}));
		expect(length).toBeLessThan(201_000);
		expect(notes).toBe(1);
	}
});

test("output and errors that take turns don't freeze the page", async ({
	page,
}) => {
	await open(
		page,
		block(
			"import sys\nfor n in range(40_000):\n    print('a')\n    print('b', file=sys.stderr)",
		),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(run).toBeVisible();
	const { text, elements } = await output.evaluate((element) => ({
		text: element.textContent,
		elements: element.querySelectorAll("*").length,
	}));
	// Nothing is lost. Only the colors stop changing.
	expect(text).toBe("a\nb\n".repeat(40_000));
	expect(elements).toBeLessThan(3000);
});

test("shortens an error that's millions of characters long", async ({
	page,
}) => {
	await open(page, block("raise ValueError('x' * 5_000_000)"));
	const { run, error } = parts(page);
	await run.click();
	await expect(error).toContainText("ValueError: xxx");
	const text = (await error.textContent()) ?? "";
	expect(text.length).toBeLessThan(51_000);
	expect(text.endsWith("x...")).toBe(true);
});

test("the page below doesn't jump while a block runs again", async ({
	page,
}) => {
	await open(
		page,
		`${block(
			"import time\ntime.sleep(1)\nfor n in range(8): print(n)",
			"",
			'<pre slot="output">0\n1\n2\n3\n4\n5\n6\n7</pre>',
		)}<p id="after">After.</p>${block("pass")}`,
	);
	const { run, output, status } = parts(page);
	// Python starts in another block, so this measures the run alone.
	await parts(page, 1).run.click();
	await expect(parts(page, 1).status).toContainText("Done");
	const height = () =>
		output.evaluate((element) => element.getBoundingClientRect().height);
	const saved = await height();
	await run.click();
	await expect(status).toHaveText("Running");
	await expect(output).toHaveText("");
	expect(await height()).toBe(saved);
	await expect(output).toContainText("7");
	await expect(run).toBeVisible();
	const label = 40;
	expect(Math.abs((await height()) - saved)).toBeLessThan(label);

	// With nothing to show, the space goes away at the end.
	await run.evaluate((button) => {
		const { host } = button.getRootNode() as ShadowRoot;
		(host as HTMLElement & { code: string }).code = "pass";
	});
	await run.click();
	await expect(status).toHaveText("Done, with nothing to show");
	await expect(output).toBeHidden();
});

test("supports top-level await and progress bars", async ({ page }) => {
	await open(
		page,
		block(
			"import asyncio, sys\nfor n in range(3):\n    print(f'\\r{n + 1} of 3', end='', flush=True)\n    await asyncio.sleep(0.05)\nprint()\nawait asyncio.sleep(0, 'done')",
		),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toHaveText("3 of 3\n'done'");
});

test("queues a second block, and can stop it while it waits", async ({
	page,
}) => {
	await open(
		page,
		block("import time\ntime.sleep(2)\n'one'") +
			block("'two'") +
			block("'three'"),
	);
	const [one, two, three] = [parts(page, 0), parts(page, 1), parts(page, 2)];
	await one.run.click();
	await expect(one.status).toHaveText("Running");
	await two.run.click();
	await three.run.click();
	await expect(two.status).toHaveText("Waiting for another block to finish");
	await page.waitForTimeout(450);
	await two.stop.click();
	await expect(two.status).toHaveText("Stopped");
	await expect(one.output).toHaveText("'one'");
	await expect(three.output).toHaveText("'three'");
	await expect(two.output).toBeHidden();
});

test("shares variables within a session and says so", async ({ page }) => {
	await open(
		page,
		block("def double(x):\n    return x * 2", 'session="math"') +
			block("double(21)", 'session="math"') +
			block("double(21)") +
			block("double(21)", 'session="other"'),
	);
	const [define, use, alone, other] = [0, 1, 2, 3].map((n) => parts(page, n));
	if (!define || !use || !alone || !other) throw new Error("Missing blocks");
	await expect(define.host).toContainText("They share variables (math)");
	await expect(use.host).toContainText(
		"Shares variables with 1 other block (math)",
	);
	await expect(alone.host).not.toContainText(/shares? variables/i);

	await use.run.click();
	await expect(use.output).toContainText(
		"This block uses variables from the ones above it. To run them in order, press Run both above the first one.",
	);
	await define.run.click();
	await expect(define.status).toHaveText("Done, with nothing to show");
	await use.run.click();
	await expect(use.output).toHaveText("42");
	await alone.run.click();
	await expect(alone.error).toContainText("NameError");
	await other.run.click();
	await expect(other.error).toContainText("NameError");
});

test("display() shows values before the code ends", async ({ page }) => {
	await open(
		page,
		block(
			"class Moon:\n    def _repr_html_(self): return '<b>Io</b>'\ndisplay('Io', 2)\nprint('then')\ndisplay(Moon())",
			"rich-output",
		),
	);
	const { run, output, host } = parts(page);
	await run.click();
	await expect(output).toHaveText("'Io'2then");
	await expect(
		host.frameLocator("iframe").getByText("Io", { exact: true }),
	).toBeVisible();
});

for (const [name, attributes, saved] of [
	["hide-output starts a block", "hide-output", '<pre slot="output">42</pre>'],
	["an empty output starts a block", "", '<pre slot="output"></pre>'],
] as const)
	test(`${name} with only its code`, async ({ page }) => {
		await open(page, block("6 * 7", attributes, saved));
		const { run, output, reset } = parts(page);
		await expect(output).toBeHidden();
		await run.click();
		await expect(output).toHaveText("42");
		await reset.click();
		await expect(output).toBeHidden();
		// There's nothing saved to mention, either.
		await page.route("**/pyodide.asm.wasm", (route) => route.abort());
		await page.reload();
		await run.click();
		await expect(output).toHaveText(/Run to try again\.$/);
	});

test("keeps the saved output when Python can't download", async ({ page }) => {
	await page.route("**/pyodide.asm.wasm", (route) => route.abort());
	await open(
		page,
		block("1 + 1", "", '<pre slot="output"><samp>2</samp></pre>'),
	);
	const { run, output, code } = parts(page);
	await run.click();
	await expect(output).toContainText("Couldn't download Python.");
	await expect(output).toContainText("The saved output is still below.");
	await expect(output).toContainText("The saved output is still below.2");
	await expect(output).toHaveAccessibleName("Saved output");
	await expect(code).toHaveValue("1 + 1");

	// The connection comes back, and Run works without a reload.
	await page.unroute("**/pyodide.asm.wasm");
	await run.click();
	await expect(output).toHaveText("2");
});

test("reads well with JavaScript off", async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await open(
		page,
		block("print('hi')", "", '<pre slot="output"><samp>hi</samp></pre>'),
	);
	await expect(page.locator("callie-py code")).toBeVisible();
	await expect(page.locator("callie-py code")).toHaveText("print('hi')");
	await expect(page.locator("callie-py samp")).toBeVisible();
	await expect(page.getByRole("button")).toHaveCount(0);
	await context.close();
});

test("stops when its block is removed from the page", async ({ page }) => {
	await open(page, block("while True: pass") + block("'next'"));
	const [loop, next] = [parts(page, 0), parts(page, 1)];
	await loop.run.click();
	await expect(loop.status).toHaveText("Running");
	await loop.host.evaluate((element) => element.remove());
	await parts(page, 0).run.click();
	await expect(parts(page, 0).output).toHaveText("'next'");
	expect(next).toBeTruthy();
});

test("works under a strict content security policy", async ({ page }) => {
	const refused: string[] = [];
	page.on("console", (message) => {
		if (/content security policy/i.test(message.text()))
			refused.push(message.text());
	});
	await open(page, block("print('hi')\n6 * 7"), {
		headers: {
			"content-security-policy": [
				"default-src 'none'",
				"script-src 'self' 'wasm-unsafe-eval'",
				"worker-src blob:",
				"connect-src 'self'",
			].join("; "),
		},
	});
	const { host, code, run, output } = parts(page);
	await run.click();
	await expect(output).toHaveText("hi\n42");
	await type(page, code, "'edited'");
	await expect(host.locator(".cm-content")).toBeVisible();
	await run.click();
	await expect(output).toHaveText("'edited'");
	expect(refused).toEqual([]);
});

test("says why when the browser won't start Python", async ({ page }) => {
	await open(page, block("6 * 7"), {
		head: `<meta http-equiv="content-security-policy" content="worker-src 'none'">`,
	});
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toContainText("add worker-src blob: to its");

	await open(page, block("6 * 7"), {
		headers: {
			"content-security-policy":
				"script-src 'self' 'unsafe-inline'; worker-src blob:",
		},
	});
	await run.click();
	await expect(output).toContainText("add 'wasm-unsafe-eval' to script-src in");

	// Pyodide would wait forever for a file that the browser can't read.
	await open(page, block("6 * 7"));
	await page.route("**/pyodide.asm.wasm", (route) =>
		route.fulfill({ contentType: "application/wasm", body: "not Python" }),
	);
	await run.click();
	await expect(output).toContainText("Couldn't download Python");
	await page.unroute("**/pyodide.asm.wasm");
	await run.click();
	await expect(output).toHaveText("42");

	// Whether a page that's open as a file can start Python is up to the browser.
	const file = test.info().outputPath("page.html");
	await writeFile(
		file,
		`<!DOCTYPE html><meta name="callie-pyodide-src" content="http://localhost:4173/pyodide/"><script type="module" src="http://localhost:4173/dist/callie.js"></script>${block("6 * 7")}`,
	);
	await page.goto(pathToFileURL(file).href);
	await run.click();
	await expect(output).toContainText(/^42$|open as a file/);
});

test("can be made and run from JavaScript", async ({ page }) => {
	await open(page, "<div id=here></div>");
	const found = await page.evaluate(async () => {
		const made = document.createElement("callie-py");
		made.code = "6 * 7";
		const states: string[] = [];
		document.addEventListener("callie-state", () => states.push(made.state));
		document.querySelector("#here")?.append(made);
		await made.run();
		return { code: made.code, states };
	});
	expect(found.code).toBe("6 * 7");
	expect(found.states.at(0)).toBe("loading");
	expect(found.states.at(-1)).toBe("idle");
	await expect(parts(page).output).toHaveText("42");
});

test("says so when code interrupts itself", async ({ page }) => {
	await open(page, block("print('hi')\nraise KeyboardInterrupt"));
	const { run, output, spoken } = parts(page);
	const message = "The code itself interrupted this run before it finished.";
	await run.click();
	await expect(output).toHaveText(`hi\n${message}`);
	await expect(spoken).toHaveText(message);
	await expect(run).toBeVisible();
	await expect(spoken).toHaveText(message);
});

test("shows everything printed before the code hangs", async ({ page }) => {
	const code =
		"for i in range(300):\n    print(i)\nprint('last', end='')\nwhile True:\n    pass";
	await open(page, block(code));
	const { run, stop, output } = parts(page);
	await run.click();
	await expect(output).toContainText("299\nlast");
	await stop.click();
	await expect(output).toContainText("299\nlast");
});

test("a double-click counts once", async ({ page }) => {
	await open(page, block("print('go')\nwhile True:\n    pass"));
	const { run, stop, status, output } = parts(page);
	await run.dblclick();
	await expect(output).toHaveText("go");
	await expect(status).toHaveText("Running");
	await stop.dblclick();
	await expect(status).toHaveText(/^Stopped/);
	await expect(run).toBeVisible();
});

// WebKit's own errors have no stack, so Pyodide used to wait on these forever.
test("code hears about a request that fails", async ({ page }) => {
	await open(
		page,
		block(`from js import fetch
from pyodide.code import run_js
try:
    await fetch("http://localhost:1/")
except Exception as error:
    print("fetch:", type(error).__name__)
try:
    await run_js("import('http://localhost:1/moons.js')")
except Exception as error:
    print("import:", type(error).__name__)`),
	);
	const { run, output } = parts(page);
	await run.click();
	await expect(output).toHaveText("fetch: JsException\nimport: JsException");
});

test("runs asyncio.run, or says what to write instead", async ({ page }) => {
	const main =
		"import asyncio\n\nasync def main():\n    await asyncio.sleep(0.01)\n    return 'done'\n\n";
	await open(
		page,
		block(`${main}if __name__ == "__main__":\n    print(asyncio.run(main()))`) +
			block(`${main}def go():\n    asyncio.run(main())\n\ngo()`),
	);
	const [top, inside] = [parts(page, 0), parts(page, 1)];
	await top.run.click();
	await expect(top.output).toHaveText("done");
	await inside.run.click();
	await expect(inside.error).toContainText(
		"RuntimeError: asyncio.run() doesn't work inside a function here. Use await instead.",
	);
	await expect(inside.output).not.toContainText("RuntimeWarning");
});

test("keeps one session's code out of another's errors", async ({ page }) => {
	await open(
		page,
		block("def f():\n    raise ValueError('mine')", 'session="a"') +
			block("x = 1\ny = 2  # not mine", 'session="b"') +
			block("f()", 'session="a"'),
	);
	for (const index of [0, 1, 2]) await parts(page, index).run.click();
	await expect(parts(page, 2).error).toContainText("raise ValueError('mine')");
	await expect(parts(page, 2).error).not.toContainText("not mine");
});

test("a task left behind doesn't print in another block", async ({ page }) => {
	const task =
		"import asyncio\n\nasync def tick():\n    for i in range(50):\n        print('tick', i)\n        await asyncio.sleep(0.02)\n\ntask = asyncio.create_task(tick())\nawait asyncio.sleep(0.03)";
	const wait = "import asyncio\nawait asyncio.sleep(0.3)\nprint('mine')";
	await open(
		page,
		block(task) +
			block(wait) +
			block(task, 'session="a"') +
			block(`${wait}\nawait task`, 'session="a"'),
	);
	for (const index of [0, 1, 2, 3]) {
		await parts(page, index).run.click();
		await expect(parts(page, index).output).toContainText(/tick|mine/);
		await expect(parts(page, index).run).toBeVisible();
	}
	await expect(parts(page, 0).output).toContainText("tick 0");
	await expect(parts(page, 1).output).toHaveText("mine");
	// In a session, the next block can wait for the task, and see what it prints.
	await expect(parts(page, 3).output).toContainText("tick 49");
});

test("shows why code exits", async ({ page }) => {
	await open(page, block("import sys\nsys.exit('bad input')"));
	await parts(page).run.click();
	await expect(parts(page).output).toHaveText("bad input");
});

test("says when a part of Python doesn't work in the browser", async ({
	page,
}) => {
	await open(page, block("import tkinter"));
	await parts(page).run.click();
	const hint = "tkinter is part of Python, but it doesn't work in the browser.";
	await expect(parts(page).output).toContainText(hint);
	await expect(parts(page).spoken).toContainText(hint);
});

test("mentions variables after Stop only when some are gone", async ({
	page,
}) => {
	await open(page, block("print('go')\nwhile True: pass"));
	const { run, stop, status, output } = parts(page);
	await run.click();
	await expect(output).toHaveText("go");
	await page.waitForTimeout(450);
	await stop.click();
	await expect(status).toHaveText("Stopped");
});

test("the README's whole page works, and fits a phone", async ({
	browser,
	browserName,
}) => {
	const readme = await readFile(
		new URL("../../README.md", import.meta.url),
		"utf8",
	);
	const html = /```html\n(<!DOCTYPE html>[\s\S]*?)```/.exec(readme)?.[1] ?? "";
	const script = /src="https:\/\/cdn\S*\/dist\/callie\.js"/;
	expect(html).toMatch(script);
	const context = await browser.newContext({
		viewport: { width: 360, height: 740 },
		hasTouch: true,
		isMobile: browserName !== "firefox",
	});
	const page = await context.newPage();
	const kept = await page.request.post("http://localhost:4173/pages/", {
		data: { html: html.replace(script, 'src="/dist/callie.js"'), headers: {} },
	});
	await page.goto(`http://localhost:4173${await kept.text()}`);
	const { run, output } = parts(page);
	await run.tap();
	await expect(output).toHaveText("Callisto goes around 22 times a year");
	expect(await page.evaluate(() => innerWidth)).toBe(360);
	await context.close();
});

// WebKit used to keep running loops that were stopped, until there was too little
// processor time left to start Python again.
test("stopping loops again and again leaves nothing running", async ({
	page,
}) => {
	await open(page, block("while True:\n    pass"));
	const { run, stop, status } = parts(page);
	for (let i = 0; i < 6; i++) {
		await run.click();
		await expect(status).toHaveText("Running", { timeout: 15_000 });
		await stop.click();
		await expect(status).toHaveText(/^Stopped/);
	}
});
