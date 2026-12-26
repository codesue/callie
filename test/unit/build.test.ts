import { readdir, readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { MOST_RESULTS, MOST_TEXT } from "../../src/runtimes/types.ts";

const dist = new URL("../../dist/", import.meta.url);
const read = (name: string) => readFile(new URL(name, dist), "utf8");

it("loads 15 KB gzipped at most before the first Run", async () => {
	const script = await read("callie.js");
	expect(gzipSync(script).byteLength).toBeLessThanOrEqual(15_000);
	// Nothing else loads with it: no static imports, only import() calls.
	expect(script).not.toMatch(/\bimport\s*["'{*]/);
	expect(script).not.toMatch(/\bfrom\s*["']\.\//);
});

it("stops at the same place in Python as on the page", async () => {
	const python = await read("../src/python/runner.py");
	const number = (name: string) =>
		Number(
			new RegExp(`^${name} = ([\\d_]+)$`, "m")
				.exec(python)?.[1]
				?.replaceAll("_", ""),
		);
	expect(number("MAX_OUTPUT")).toBe(MOST_TEXT);
	expect(number("MAX_RESULTS")).toBe(MOST_RESULTS);
});

it("only loads files that are in the package", async () => {
	const files = await readdir(dist);
	const script = await read("callie.js");
	const parts = [...script.matchAll(/import\("\.\/([^"]+)"\)/g)];
	expect(parts.length).toBeGreaterThan(0);
	for (const [, name] of parts) expect(files).toContain(name);
});

it("never writes output as HTML", async () => {
	const names = (await readdir(new URL("../src/", dist))).filter((name) =>
		name.endsWith(".ts"),
	);
	const source = (
		await Promise.all(names.map((name) => read(`../src/${name}`)))
	).join("\n");
	// The one use is the block's own fixed template.
	expect(source.match(/innerHTML/g)).toHaveLength(1);
	expect(source).toContain("root.innerHTML = TEMPLATE");
	expect(source).not.toMatch(/insertAdjacentHTML|outerHTML|document\.write/);
});

it("can be imported on a server, where there's no page", async () => {
	const { CalliePy } = await import(new URL("callie.js", dist).href);
	expect(CalliePy).toBeTypeOf("function");
});

it("includes the licenses of the code it bundles", async () => {
	const notices = await read("third-party-licenses.txt");
	expect(notices).toContain("@codemirror/view");
	expect(notices).toContain("MIT");
});
