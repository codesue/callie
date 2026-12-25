import type { Page } from "@playwright/test";
import { block, expect, open, parts, test } from "./helpers.ts";

const JUPYTER = "http://localhost:8890";
const TOKEN = "callie-test-token";
const HUB = "http://localhost:4173/binder/";
const SAVED = '<pre slot="output"><samp>saved</samp></pre>';

const onServer = `jupyter-url="${JUPYTER}"`;
const onBinder = (repo: string) => `binder="${repo}" binder-url="${HUB}"`;

/** Agrees to run on the server, and gives its token. */
async function agree(page: Page, index = 0): Promise<void> {
	const { host } = parts(page, index);
	await host.getByRole("button", { name: "Run on localhost:8890" }).click();
	await host.getByRole("textbox", { name: "Token" }).fill(TOKEN);
	await host.getByRole("button", { name: "Connect" }).click();
}

const headers = { authorization: `token ${TOKEN}` };

/** The ids of the kernels that a page connects to, newest last. */
function watchKernels(page: Page): string[] {
	const ids: string[] = [];
	page.on("websocket", (socket) => {
		const id = /kernels\/([\w-]+)/.exec(socket.url())?.[1];
		if (id) ids.push(id);
	});
	return ids;
}

/** What the server says about a kernel, asked from outside the page. */
async function exists(page: Page, id: string): Promise<boolean> {
	const url = `${JUPYTER}/api/kernels/${id}`;
	return (await page.request.get(url, { headers })).ok();
}

test("says where code runs, and asks before sending any", async ({ page }) => {
	const requests: string[] = [];
	page.on("request", (request) => requests.push(request.url()));
	await open(
		page,
		block("6 * 7", onServer, SAVED) + block("'second'", onServer),
	);
	const [first, second] = [parts(page, 0), parts(page, 1)];
	await expect(first.host).toContainText("Runs on localhost:8890");

	await first.run.click();
	await expect(first.host).toContainText(
		"Running this sends the code to localhost:8890, outside your browser.",
	);
	const yes = first.host.getByRole("button", { name: "Run on localhost:8890" });
	await expect(yes).toBeFocused();
	await first.host.getByRole("button", { name: "Cancel" }).click();
	await expect(first.run).toBeFocused();
	await expect(first.output).toHaveText("saved");
	await expect(first.output).toHaveAccessibleName("Saved output");
	expect(requests.filter((url) => url.startsWith(JUPYTER))).toEqual([]);

	await first.run.click();
	await agree(page);
	await expect(first.output).toHaveText("42");
	// The second block on the page doesn't ask again.
	await second.run.click();
	await expect(second.output).toHaveText("'second'");

	// The token never lands in the page or its address.
	expect(await page.content()).not.toContain(TOKEN);
	expect(page.url()).not.toContain(TOKEN);
	expect(
		await page.evaluate(
			() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage),
		),
	).toBe("{}{}");
});

test("asks again when a token is wrong, or stops asking", async ({ page }) => {
	await open(page, block("6 * 7", onServer, SAVED));
	const { host, run, output } = parts(page);
	await run.click();
	await host.getByRole("button", { name: "Run on localhost:8890" }).click();
	await expect(host).toContainText("localhost:8890 needs a token.");
	await host.getByRole("textbox", { name: "Token" }).fill("wrong");
	await host.getByRole("button", { name: "Connect" }).click();
	await expect(host).toContainText("localhost:8890 didn't accept that token.");
	await host.getByRole("button", { name: "Cancel" }).click();
	await expect(output).toContainText(
		"localhost:8890 needs a token to run code.",
	);
	await expect(output).toContainText("The saved output is still below.saved");
	await expect(output).toHaveAccessibleName("Saved output");

	await run.click();
	await host.getByRole("textbox", { name: "Token" }).fill(TOKEN);
	await host.getByRole("textbox", { name: "Token" }).press("Enter");
	await expect(output).toHaveText("42");
});

test("behaves like the browser runtime", async ({ page }) => {
	await open(
		page,
		block("import json\n\njson.loads('{')", onServer) +
			block("moon = 'Io'", `${onServer} session="s"`) +
			block("moon", `${onServer} session="s"`) +
			block("moon", onServer) +
			block(
				"import asyncio\nprint('<b>1</b>')\nawait asyncio.sleep(0.1)\nprint('é 🌙')\n'end'",
				onServer,
			) +
			block("import nope", onServer) +
			block(
				"import matplotlib.pyplot as plt\nplt.plot([1, 2])",
				`${onServer} figure-alt="A line"`,
			) +
			block(
				"import subprocess\nsubprocess.run(['echo', 'from a shell']);",
				onServer,
			) +
			block("display('Io', 2)\nprint('after')", onServer),
	);
	const at = (index: number) => parts(page, index);
	await at(0).run.click();
	await agree(page);
	await expect(at(0).error).toContainText('File "<this block>", line 3');
	await expect(at(0).error).not.toContainText("decoder.py");
	await at(1).run.click();
	await expect(at(1).status).toHaveText("Done, with nothing to show");
	await at(2).run.click();
	await expect(at(2).output).toHaveText("'Io'");
	await at(3).run.click();
	await expect(at(3).error).toContainText("NameError");
	await at(4).run.click();
	await expect(at(4).output).toHaveText("<b>1</b>\né 🌙\n'end'");
	await at(5).run.click();
	await expect(at(5).output).toContainText(
		"nope isn't installed on localhost:8890.",
	);
	await at(6).run.click();
	await expect(at(6).output.getByAltText("A line")).toBeVisible();
	await at(7).run.click();
	await expect(at(7).output).toContainText("from a shell");
	await at(8).run.click();
	await expect(at(8).output).toHaveText("'Io'2after");
});

test("stops a loop on the server and keeps its state", async ({ page }) => {
	await open(
		page,
		block("moon = 'Io'", `${onServer} session="s"`) +
			block("print('go')\nwhile True: pass", onServer) +
			block("moon", `${onServer} session="s"`) +
			block(
				"print('go')\nwhile True:\n    try:\n        while True: pass\n    except KeyboardInterrupt: pass",
				onServer,
			),
	);
	const at = (index: number) => parts(page, index);
	await at(0).run.click();
	await agree(page);
	await expect(at(0).status).toHaveText("Done, with nothing to show");
	await at(1).run.click();
	await expect(at(1).output).toHaveText("go");
	await page.waitForTimeout(450);
	await at(1).stop.click();
	await expect(at(1).status).toHaveText("Stopped");
	await at(2).run.click();
	await expect(at(2).output).toHaveText("'Io'");

	// Code that ignores the interrupt needs a restart, which loses state.
	await at(3).run.click();
	await expect(at(3).output).toHaveText("go");
	await page.waitForTimeout(450);
	await at(3).stop.click();
	await expect(at(3).status).toHaveText(/^Stopped\. Python restarted/);
	await at(2).run.click();
	await expect(at(2).error).toContainText("NameError");
});

test("recovers when the server shuts its Python down", async ({ page }) => {
	await open(
		page,
		block("import os\nos.getpid() > 0", onServer) +
			block("import os\nprint('bye')\nos._exit(1)", onServer) +
			block("import time\nprint('go')\ntime.sleep(60)", onServer),
	);
	const [safe, crash, slow] = [parts(page, 0), parts(page, 1), parts(page, 2)];
	const kernels = watchKernels(page);
	await safe.run.click();
	await agree(page);
	await expect(safe.output).toHaveText("True");

	await crash.run.click();
	await expect(crash.output).toContainText(
		"localhost:8890 stopped this page's Python.",
	);
	await safe.run.click();
	await expect(safe.run).toBeVisible();
	await expect(safe.output).toHaveText("True");

	// The server shuts the kernel down without telling the page.
	const end = async () => {
		const url = `${JUPYTER}/api/kernels/${kernels.at(-1)}`;
		expect((await page.request.delete(url, { headers })).ok()).toBe(true);
	};
	await end();
	await safe.run.click();
	await expect(safe.stop).toBeVisible();
	await expect(safe.run).toBeVisible();
	await expect(safe.output).toHaveText("True");

	// And again, while code runs.
	await slow.run.click();
	await expect(slow.output).toHaveText("go");
	await end();
	await expect(slow.output).toContainText(
		"localhost:8890 interrupted this run before it finished.",
	);
});

test("cleans up its kernel when the page closes", async ({ page }) => {
	const kernels = watchKernels(page);
	await open(page, block("1", onServer));
	await parts(page).run.click();
	await agree(page);
	await expect(parts(page).output).toHaveText("1");
	const [id = ""] = kernels;
	expect(await exists(page, id)).toBe(true);
	await page.goto("about:blank");
	await expect.poll(() => exists(page, id)).toBe(false);
});

test("refuses a server address with a token in it", async ({ page }) => {
	await open(
		page,
		block("1", `jupyter-url="${JUPYTER}/?token=${TOKEN}"`, SAVED),
	);
	const { run, host, output } = parts(page);
	await run.click();
	await host.getByRole("button", { name: "Run on localhost:8890" }).click();
	await expect(output).toContainText(
		"This page's server address has a secret in it, so Callie won't use it.",
	);
	await expect(output).toContainText("The saved output is still below.saved");
	await expect(output).toHaveAccessibleName("Saved output");
});

test("falls back to the saved output when a server can't be reached", async ({
	page,
}) => {
	await open(page, block("1", 'jupyter-url="http://localhost:1/"', SAVED));
	const { run, host, output } = parts(page);
	await run.click();
	await host.getByRole("button", { name: "Run on localhost:1" }).click();
	await expect(output).toContainText("Couldn't reach localhost:1.");
	await expect(output).toContainText("The saved output is still below.saved");
	await expect(output).toHaveAccessibleName("Saved output");
});

test("gives up on a server that goes quiet", async ({ page }) => {
	await page.clock.install();
	// The connection opens, takes the first message, and never answers.
	const { promise: asked, resolve } = Promise.withResolvers<void>();
	await page.routeWebSocket(/\/api\/kernels\//, (socket) => {
		socket.onMessage(() => resolve());
	});
	await open(page, block("1", onServer, SAVED));
	const { run, output, status } = parts(page);
	await run.click();
	await agree(page);
	await asked;
	await expect(status).toHaveText("Connecting to localhost:8890");
	await page.clock.fastForward(31_000);
	await expect(output).toContainText("localhost:8890 isn't answering.");
	await expect(output).toContainText("The saved output is still below.saved");
	await expect(output).toHaveAccessibleName("Saved output");
	await expect(run).toBeVisible();
});

test("stops while it connects, and leaves no kernel behind", async ({
	page,
}) => {
	const kernels: string[] = [];
	await page.routeWebSocket(/\/api\/kernels\//, (socket) => {
		kernels.push(/kernels\/([\w-]+)/.exec(socket.url())?.[1] ?? "");
	});
	await open(page, block("1", onServer, SAVED));
	const { run, stop, output, status } = parts(page);
	await run.click();
	await agree(page);
	await expect(status).toHaveText("Connecting to localhost:8890");
	await expect.poll(() => kernels.length).toBe(1);
	expect(await exists(page, kernels[0] ?? "")).toBe(true);
	await stop.click();
	await expect(status).toHaveText("Stopped", { timeout: 1000 });
	await expect(run).toBeVisible();
	await expect(output).toContainText("saved");
	await expect.poll(() => exists(page, kernels[0] ?? "")).toBe(false);
});

test("shows text while code is busy on the server", async ({ page }) => {
	const code =
		"import time\nfor i in range(300):\n    print(i)\nprint('last', end='')\ntime.sleep(30)";
	await open(page, block(code, onServer));
	const { run, stop, output, status } = parts(page);
	await run.click();
	await agree(page);
	await expect(output).toContainText("299\nlast");
	await stop.click();
	await expect(status).toHaveText("Stopped");
});

test("input() asks on a server, and says where the answer goes", async ({
	page,
}) => {
	await open(
		page,
		block(
			"import getpass\nmoon = input('Moon? ')\nsecret = getpass.getpass()\nprint(moon, len(secret))",
			`session="s" ${onServer}`,
		) +
			block("moon = input('Another? ')", `session="s" ${onServer}`) +
			block("moon", `session="s" ${onServer}`),
	);
	const [first, second, last] = [0, 1, 2].map((i) => parts(page, i));
	if (!first || !second || !last) throw new Error("Missing blocks");
	await first.run.click();
	await agree(page);
	const field = first.host.locator(".answer");
	await expect(field).toBeFocused();
	await expect(first.status).toHaveText(
		"Waiting for your answer, which goes to localhost:8890",
	);
	await page.keyboard.type("Io");
	await page.keyboard.press("Enter");
	await expect(field).toHaveAttribute("type", "password");
	await page.keyboard.type("hunter2");
	await page.keyboard.press("Enter");
	await expect(first.output).toHaveText("Moon? Io\nPassword: \nIo 7");

	await second.run.click();
	await expect(second.host.locator(".answer")).toBeFocused();
	await second.stop.click();
	await expect(second.status).toHaveText("Stopped");
	await last.run.click();
	await expect(last.output).toHaveText("'Io'");
});

test("starts a server through Binder", async ({ page }) => {
	await open(page, block("6 * 7", onBinder("codesue/callie"), SAVED));
	const { run, host, output, status } = parts(page);
	await expect(host).toContainText("Runs on localhost:4173");
	await run.click();
	await host.getByRole("button", { name: "Run on localhost:4173" }).click();
	await expect(status).toHaveText(
		"Building this page's environment on localhost:4173",
	);
	await expect(output).toHaveText("saved");
	await expect(output).toHaveAccessibleName("Saved output");
	await expect(output).toHaveText("42");
});

test("can stop while Binder starts", async ({ page }) => {
	await open(page, block("6 * 7", onBinder("codesue/callie"), SAVED));
	const { run, stop, host, output, status } = parts(page);
	await run.click();
	await host.getByRole("button", { name: "Run on localhost:4173" }).click();
	await expect(status).toHaveText(/^Building/);
	await page.waitForTimeout(450);
	await stop.click();
	await expect(status).toHaveText("Stopped");
	await expect(output).toHaveText("saved");
	await expect(output).toHaveAccessibleName("Saved output");
});

for (const [repo, message] of [
	[
		"busy/full",
		"localhost:4173 is full right now. Try again in a few minutes.",
	],
	["busy/limited", "localhost:4173 is full right now."],
	["codesue/broken", "localhost:4173 couldn't start this page's server."],
] as const) {
	test(`keeps the saved output when Binder answers ${repo}`, async ({
		page,
	}) => {
		await open(page, block("1", onBinder(repo), SAVED));
		const { run, host, output } = parts(page);
		await run.click();
		await host.getByRole("button", { name: "Run on localhost:4173" }).click();
		await expect(output).toContainText(message);
		await expect(output).toContainText("The saved output is still below.saved");
		await expect(output).toHaveAccessibleName("Saved output");
	});
}
