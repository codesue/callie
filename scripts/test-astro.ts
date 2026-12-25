// Installs the packed package in the small Astro site in test/astro/, builds it
// with each of Astro's two Markdown processors, and tries its pages in Chromium.

import { execFile, execFileSync } from "node:child_process";
import {
	cp,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, chromium } from "@playwright/test";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = promisify(execFile);
const site = await mkdtemp(path.join(tmpdir(), "callie-astro-"));

function check(what: string, found: unknown, expected: unknown): void {
	if (JSON.stringify(found) !== JSON.stringify(expected))
		throw new Error(
			`${what}: found ${JSON.stringify(found)}, expected ${JSON.stringify(expected)}`,
		);
	console.log(`${what}: ${JSON.stringify(found)}`);
}

const astro = (processor: string) =>
	run("npx", ["astro", "build", "--outDir", processor], {
		cwd: site,
		env: {
			...process.env,
			PROCESSOR: processor,
			ASTRO_TELEMETRY_DISABLED: "1",
		},
	});

const TYPES: Record<string, string> = {
	".css": "text/css",
	".html": "text/html",
	".js": "text/javascript",
	".svg": "image/svg+xml",
};

async function serve(folder: string) {
	const server = createServer(async (request, response) => {
		const { pathname } = new URL(request.url ?? "/", "http://localhost");
		const name = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
		try {
			const body = await readFile(path.join(folder, name));
			response.writeHead(200, {
				"content-type": TYPES[path.extname(name)] ?? "text/plain",
			});
			response.end(body);
		} catch {
			response.writeHead(404).end();
		}
	});
	await new Promise<void>((ready) => server.listen(0, ready));
	return server;
}

async function tryPages(browser: Browser, processor: string): Promise<void> {
	const server = await serve(path.join(site, processor));
	const home = `http://localhost:${(server.address() as AddressInfo).port}/`;
	try {
		// Without JavaScript, the code and its saved output are there to read.
		const quiet = await browser.newContext({ javaScriptEnabled: false });
		const still = await quiet.newPage();
		await still.goto(home);
		check(
			`${processor}: saved output without JavaScript`,
			await still.locator("callie-py samp").allInnerTexts(),
			["21.0", "\"a\" -- <b> {'Io': 1.769}"],
		);
		check(
			`${processor}: the figure without JavaScript`,
			await still.getByAltText("A square").isVisible(),
			true,
		);
		await quiet.close();

		const context = await browser.newContext();
		const page = await context.newPage();
		const loaded: string[] = [];
		page.on("request", (request) => {
			const [name] = /callie[^/]*\.js$/.exec(request.url()) ?? [];
			if (name) loaded.push(name.split(".")[0] ?? "");
		});
		await page.goto(`${home}plain/`, { waitUntil: "networkidle" });
		check(`${processor}: Callie's files on a page with no block`, loaded, []);

		// Astro swaps pages without loading a new one, and the blocks still work.
		await page.getByRole("link", { name: "Moons" }).click();
		const second = page.getByRole("group", { name: "Second" });
		await second.getByText("Shares variables with 1 other block").waitFor();
		check(
			`${processor}: Callie's files on a page with blocks`,
			[...new Set(loaded)],
			["callie"],
		);
		check(
			`${processor}: accessibility problems`,
			(await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id),
			[],
		);
		for (const name of ["First", "Second"]) {
			const block = page.getByRole("group", { name, exact: true });
			await block.getByRole("button", { name: "Run", exact: true }).click();
			await block.getByRole("button", { name: "Reset" }).waitFor();
			await block.locator(".printed, .value").waitFor({ timeout: 60_000 });
		}
		check(
			`${processor}: what the second block shows`,
			await second.locator(".output").innerText(),
			"1.769",
		);

		await page.goto(`${home}mdx/`);
		const block = page.getByRole("group", { name: "First" });
		check(
			`${processor}: saved output in MDX`,
			await block.locator("[part~=output-text]").innerText(),
			"{1: '<b>'}",
		);
		check(
			`${processor}: the figure in MDX`,
			await page.getByAltText("A square").isVisible(),
			true,
		);
		await context.close();

		// The command finds the same blocks in the Markdown and on the page.
		const { stdout } = await run(
			"npx",
			[
				"callie",
				"save",
				"--check",
				"src/pages/mdx.mdx",
				"--page",
				`${home}mdx/`,
			],
			{
				cwd: site,
				env: { ...process.env, NODE_PATH: path.join(root, "node_modules") },
			},
		).catch((error) => error);
		check(
			`${processor}: callie save on the page`,
			stdout.split("\n")[0],
			"src/pages/mdx.mdx:6: out of date. It doesn't show a figure at the end now.",
		);
	} finally {
		server.close();
	}
}

try {
	execFileSync(
		"npm",
		["pack", "--ignore-scripts", "--pack-destination", site],
		{ cwd: root, stdio: "pipe" },
	);
	await cp(path.join(root, "test/astro"), site, { recursive: true });
	const [tarball = ""] = (await readdir(site)).filter((name) =>
		name.endsWith(".tgz"),
	);
	await run("npm", ["install", "--no-audit", "--no-fund", `./${tarball}`], {
		cwd: site,
	});
	await run(
		path.join(root, "node_modules/.bin/tsc"),
		"--noEmit --strict --skipLibCheck --module nodenext --types node --typeRoots"
			.split(" ")
			.concat(path.join(root, "node_modules/@types"), "astro.config.ts"),
		{ cwd: site },
	).catch(({ stdout }) => {
		throw new Error(stdout);
	});
	console.log("Astro's types accept the integration");

	const processors = ["satteri", "remark"];
	// They share a cache folder, so one at a time.
	for (const processor of processors) await astro(processor);
	const { HTTPS_PROXY } = process.env;
	const browser = await chromium.launch(
		HTTPS_PROXY
			? { proxy: { server: HTTPS_PROXY, bypass: "localhost" } }
			: undefined,
	);
	try {
		await Promise.all(
			processors.map((processor) => tryPages(browser, processor)),
		);
	} finally {
		await browser.close();
	}

	// A typo stops the build, and the message says what and where.
	await writeFile(
		path.join(site, "src/pages/typo.md"),
		"```python run sesion=a\n1\n```\n",
	);
	for (const processor of processors) {
		const said = await astro(processor).then(
			() => "nothing",
			({ stdout, stderr }) => stdout + stderr,
		);
		if (!/typo\.md/.test(said) || !/has sesion, which isn't/.test(said))
			throw new Error(`${processor} didn't explain a typo:\n${said}`);
		console.log(`${processor}: a typo stops the build, and says where`);
	}
} finally {
	await rm(site, { recursive: true, force: true });
}
