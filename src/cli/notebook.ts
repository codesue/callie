// Reads a Jupyter notebook: which of its code can run in a block, what that
// code needs, and what each cell showed.

import { overwrite, writeText } from "../text.ts";
import { isCleanSvg } from "./clean.ts";
import { plainHtml } from "./html.ts";
import { PACKAGES, STANDARD } from "./imports.generated.ts";
import { Problem } from "./problem.ts";

/** Jupyter saves text whole, or as a list of lines. */
type Text = string | string[];
type Data = Record<string, Text>;

interface RawOutput {
	output_type: string;
	name?: string;
	text?: Text;
	data?: Data;
	metadata?: Record<string, { width?: number; height?: number }>;
	ename?: string;
	evalue?: string;
}

interface RawCell {
	cell_type: string;
	source: Text;
	outputs?: RawOutput[];
	attachments?: Record<string, Data>;
}

export interface Picture {
	/** What its file's name ends in. */
	type: "png" | "svg" | "jpg";
	bytes: Buffer;
	width?: number | undefined;
	height?: number | undefined;
}

export type Shown =
	| { kind: "text"; text: string }
	| { kind: "html"; html: string }
	| { kind: "figure"; picture: Picture };

export type Cell =
	| {
			kind: "words";
			markdown: string;
			pictures: Map<string, Picture>;
			notes: string[];
	  }
	/** Settings for a site builder, at the top of a notebook. */
	| { kind: "settings"; text: string }
	| {
			kind: "code";
			code: string;
			packages: string[];
			shown: Shown[];
			/** What only Jupyter can run, such as !ls. */
			only?: string | undefined;
			/** Things for the author to look at. */
			notes: string[];
	  };

/** The text, or nothing if a broken notebook has something else there. */
const join = (text: Text = "") =>
	[text]
		.flat()
		.filter((part) => typeof part === "string")
		.join("");

/** The note for a cell that ends with an error. */
export const FAILS = "ends with an error.";

const isRecord = (value: unknown) =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether everything that this file reads has the shape it should. */
const isCell = (cell: RawCell) =>
	isRecord(cell) &&
	(cell.attachments === undefined ||
		(isRecord(cell.attachments) &&
			Object.values(cell.attachments).every(isRecord))) &&
	(cell.outputs === undefined ||
		(Array.isArray(cell.outputs) &&
			cell.outputs.every(
				(output) =>
					isRecord(output) &&
					[output.data, output.metadata].every(
						(part) => part === undefined || isRecord(part),
					),
			)));

export function readNotebook(file: string, source: string): Cell[] {
	let book: {
		nbformat?: number;
		cells?: RawCell[];
		metadata?: {
			kernelspec?: { language?: string };
			language_info?: { name?: string };
		};
	};
	try {
		book = JSON.parse(source);
	} catch {
		book = {};
	}
	const { cells, metadata } = book ?? {};
	if (!Array.isArray(cells) || !cells.every(isCell) || (book.nbformat ?? 0) < 4)
		throw new Problem(
			`${file} isn't a notebook that callie can read.`,
			"Open it in Jupyter, save it, and try again.",
		);
	const language = String(
		metadata?.language_info?.name ?? metadata?.kernelspec?.language ?? "python",
	);
	if (!/^i?python/i.test(language))
		throw new Problem(
			`${file} is written in ${language}, and Callie runs Python.`,
			"Pick a Python notebook.",
		);

	const read: Cell[] = [];
	// A cell that only installs something hands that to the next one.
	let packages: string[] = [];
	const named = new Set(
		cells.flatMap(({ source }) => [...installs(join(source))]),
	);
	for (const [i, cell] of cells.entries()) {
		const text = join(cell.source).replace(/\r\n/g, "\n");
		if (!text.trim() && !cell.outputs?.length) continue;
		if (cell.cell_type === "markdown") {
			const pictures = new Map<string, Picture>();
			const notes: string[] = [];
			for (const [name, data] of Object.entries(cell.attachments ?? {})) {
				const picture = pictureIn(data);
				if (picture === "unsafe") notes.push(UNSAFE_SVG);
				else if (picture) pictures.set(name, picture);
			}
			read.push({ kind: "words", markdown: text.trim(), pictures, notes });
		} else if (cell.cell_type === "code") {
			const code = readCode(text, named);
			packages.push(...code.packages);
			// What pip printed isn't worth keeping either.
			if (!code.code && (!cell.outputs?.length || code.installs)) continue;
			const { shown, notes } = readOutputs(cell.outputs ?? [], code.installs);
			read.push({
				...code,
				packages: [...new Set(packages)],
				shown,
				notes: [...code.notes, ...notes],
			});
			packages = [];
		} else if (i === 0 && SETTINGS.test(text.trim()))
			read.push({ kind: "settings", text: text.trim() });
	}
	return read;
}

/** A page's settings. Sites end them at the first line that starts with either mark. */
const SETTINGS = /^---\n(?:(?!---|\+\+\+).*\n)*---$/;

// ---------- Code ----------

/** Lines that set Jupyter up, and do nothing in a block. */
const SETUP =
	/^\s*%(?:matplotlib|config|load_ext|reload_ext|autoreload)\b.*$|^%%(?:time|timeit|capture)\b.*$/;

const INSTALL = /^\s*[%!]\s*(?:python3? -m )?(?:uv )?pip3? install (.*)$/;

/** What only Jupyter runs: %magic, !command, help?, and its own functions. */
const ONLY = [
	/^\s*(%%?[a-z]\w*)/i,
	/^\s*(![^=].*)$/,
	/^\s*[\w, ]+=\s*([%!]\w.*)$/,
	/^\s*(\?{1,2}[\w.]+|[\w.]+\?{1,2})\s*$/,
	/\b(get_ipython\(\))/,
];

/** The packages in each pip install line of a cell. */
function* installs(text: string): Generator<string> {
	for (const line of text.split("\n")) {
		const [, names] = INSTALL.exec(line) ?? [];
		for (const word of names?.split(/\s+/) ?? []) {
			const name = word.replace(/["']/g, "");
			if (
				/^[a-z][\w.\-[\]]*(?:[<>=!~][\w.,<>=!~*+-]*)?$/i.test(name) &&
				!/\.txt$/.test(name)
			)
				yield name;
		}
	}
}

const plainName = (name: string) =>
	(/^[\w.-]+/.exec(name)?.[0] ?? "").toLowerCase().replace(/[-_.]+/g, "-");

const IN_PYODIDE = new Set(Object.values(PACKAGES).map(plainName));

/** The modules that some code imports. */
function* imports(code: string): Generator<string> {
	// Another statement can come before it on its line, as in "import os; import numpy".
	for (const line of code.split(/[\n;]|:\s/)) {
		const [, from] = /^\s*from\s+([\w.]+)\s+import\b/.exec(line) ?? [];
		if (from) yield from;
		const [, list] = /^\s*import\s+([\w., ]+)/.exec(line) ?? [];
		for (const item of list?.split(",") ?? []) {
			const [name] = item.trim().split(/\s/);
			if (name) yield name;
		}
	}
}

/** `named` has the packages that the notebook installs anywhere. */
function readCode(text: string, named: Set<string>) {
	const packages: string[] = [];
	const notes: string[] = [];
	// Pyodide has one version of each of its packages, so a pinned one can't install.
	for (const name of installs(text))
		packages.push(IN_PYODIDE.has(plainName(name)) ? plainName(name) : name);
	const code = text
		.split("\n")
		.filter((line) => !INSTALL.test(line) && !SETUP.test(line))
		.map((line) =>
			line
				.replace(/^(\s*)%time(?:it)?\s+(?!-)/, "$1")
				// Callie has a display() of its own.
				.replace(
					/^(\s*from IPython\.display import )(.*)$/,
					(_, from, names) => {
						const others = names
							.split(",")
							.filter((name: string) => name.trim() !== "display")
							.join(",")
							.trim();
						return others && from + others;
					},
				),
		)
		.join("\n")
		.replace(/^(?:[ \t]*\n)+|\s+$/g, "");
	let only: string | undefined;
	for (const line of code.split("\n"))
		for (const pattern of ONLY) only ??= pattern.exec(line)?.[1]?.trim();

	const installed = new Set([...named].map(plainName));
	for (const module of only ? [] : imports(code)) {
		const [top = ""] = module.split(".");
		if (!top || STANDARD.has(top)) continue;
		const found = Object.hasOwn(PACKAGES, top) ? PACKAGES[top] : undefined;
		if (found) packages.push(found);
		else if (!installed.has(plainName(top)))
			notes.push(
				`imports ${top}, which doesn't come with Pyodide. If it's on PyPI, add its name to packages.`,
			);
	}
	return {
		kind: "code" as const,
		code,
		packages: [...new Set(packages)],
		only,
		notes: [...new Set(notes)],
		installs: text.split("\n").some((line) => INSTALL.test(line)),
	};
}

// ---------- Outputs ----------

/** What %time adds to the output. A block has no %time. */
const TIMES = /^(?:CPU times: .*|Wall time: .*)\n?/gm;

/** What pip says while it installs. */
const PIP =
	/^(?:(?:Defaulting to user installation|Requirement already satisfied|Collecting|Installing collected packages|Successfully installed|Attempting uninstall|Note: you may need to restart the kernel|WARNING: |\[notice\]).*|\s+(?:Downloading|Using cached|Preparing metadata|Installing build|Getting requirements|Found existing|Uninstalling|Successfully uninstalled|━).*|(?:Downloading|Using cached) \S+\.(?:whl|tar\.gz).*)\n?/gm;

const UNSAFE_SVG =
	"has an SVG that can do more than draw, such as run a script, so it's left out. Save it as a PNG in the notebook, and import that again.";

/** What Matplotlib's functions return says nothing next to the figure itself. */
const HANDLE =
	/<matplotlib\.|<BarContainer |<Figure size |^<Axes|^Text\(|^\[?<mpl_toolkits/;

function readOutputs(outputs: RawOutput[], installs: boolean) {
	const shown: Shown[] = [];
	const notes: string[] = [];
	const print = (text: string) => {
		const { finished, line } = writeText(
			"",
			text.replace(TIMES, "").replace(installs ? PIP : /$^/, ""),
		);
		const plain = finished + overwrite(line);
		if (plain.trim()) shown.push({ kind: "text", text: plain });
	};
	const drew = outputs.some(({ data }) => data && pictureIn(data));
	// Jupyter splits what a loop prints into pieces.
	let printed = "";
	for (const output of outputs) {
		if (output.output_type === "stream") {
			printed += join(output.text);
			continue;
		}
		print(printed);
		printed = "";
		if (output.output_type === "error") {
			print(`${output.ename}: ${output.evalue}`);
			notes.push(FAILS);
			continue;
		}
		const { data = {}, metadata } = output;
		const picture = pictureIn(data, metadata);
		if (picture === "unsafe") {
			notes.push(UNSAFE_SVG);
			continue;
		}
		if (picture) {
			shown.push({ kind: "figure", picture });
			continue;
		}
		const text = join(data["text/plain"]);
		const { html, others } = plainHtml(join(data["text/html"]));
		if (others.length === 0 && html.includes("<table"))
			shown.push({ kind: "html", html });
		else if (drew && HANDLE.test(text)) continue;
		else if (text && !/^<IPython\./.test(text)) print(text);
		else if (others.length === 0 && html) shown.push({ kind: "html", html });
		else notes.push("showed something that only Jupyter can. It's left out.");
	}
	print(printed);
	return { shown, notes };
}

function pictureIn(
	data: Data,
	metadata: RawOutput["metadata"] = {},
): Picture | "unsafe" | undefined {
	const png = Buffer.from(join(data["image/png"]), "base64");
	if (png.length > 24 && png.toString("latin1", 1, 4) === "PNG") {
		const { width, height } = metadata["image/png"] ?? {};
		// Without a size in the notebook, a PNG starts with its own.
		const sized = isSize(width) && isSize(height);
		return {
			type: "png",
			bytes: png,
			width: sized ? width : png.readUInt32BE(16),
			height: sized ? height : png.readUInt32BE(20),
		};
	}
	const jpeg = Buffer.from(join(data["image/jpeg"]), "base64");
	if (jpeg.length > 2 && jpeg.readUInt16BE(0) === 0xffd8)
		return { type: "jpg", bytes: jpeg };
	const svg = join(data["image/svg+xml"]);
	if (!svg) return undefined;
	return isCleanSvg(svg) ? { type: "svg", bytes: Buffer.from(svg) } : "unsafe";
}

/** A notebook can hold anything, and this goes in the page. */
const isSize = (size: unknown) =>
	typeof size === "number" && Number.isFinite(size) && size > 0;
