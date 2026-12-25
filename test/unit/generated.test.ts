// These fail when Bartleby or Pyodide has been updated and the values Callie
// copied from them haven't. Run npm run generate to bring them in line.

import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import {
	bartlebyTokens,
	importsFile,
	pyodideVersion,
	unpackedSize,
} from "../../scripts/generate.ts";
import {
	PYODIDE_FILES,
	PYODIDE_URL,
	PYODIDE_VERSION,
} from "../../src/pyodide.generated.ts";
import { BARTLEBY } from "../../src/styles/bartleby.generated.ts";

it("has the design values in the installed bartleby.css", async () => {
	expect(BARTLEBY).toEqual(await bartlebyTokens());
});

it("uses every Bartleby value it copies, and copies every one it uses", async () => {
	const look = await readFile(
		new URL("../../src/styles/look.css", import.meta.url),
		"utf8",
	);
	const used = new Set(
		[...look.matchAll(/var\(--bartleby-([\w-]+)\)/g)].map((match) => match[1]),
	);
	expect([...used].sort()).toEqual(Object.keys(BARTLEBY).sort());
});

it("follows only custom properties that bartleby.css has", async () => {
	const follow = await readFile(
		new URL("../../src/styles/follow-bartleby.css", import.meta.url),
		"utf8",
	);
	const bartleby = await readFile(
		new URL(import.meta.resolve("@codesue/bartleby/bartleby.css")),
		"utf8",
	);
	for (const [, name] of follow.matchAll(/var\(--([\w-]+)\)/g))
		expect(bartleby, `--${name}`).toContain(`--${name}:`);
});

it("knows the installed Pyodide's version and file sizes", async () => {
	expect(PYODIDE_VERSION).toBe(await pyodideVersion());
	expect(PYODIDE_URL).toContain(`/v${PYODIDE_VERSION}/`);
	for (const file of PYODIDE_FILES)
		expect(file.size, file.name).toBe(await unpackedSize(file.name));
});

it("knows which package each import needs", async () => {
	const file = new URL("../../src/cli/imports.generated.ts", import.meta.url);
	const written = await readFile(file, "utf8");
	// The formatter moves a few line breaks.
	const plain = (text: string) => text.replace(/["\s]/g, "");
	expect(plain(written)).toBe(plain(await importsFile()));
});

it("sets every color, font, and radius through a property", async () => {
	const look = await readFile(
		new URL("../../src/styles/look.css", import.meta.url),
		"utf8",
	);
	const rules = look.matchAll(
		/^\t(color|background|border-radius|font-family|font-size): ([^;]+);/gm,
	);
	for (const [line, , value] of rules)
		expect(value, line).toMatch(/var\(--|^transparent$/);
});

it("lists every property and part in the theming guide", async () => {
	const read = (path: string) =>
		readFile(new URL(`../../${path}`, import.meta.url), "utf8");
	const guide = await read("docs/theming.md");
	const css = (await read("src/styles/look.css")).concat(
		await read("src/styles/layout.css"),
	);
	const properties = new Set(css.match(/--callie-[a-z-]*[a-z]/g));
	expect(properties.size).toBeGreaterThan(30);
	for (const name of properties) expect(guide).toContain(`\`${name}\``);

	const code = (await read("src/element.ts")).concat(
		await read("src/output.ts"),
	);
	const parts = [
		...code.matchAll(/part="([^"]+)"|"part", "([^"]+)"/g),
		...code.matchAll(/make\(\s*"\w+",\s*"[^"]*",\s*"([^"]+)"/g),
	].flatMap((match) => (match[1] ?? match[2] ?? "").split(" "));
	expect(parts.length).toBeGreaterThan(20);
	for (const name of parts) expect(guide).toContain(`\`${name}\``);
});
