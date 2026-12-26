// Packs Callie the way npm would publish it, installs that in an empty project,
// and checks that a page made there runs code: with a bundler, without one, and
// from the CDN address in the README.

import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const project = await mkdtemp(path.join(tmpdir(), "callie-packed-"));
const npm = (cwd: string, ...args: string[]) =>
	execFileSync("npm", args, { cwd, encoding: "utf8", stdio: "pipe" });

function check(what: string, found: unknown, expected: unknown): void {
	if (JSON.stringify(found) !== JSON.stringify(expected))
		throw new Error(`${what}: found ${found}, expected ${expected}`);
	console.log(`${what}: ${found}`);
}

const TYPES: Record<string, string> = {
	".css": "text/css",
	".html": "text/html",
	".js": "text/javascript",
};

/** What jsDelivr sends with a file. */
const CDN_HEADERS = {
	"access-control-allow-origin": "*",
	"cross-origin-resource-policy": "cross-origin",
	"x-content-type-options": "nosniff",
};

/** Uses every path and type that people can import. */
const TYPED = `import {
	type CalliePy,
	type CallieState,
	type RunOutput,
	type RunProblem,
	type RunReport,
} from "@codesue/callie";
import "@codesue/callie/callie.js";
import astro from "@codesue/callie/astro";
import remark from "@codesue/callie/remark";
const block: CalliePy = document.createElement("callie-py");
block.code = "1 + 1";
const states: CallieState[] = [block.state];
block.addEventListener("callie-state", ({ detail }) => states.push(detail.state));
document.addEventListener("callie-state", ({ detail }) => states.push(detail.state));
const report: RunReport = await block.run();
const outputs: RunOutput[] = report.outputs;
const problems: RunProblem[] = report.problems;
console.log(astro(), remark, block.host, outputs, problems);
export {};
`;

const page = (script: string) => `<!DOCTYPE html>
<title>Scratch project</title>
<script type="module" src="${script}"></script>
<callie-py><pre><code>sum(range(10))</code></pre></callie-py>`;

try {
	npm(root, "pack", "--ignore-scripts", "--pack-destination", project);
	const [tarball = ""] = (await readdir(project)).filter((name) =>
		name.endsWith(".tgz"),
	);
	await writeFile(
		path.join(project, "package.json"),
		JSON.stringify({ private: true, type: "module" }),
	);
	npm(project, "install", "--no-audit", "--no-fund", `./${tarball}`);

	const installed = await readdir(path.join(project, "node_modules"));
	check(
		"Packages installed",
		installed.filter((name) => !name.startsWith(".")),
		["@codesue"],
	);
	const files = await readdir(
		path.join(project, "node_modules/@codesue/callie"),
	);
	check("In the package", files.sort(), [
		"README.md",
		"dist",
		"package.json",
		"tools",
	]);
	const { version } = JSON.parse(
		await readFile(path.join(root, "package.json"), "utf8"),
	);
	check(
		"The callie command's version",
		npm(project, "exec", "--offline", "--", "callie", "--version").trim(),
		version,
	);

	// TypeScript knows the tag from the import alone, and importing on a server doesn't fail.
	await writeFile(
		path.join(project, "main.ts"),
		'import "@codesue/callie";\ndocument.querySelector("callie-py")?.run();\n',
	);
	await writeFile(path.join(project, "types.ts"), TYPED);
	for (const [module, resolution] of [
		["nodenext", "nodenext"],
		["esnext", "bundler"],
	] as const)
		execFileSync(
			path.join(root, "node_modules/.bin/tsc"),
			[
				...["--noEmit", "--strict", "--module", module],
				...["--moduleResolution", resolution, "main.ts", "types.ts"],
			],
			{ cwd: project, stdio: "inherit" },
		);
	for (const name of ["astro", "remark"])
		execFileSync(
			"node",
			["--input-type=module", "-e", `await import("@codesue/callie/${name}")`],
			{ cwd: project, stdio: "inherit" },
		);
	execFileSync(
		"node",
		["--input-type=module", "-e", 'await import("@codesue/callie")'],
		{ cwd: project, stdio: "inherit" },
	);

	await build({
		absWorkingDir: project,
		entryPoints: ["main.ts"],
		bundle: true,
		format: "esm",
		splitting: true,
		outdir: "bundled",
		logLevel: "error",
	});
	await writeFile(
		path.join(project, "plain.html"),
		page("/node_modules/@codesue/callie/dist/callie.js"),
	);
	await writeFile(path.join(project, "bundled.html"), page("/bundled/main.js"));

	const server = createServer(async (request, response) => {
		const name = new URL(request.url ?? "/", "http://localhost").pathname;
		try {
			const body = await readFile(path.join(project, name));
			response.writeHead(200, {
				"content-type": TYPES[path.extname(name)] ?? "text/plain",
			});
			response.end(body);
		} catch {
			response.writeHead(404).end();
		}
	}).listen(0);
	const { port } = server.address() as AddressInfo;
	const { HTTPS_PROXY } = process.env;
	const browser = await chromium.launch(
		HTTPS_PROXY
			? { proxy: { server: HTTPS_PROXY, bypass: "localhost" } }
			: undefined,
	);
	try {
		for (const name of ["plain", "bundled"]) {
			const tab = await browser.newPage();
			await tab.goto(`http://localhost:${port}/${name}.html`);
			// The bundled page's own script runs its block.
			if (name === "plain")
				await tab.getByRole("button", { name: "Run" }).click();
			await tab.locator("callie-py .value").waitFor({ timeout: 30_000 });
			check(
				`Output on the ${name} page`,
				await tab.locator("callie-py .output").innerText(),
				"45",
			);
		}

		// The version isn't on the CDN yet, so the packed files answer for it.
		const readme = await readFile(path.join(root, "README.md"), "utf8");
		const address = readme.match(/https:\/\/cdn[^"]*callie\.js/)?.[0] ?? "";
		const folder = address.replace("dist/callie.js", "");
		// A release's README has to load that release.
		if (!version.includes("-"))
			check(
				"The version in the README's address",
				address.match(/@([\d.]+)\//)?.[1],
				version,
			);
		const tab = await browser.newPage();
		const loaded: string[] = [];
		await tab.route(`${folder}**`, async (route) => {
			const name = route.request().url().replace(folder, "");
			loaded.push(name);
			await route.fulfill({
				body: await readFile(
					path.join(project, "node_modules/@codesue/callie", name),
				),
				contentType: `${TYPES[path.extname(name)]}; charset=utf-8`,
				headers: CDN_HEADERS,
			});
		});
		await tab.route("**/cdn.html", (route) =>
			route.fulfill({ body: page(address), contentType: "text/html" }),
		);
		await tab.goto(`http://localhost:${port}/cdn.html`);
		// The first change loads the editor.
		await tab.locator("callie-py .input").fill("sum(range(11))");
		await tab.locator("callie-py .cm-content").waitFor({ timeout: 10_000 });
		await tab.getByRole("button", { name: "Run" }).click();
		await tab.locator("callie-py .value").waitFor({ timeout: 30_000 });
		check(
			"Output on a page that uses the CDN",
			await tab.locator("callie-py .output").innerText(),
			"55",
		);
		check("Loaded from the CDN", loaded.sort(), [
			"dist/callie-editor.js",
			"dist/callie-pyodide.js",
			"dist/callie.js",
		]);
	} finally {
		await browser.close();
		server.close();
	}
} finally {
	await rm(project, { recursive: true, force: true });
}
