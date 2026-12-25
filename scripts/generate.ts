// Writes the files that copy facts out of installed packages: Bartleby's design
// values and Pyodide's version and file sizes. Run it after updating either one.
// test/unit/generated.test.ts fails when they drift apart.

import { execFileSync } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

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
	// The height comes from a rule, not a token.
	const height = /button,\s*\.button\s*\{[^}]*min-block-size:\s*([^;]+);/.exec(
		css,
	)?.[1];
	if (!height) throw new Error("bartleby.css sets no button height.");
	values["control-size"] = height;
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	await writeFile(
		at("../src/styles/bartleby.generated.ts"),
		await tokensFile(),
	);
	await writeFile(at("../src/pyodide.generated.ts"), await pyodideFile());
	console.log(
		"Wrote src/styles/bartleby.generated.ts and src/pyodide.generated.ts",
	);
}
