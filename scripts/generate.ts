// Writes the files that copy facts out of installed packages: Bartleby's design
// values and Pyodide's version and file sizes. Run it after updating either one.
// test/unit/generated.test.ts fails when they drift apart.

import { execFileSync } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadPyodide } from "pyodide";

const at = (path: string) => new URL(path, import.meta.url);
const note =
	"// Written by scripts/generate.ts. Run npm run generate to update it.\n";

// ---------- Bartleby ----------

/** The Bartleby custom properties Callie builds in. */
const TOKENS = [
	"surface",
	"rule",
	"ink",
	"ink-muted",
	"teal-soft",
	"teal",
	"coral",
	"font-body",
	"font-mono",
	"text-code",
	"text-small",
	"leading-code",
	"leading-small",
	"space-4",
	"radius-sm",
	"radius-md",
	"control-size",
] as const;

/** Reads the values Callie uses from the installed bartleby.css. */
export async function bartlebyTokens(): Promise<Record<string, string>> {
	const file = fileURLToPath(
		import.meta.resolve("@codesue/bartleby/bartleby.css"),
	);
	const css = await readFile(file, "utf8");
	// The first :root rule holds the tokens. The values never contain braces.
	const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1];
	if (!root) throw new Error("bartleby.css has no :root rule.");
	const values: Record<string, string> = {};
	for (const name of TOKENS) {
		const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(root)?.[1];
		if (!value) throw new Error(`bartleby.css has no --${name}.`);
		values[name] = value.replace(/\s+/g, " ").trim();
	}
	return values;
}

export async function tokensFile(): Promise<string> {
	const values = JSON.stringify(await bartlebyTokens(), null, "\t");
	return `${note}\n/** Design values from the installed bartleby.css. */\nexport const BARTLEBY: Record<string, string> = ${values};\n`;
}

// ---------- Pyodide ----------

const PYODIDE_NAMES = [
	"pyodide.mjs",
	"pyodide.asm.mjs",
	"pyodide.asm.wasm",
	"python_stdlib.zip",
	"pyodide-lock.json",
];

export interface PyodideFile {
	name: string;
	/** Bytes once unpacked. */
	size: number;
	/** Bytes downloaded from jsDelivr, compressed. */
	download: number;
}

export async function pyodideVersion(): Promise<string> {
	const file = fileURLToPath(import.meta.resolve("pyodide/package.json"));
	return JSON.parse(await readFile(file, "utf8")).version;
}

/** Unpacked sizes come from the installed package, so they need no network. */
export async function unpackedSize(name: string): Promise<number> {
	const folder = import.meta.resolve("pyodide/package.json");
	return (await stat(new URL(name, folder))).size;
}

/**
 * How many bytes a browser downloads for a file. curl asks because it speaks
 * HTTP/2, as browsers do. Over HTTP/1.1, jsDelivr doesn't compress these.
 */
function downloadSize(address: string): number {
	const options = ["--silent", "--fail", "--output", "/dev/null"];
	const size = execFileSync("curl", [
		...options,
		"--header",
		"accept-encoding: br",
		"--write-out",
		"%{size_download}",
		address,
	]);
	return Number(size);
}

async function pyodideFile(): Promise<string> {
	const version = await pyodideVersion();
	const base = `https://cdn.jsdelivr.net/pyodide/v${version}/full/`;
	const files: PyodideFile[] = [];
	for (const name of PYODIDE_NAMES)
		files.push({
			name,
			size: await unpackedSize(name),
			download: downloadSize(base + name),
		});
	const list = JSON.stringify(files, null, "\t");
	return `${note}\n/** The Pyodide release Callie was built and tested with. */\nexport const PYODIDE_VERSION = "${version}";\n\nexport const PYODIDE_URL = "${base}";\n\n/** What the first Run downloads: bytes once unpacked, and bytes from jsDelivr. */\nexport const PYODIDE_FILES: { name: string; size: number; download: number }[] = ${list};\n`;
}

/** What each import needs, for callie import. */
export async function importsFile(): Promise<string> {
	const lock = import.meta.resolve("pyodide/pyodide-lock.json");
	const { packages } = JSON.parse(await readFile(fileURLToPath(lock), "utf8"));
	const names: Record<string, string> = {};
	for (const [name, { imports }] of Object.entries<{ imports: string[] }>(
		packages,
	))
		for (const item of imports) if (!item.startsWith("_")) names[item] = name;
	// Many packages share this one, and most of them aren't in Pyodide.
	delete names.google;
	const python = await loadPyodide();
	const standard: string = python.runPython(
		"import sys; ' '.join(sorted(n for n in sys.stdlib_module_names if n[0] != '_'))",
	);
	const list = JSON.stringify(names, Object.keys(names).sort(), "\t");
	return `${note}\n/** The Pyodide package that has each module. */\nexport const PACKAGES: Record<string, string> = ${list};\n\n/** The modules in Python's standard library. */\nexport const STANDARD = new Set(\n\t"${standard}".split(" "),\n);\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	await writeFile(
		at("../src/styles/bartleby.generated.ts"),
		await tokensFile(),
	);
	await writeFile(at("../src/pyodide.generated.ts"), await pyodideFile());
	await writeFile(at("../src/cli/imports.generated.ts"), await importsFile());
	console.log(
		"Wrote src/styles/bartleby.generated.ts, src/pyodide.generated.ts, and src/cli/imports.generated.ts",
	);
}
