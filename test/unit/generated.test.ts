// These fail when Bartleby or Pyodide has been updated and the values Callie
// copied from them haven't. Run npm run generate to bring them in line.

import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import {
	bartlebyTokens,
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
