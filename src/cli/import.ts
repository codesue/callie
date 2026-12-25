// callie import: turns a notebook into Markdown or a page, with its code in
// blocks and its outputs saved.

import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { micromark } from "micromark";
import { gfmTable, gfmTableHtml } from "micromark-extension-gfm-table";
import { math, mathHtml } from "micromark-extension-math";
import pack from "../../package.json" with { type: "json" };
import { dedent, plural } from "../text.ts";
import { cleanMarkdown, isCleanHtml } from "./clean.ts";
import { kindOf } from "./files.ts";
import {
	type Cell,
	FAILS,
	type Picture,
	readNotebook,
	type Shown,
} from "./notebook.ts";
import { Problem } from "./problem.ts";
import { checkFigures, merge } from "./save.ts";
import { say } from "./say.ts";
import { addressFrom } from "./server.ts";
import {
	codeBlock,
	escapeText,
	html,
	markdown,
	type Output,
	startTag,
} from "./source.ts";

export interface ImportOptions {
	notebook: string;
	/** The file to write. Its ending says whether it's Markdown or HTML. */
	to?: string | undefined;
	/** Write <callie-py> tags in Markdown, for sites without the plugin. */
	tags: boolean;
	figures?: string | undefined;
}

type Code = Extract<Cell, { kind: "code" }>;

const isPage = (file: string) => /\.html?$/i.test(file);

/** A release loads Callie from a CDN, and until then the page needs a copy. */
const RELEASED = !pack.version.includes("-");
export const SCRIPT = RELEASED
	? `https://cdn.jsdelivr.net/npm/${pack.name}@${pack.version}/dist/callie.js`
	: "callie/callie.js";

export async function importNotebook(options: ImportOptions): Promise<true> {
	const { notebook } = options;
	if ((await kindOf(notebook)) !== "file")
		throw new Problem(`There's no file called ${notebook}.`, "Check its name.");
	if (!/\.ipynb$/i.test(notebook))
		throw new Problem(
			`${notebook} isn't a notebook.`,
			"Name a file that ends in .ipynb.",
		);
	const stem = path.basename(notebook, path.extname(notebook));
	const to = options.to ?? path.join(path.dirname(notebook), `${stem}.md`);
	if (!isPage(to) && !/\.(md|markdown)$/i.test(to))
		throw new Problem(
			`callie can't write ${path.basename(to)}.`,
			"Name a file that ends in .md or .html.",
		);
	await checkFigures(options.figures);

	const cells = readNotebook(notebook, await readFile(notebook, "utf8"));
	const name =
		stem
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, "-")
			.replace(/^-|-$/g, "") || "notebook";
	const folder =
		options.figures ?? path.join(path.dirname(to), `${name}-figures`);
	const pictures = new Map<string, Picture>();
	/** Names a picture's file. Returns its address in the page. */
	const add = (picture: Picture): string => {
		const file = path.join(
			folder,
			`${name}-figure-${pictures.size + 1}.${picture.type}`,
		);
		pictures.set(file, picture);
		return addressFrom(to, path.resolve(file), process.cwd(), !isPage(to));
	};
	const writer = new Writer(isPage(to), options.tags, name, add);
	const text = writer.write(cells);

	for (const file of [to, ...pictures.keys()]) {
		const old = await readFile(file).catch(() => undefined);
		// The same notebook can become both Markdown and a page.
		const same = old && pictures.get(file)?.bytes.equals(old);
		// A link that leads nowhere is still in the way.
		if (!same && (await lstat(file).catch(() => undefined)))
			throw new Problem(
				`${file} is already there, and callie import doesn't replace files.`,
				file === to
					? "Move it, or name another file after the notebook."
					: "Move it, or name another folder with --figures.",
			);
	}
	if (pictures.size > 0) await mkdir(folder, { recursive: true });
	for (const [file, { bytes }] of pictures) await writeFile(file, bytes);
	await writeFile(to, text);

	const shown = path.relative(process.cwd(), path.resolve(to)) || to;
	for (const [line, note] of writer.notes) say(`${shown}:${line}: ${note}`);
	const bare = text
		.split("\n")
		.flatMap((line, i) => (/<img .*alt="">/.test(line) ? [i + 1] : []));
	if (bare.length > 0)
		say(
			`${shown}:${bare[0]}: ${bare.length === 1 ? "this figure has" : `${bare.length} figures have`} no description. Say what ${bare.length === 1 ? "it" : "each one"} shows in its alt text${bare.length === 1 ? "" : `, on lines ${bare.join(", ")}`}.`,
		);
	const count = [
		writer.blocks > 0 ? plural(writer.blocks, "block") : "no code to run",
		pictures.size > 0 && plural(pictures.size, "picture"),
	].filter(Boolean);
	const gap = writer.notes.length + bare.length > 0 ? "\n" : "";
	say(`${gap}Wrote ${shown}, with ${count.join(" and ")}.`);
	if (isPage(to) && !RELEASED)
		say(
			"It loads Callie from callie/callie.js, so put a copy of Callie's dist folder next to it, named callie.",
		);
	if (writer.blocks > 0)
		say(
			`To check that each block runs in a browser, and draw its figures in your page's colors:\n  npx ${pack.name} save ${/\s/.test(shown) ? `"${shown}"` : shown}`,
		);
	return true;
}

/** A formula on lines of its own, which Markdown wants the $$ on lines of their own for. */
const FORMULA = /^\$\$[ \t]*(\S(?:(?!\$\$|\n\n)[\s\S])*?)[ \t]*\$\$[ \t]*$/gm;

function pageHtml(markdown: string): string {
	const write = (allowDangerousHtml: boolean) =>
		micromark(markdown.replace(FORMULA, "$$$$\n$1\n$$$$"), {
			allowDangerousHtml,
			extensions: [gfmTable(), math()],
			// Browsers show MathML without a library or a style sheet.
			htmlExtensions: [
				gfmTableHtml(),
				mathHtml({ output: "mathml", strict: false, throwOnError: false }),
			],
		});
	// Looked at again as a browser reads it, in case the Markdown fooled the cleaner.
	const html = write(true);
	return isCleanHtml(html) ? html : write(false);
}

/** Writes a notebook's cells in order, and keeps track of the line it's on. */
class Writer {
	readonly notes: [line: number, note: string][] = [];
	blocks = 0;
	readonly #page: boolean;
	readonly #tags: boolean;
	readonly #session: string;
	readonly #add: (picture: Picture) => string;
	#text = "";

	constructor(
		page: boolean,
		tags: boolean,
		session: string,
		add: (picture: Picture) => string,
	) {
		this.#page = page;
		this.#tags = tags;
		this.#session = session;
		this.#add = add;
	}

	write(cells: Cell[]): string {
		const runs = (cell: Cell): cell is Code =>
			cell.kind === "code" && !cell.only && cell.code !== "";
		const shared = cells.filter(runs).length > 1;
		if (this.#page) this.#text = top(titleOf(cells) ?? this.#session);
		for (const cell of cells) {
			if (cell.kind === "settings") {
				if (!this.#page) this.#put(cell.text);
			} else if (cell.kind === "words") this.#words(cell);
			else if (runs(cell)) this.#block(cell, shared);
			else this.#plainCode(cell);
		}
		return this.#page ? `${this.#text}\n</main>\n</html>\n` : this.#text;
	}

	#put(text: string): void {
		if (this.#text) this.#text += "\n";
		this.#text += `${text}\n`;
	}

	/** Leaves a note about whatever comes next. */
	#note(note: string): void {
		const line = this.#text.split("\n").length + (this.#text ? 1 : 0);
		const keep = this.#page || this.#tags ? "data-keep" : "keep";
		const advice = ` To keep that when you save, add ${keep} to its output.`;
		this.notes.push([line, note === FAILS ? note + advice : note]);
	}

	#words({
		markdown: words,
		pictures,
		notes,
	}: Extract<Cell, { kind: "words" }>): void {
		let text = words;
		for (const [name, picture] of pictures) {
			const address = this.#add(picture);
			for (const written of [name, encodeURI(name)])
				for (const start of ["(", '"', "'"])
					text = text.replaceAll(
						`${start}attachment:${written}`,
						`${start}${address}`,
					);
		}
		const { markdown, removed } = cleanMarkdown(text);
		text = this.#page ? pageHtml(markdown) : markdown;
		// Some sites run settings that start with ---js, so those stay words.
		if (!this.#text) text = text.replace(/^(?=---[ \t]*[a-z])/i, "\\");
		for (const note of new Set(notes)) this.#note(note);
		if (removed.length > 0)
			this.#note(
				`left out ${removed.join(", ")}, which can run code or change the rest of the page. If you trust the notebook, add it back by hand.`,
			);
		this.#put(text);
	}

	#block(cell: Code, shared: boolean): void {
		this.blocks++;
		const { code, packages, notes } = cell;
		for (const note of notes) this.#note(note);
		const outputs = this.#outputs(cell.shown);
		const attributes: [string, string][] = [];
		if (shared) attributes.push(["session", this.#session]);
		if (packages.length > 0) attributes.push(["packages", packages.join(" ")]);
		if (outputs.some(({ kind }) => kind === "html"))
			attributes.push(["rich-output", ""]);
		const tag = startTag(attributes);
		const saved = outputs.map((output) => html(output));
		if (this.#page) {
			// Without JavaScript, a line break here would show as a blank line.
			const gap = dedent(code) === code ? "" : "\n";
			const inside = `${tag}<pre><code>${gap}${escapeText(code)}</code></pre>`;
			this.#put([inside, ...saved, "</callie-py>"].join("\n"));
			return;
		}
		if (this.#tags) {
			// Blank lines let the code block work inside the tag.
			const parts = [tag, codeBlock("python", code), ...saved, "</callie-py>"];
			this.#put(parts.join("\n\n"));
			return;
		}
		const words = attributes.map(([name, value]) => {
			if (!value) return ` ${name}`;
			return /\s/.test(value) ? ` ${name}="${value}"` : ` ${name}=${value}`;
		});
		this.#put(
			[
				codeBlock(`python run${words.join("")}`, code),
				...outputs.map((output) => markdown(output)),
			].join("\n\n"),
		);
	}

	/** Code that only Jupyter can run, as an ordinary code block. */
	#plainCode({ code, shown, only, notes }: Code): void {
		if (only)
			this.#note(
				`${only} only works in Jupyter, so this is an ordinary code block.`,
			);
		for (const note of notes) this.#note(note);
		const outputs = this.#outputs(shown).map((output) =>
			output.kind === "text" && !this.#page
				? codeBlock("text", output.text)
				: html(output).replace(' slot="output"', ""),
		);
		const parts = this.#page
			? [`<pre><code>${escapeText(code)}</code></pre>`, ...outputs]
			: [codeBlock("python", code), ...outputs];
		this.#put((code ? parts : outputs).join("\n\n"));
	}

	#outputs(shown: Shown[]): Output[] {
		return merge(
			shown.map((item): Output => {
				if (item.kind !== "figure") return item;
				const { width, height } = item.picture;
				return {
					kind: "figure",
					light: this.#add(item.picture),
					alt: "",
					width: width?.toString(),
					height: height?.toString(),
				};
			}),
		);
	}
}

/** The first heading, without its Markdown. */
function titleOf(cells: Cell[]): string | undefined {
	for (const cell of cells) {
		const [, title] =
			(cell.kind === "words" && /^#\s+(.+)$/m.exec(cell.markdown)) || [];
		if (title) return title.replace(/[*_`]|\]\([^)]*\)|\[/g, "").trim();
	}
	return undefined;
}

const top = (title: string) => `<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${escapeText(title)}</title>
<script type="module" src="${SCRIPT}"></script>
<style>
  :root { color-scheme: light dark; background: Canvas; }
  body { max-width: 44rem; margin: 0 auto; padding: 1rem; font: 1.0625rem/1.6 system-ui, sans-serif; }
  callie-py { margin-block: 1.5rem; }
  img { max-width: 100%; height: auto; }
  pre, .math-display { overflow-x: auto; }
  th, td { padding: 0.25rem 1rem 0.25rem 0; text-align: start; }
</style>

<main>
`;
