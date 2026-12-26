// callie save: runs each block in a file, and writes what it shows into the file.

import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Browser, Page } from "@playwright/test";
import { plural } from "../text.ts";
import {
	launch,
	openPage,
	type PageBlock,
	type Run,
	runBlock,
	type Shown,
	samePicture,
	type Trouble,
} from "./browser.ts";
import { findFiles, kindOf } from "./files.ts";
import { Problem } from "./problem.ts";
import { say } from "./say.ts";
import {
	addressFrom,
	blankPage,
	decode,
	isIn,
	PUBLIC,
	type Server,
	type Site,
	serve,
	siteOf,
	topsOf,
} from "./server.ts";
import {
	blockTag,
	isMarkdown,
	type Output,
	readBlocks,
	type SourceBlock,
	writeBlocks,
} from "./source.ts";

interface SaveOptions {
	files: string[];
	check: boolean;
	page?: string | undefined;
	figures?: string | undefined;
	root?: string | undefined;
}

type Figure = Extract<Output, { kind: "figure" }>;

/** How many files to work on at once. Each one starts its own Python. */
const AT_ONCE = 3;

/** What happened to one block. */
type Result = "same" | "changed" | "skipped" | "problem";

const isAddress = (text: string) => /^https?:\/\//.test(text);

/** Checks everything that was typed before opening a browser. */
async function checkOptions({ files, page, figures, root }: SaveOptions) {
	for (const file of files) {
		const kind = await kindOf(file);
		if (!kind)
			throw new Problem(`There's no file called ${file}.`, "Check its name.");
		if (kind === "folder")
			throw new Problem(
				`${file} is a folder.`,
				`Name the files in it, such as ${path.join(file, "*.md")}.`,
			);
		if (!isMarkdown(file) && !/\.html?$/i.test(file))
			throw new Problem(
				`${file} isn't HTML or Markdown.`,
				"Name a file that ends in .html, .md, or .mdx.",
			);
	}
	if (page && !isAddress(page) && (await kindOf(page)) !== "file")
		throw new Problem(
			`There's no page at ${page}.`,
			"After --page, put a web address or an HTML file.",
		);
	if (root && (await kindOf(root)) !== "folder")
		throw new Problem(
			`There's no folder called ${root}.`,
			"Check what's after --root.",
		);
	await checkFigures(figures);
}

/** A folder for figures can be missing, because Git doesn't keep empty ones. */
export async function checkFigures(folder: string | undefined): Promise<void> {
	if (folder && (await kindOf(folder)) === "file")
		throw new Problem(
			`${folder} is a file.`,
			"After --figures, name a folder. If it isn't there, callie creates it.",
		);
}

export async function save(typed: SaveOptions): Promise<boolean> {
	const options = { ...typed, files: await findFiles(typed.files) };
	await checkOptions(options);
	const { check, page: given } = options;
	const results: Result[] = [];
	const counted = (result: Result) =>
		results.filter((each) => each === result).length;
	const texts = new Map<string, string>();
	for (const file of options.files) {
		const text = await readFile(file, "utf8");
		if (readBlocks(file, text.replaceAll("\r\n", "\n")).length > 0)
			texts.set(file, text);
	}
	if (texts.size === 0)
		throw new Problem(
			`Found no blocks in ${options.files.join(", ")}.`,
			"A block is a <callie-py> tag, or a Markdown code block that starts with ```python run.",
		);

	const browser = await launch();
	const waiting = [...texts];
	/** Takes files from the list until there are none. */
	const work = async (): Promise<void> => {
		for (let next = waiting.shift(); next; next = waiting.shift()) {
			const [file, text] = next;
			const page = given && !isAddress(given) ? given : undefined;
			const site: Site = page
				? await siteOf(page)
				: {
						root: isIn(process.cwd(), file)
							? process.cwd()
							: path.dirname(path.resolve(file)),
						base: "/",
					};
			if (options.root) site.root = path.resolve(options.root);
			site.named = path.dirname(path.resolve(page ?? file));
			const { root } = site;
			const server = await serve(site);
			try {
				const address =
					given && isAddress(given)
						? given
						: server.address(path.resolve(page ?? file));
				const run = new FileWork(file, text, root, options);
				results.push(...(await run.run(browser, server, address)));
				say(run.report.join("\n"));
			} finally {
				server.close();
			}
		}
	};
	try {
		await Promise.all(Array.from({ length: AT_ONCE }, work));
	} finally {
		await browser.close();
	}

	const [changed, same] = [counted("changed"), counted("same")];
	const [problems, skipped] = [counted("problem"), counted("skipped")];
	const parts = [
		changed > 0 && `${changed} ${check ? "out of date" : "saved"}`,
		same > 0 && `${same} up to date`,
		skipped > 0 && `${skipped} skipped`,
		problems > 0 && `${problems} with a problem`,
	].filter(Boolean);
	say(`\n${plural(results.length, "block")}: ${parts.join(", ")}.`);
	if (check && changed > 0)
		say("Run the same command without --check to update them.");
	return problems === 0 && !(check && changed > 0);
}

/** One file: its blocks, its page, and its figures. */
class FileWork {
	/** New figure files that any file has picked a name for. */
	static readonly #taken = new Set<string>();
	/** What happened to each block, to print when they're all done. */
	readonly report: string[] = [];
	readonly #file: string;
	readonly #text: string;
	/** The text with plain line endings. Windows ones go back in at the end. */
	readonly #source: string;
	readonly #root: string;
	readonly #folder: string;
	readonly #check: boolean;
	readonly #given: boolean;
	readonly #hasFolder: boolean;
	readonly #blocks: SourceBlock[];
	/** The line of the first block that failed in each session. */
	readonly #failed = new Map<string, number>();
	/** Every address of a figure that the file already uses. */
	readonly #used: Set<string>;

	constructor(file: string, text: string, root: string, options: SaveOptions) {
		this.#file = file;
		this.#text = text;
		this.#source = text.replaceAll("\r\n", "\n");
		this.#root = root;
		this.#hasFolder = options.figures !== undefined;
		this.#folder = path.resolve(options.figures ?? path.dirname(file));
		this.#check = options.check;
		this.#given = options.page !== undefined;
		this.#blocks = readBlocks(file, this.#source);
		this.#used = new Set(
			this.#blocks
				.flatMap(({ saved }) => saved)
				.flatMap((output) =>
					output.kind === "figure" ? [output.light, output.dark ?? ""] : [],
				),
		);
	}

	#say(block: SourceBlock, text: string): void {
		const name = path.relative(process.cwd(), this.#file);
		this.report.push(`${name}:${block.line}: ${text}`);
	}

	async run(
		browser: Browser,
		server: Server,
		address: string,
	): Promise<Result[]> {
		if (!this.#given && isMarkdown(this.#file))
			server.stand(
				path.resolve(this.#file),
				blankPage(this.#blocks.map(blockTag).join("\n")),
			);
		// Figures match the page, so they're drawn again for its dark theme.
		const atNight = async (blocks: SourceBlock[]) => {
			if (blocks.length === 0) return new Map<SourceBlock, Run>();
			const dark = await openPage(browser, address, "dark");
			const sessions = new Set(blocks.map(sessionOf).filter(Boolean));
			const needed = [...this.#match(dark.blocks)].filter(
				([block]) => blocks.includes(block) || sessions.has(sessionOf(block)),
			);
			const runs = await this.#runAll(dark.page, dark.blocks, new Map(needed));
			await dark.page.close();
			return runs;
		};
		// That can start right away for a block that looks like it draws something.
		const [early, light] = await Promise.all([
			atNight(
				this.#blocks.filter((block) => !block.hidden && mightDraw(block)),
			),
			openPage(browser, address, "light").then(async (opened) => {
				const places = this.#match(opened.blocks);
				const runs = await this.#runAll(opened.page, opened.blocks, places);
				return { ...opened, places, runs };
			}),
		]);
		const { places, runs } = light;
		const missed = this.#blocks.filter(
			(block) =>
				!block.hidden &&
				!early.has(block) &&
				runs.get(block)?.shown.some(({ kind }) => kind === "figure"),
		);
		const nights = new Map([...early, ...(await atNight(missed))]);

		const results: Result[] = [];
		const changes = new Map<SourceBlock, Output[]>();
		const pictures = new Map<string, Buffer>();
		for (const block of this.#blocks) {
			const host = light.blocks[places.get(block) ?? -1]?.host;
			const run = runs.get(block);
			const night = nights.get(block);
			// A block with hide-output doesn't need its figures drawn for dark pages.
			const troubles =
				[run, block.hidden ? undefined : night]
					.map((each) => each?.troubles ?? [])
					.find((each) => each.length > 0) ?? [];
			if (!places.has(block)) {
				this.#say(
					block,
					"This code isn't on the page. Build the page again, or check the address after --page.",
				);
				results.push("problem");
			} else if (block.hidden) {
				const old = block.saved.length > 0 && !block.keep;
				if (old) changes.set(block, []);
				if (troubles.length > 0) this.#remember(block);
				// Code can be wrong on purpose here, so readers can fix it.
				const fails =
					troubles.length > 0 && !troubles.some(({ kind }) => kind === "asks")
						? `. When it runs, it fails: ${messageOf(troubles)}`
						: "";
				const what = !old
					? "skipped, because it has hide-output"
					: this.#check
						? "out of date. It has hide-output, and there's an output under it"
						: "took out its output, because it has hide-output";
				this.#say(block, `${what}${fails}`);
				results.push(old ? "changed" : "skipped");
			} else if (block.keep) {
				this.#say(block, "kept as you wrote it");
				results.push("skipped");
			} else if (host) {
				this.#say(
					block,
					`skipped, because it runs on ${host}. Save its output by hand.`,
				);
				results.push("skipped");
			} else if (!run || troubles.length > 0) {
				this.#say(
					block,
					`not saved: ${messageOf(troubles)}${this.#advice(block, troubles)}`,
				);
				results.push("problem");
			} else if (block.inText && run.shown.length > 0) {
				this.#say(
					block,
					"not saved: it's in a paragraph, which can't hold its output. Put the tag on lines of its own, outside the paragraph.",
				);
				results.push("problem");
			} else {
				const { outputs, files, change } = await this.#compare(
					light.page,
					block,
					run.shown,
					night?.shown ?? [],
				);
				if (!change) this.#say(block, "up to date");
				else if (this.#check) this.#say(block, `out of date. ${change}`);
				else if (outputs.length > 0) {
					const count = (all: Output[]) => all.filter(isFigure).length;
					const gone = count(block.saved) - count(outputs);
					this.#say(
						block,
						`saved ${describe(outputs)}${gone > 0 ? `, and took out ${plural(gone, "figure")} that it doesn't show now` : ""}`,
					);
				} else
					this.#say(block, "took out its output, because it shows nothing");
				if (change) changes.set(block, outputs);
				for (const [file, png] of files) pictures.set(file, png);
				results.push(change ? "changed" : "same");
				for (const [i, figure] of outputs.filter(isFigure).entries())
					if (!figure.alt)
						this.#say(
							block,
							`figure ${i + 1} has no description. Say what it shows in its alt text.`,
						);
			}
		}
		await light.page.close();
		if (!this.#check) await this.#write(changes, pictures);
		return results;
	}

	/** Notes that a block failed. Returns the line of one in its session that failed before it. */
	#remember(block: SourceBlock): number | undefined {
		const session = sessionOf(block);
		const earlier = session ? this.#failed.get(session) : undefined;
		if (session && !earlier) this.#failed.set(session, block.line);
		return earlier;
	}

	/** What to do about a block that can't be saved, on a line of its own. */
	#advice(block: SourceBlock, troubles: Trouble[]): string {
		const earlier = this.#remember(block);
		const keep = isMarkdown(this.#file) ? "keep" : "data-keep";
		const error = troubles.find(({ kind }) => kind === "error");
		if (!error)
			return troubles.some(({ kind }) => kind === "asks" || kind === "html")
				? `\n  Write its output by hand, and add ${keep} to that.`
				: "";
		const { type, message } = error;
		let next = `To show this error on purpose, write it as the output yourself, and add ${keep} to that.`;
		if (type === "ModuleNotFoundError")
			next = "Add the package that it comes from to packages.";
		else if (type === "FileNotFoundError")
			next =
				"A browser can't see the files on your computer. Load it by its web address with open_url from pyodide.http, or put the data in the code.";
		else if (message.includes("TLS not supported"))
			next =
				"Python in a browser can't open its own connections. Load the address with open_url from pyodide.http first.";
		else if (type === "NameError" && earlier)
			next = `The block on line ${earlier} shares its variables, and it failed first. Fix that one.`;
		return `\n  ${next}`;
	}

	async #write(
		changes: Map<SourceBlock, Output[]>,
		pictures: Map<string, Buffer>,
	): Promise<void> {
		if (this.#hasFolder && pictures.size > 0)
			await mkdir(this.#folder, { recursive: true });
		for (const [file, png] of pictures) await writeFile(file, png);
		const written = writeBlocks(this.#source, changes);
		if (written === this.#source) return;
		await writeFile(
			this.#file,
			this.#text.includes("\r\n") ? written.replaceAll("\n", "\r\n") : written,
		);
	}

	/** Which block on the page is which in the file. They match by their code. */
	#match(onPage: PageBlock[]): Map<SourceBlock, number> {
		const places = new Map<SourceBlock, number>();
		const taken = new Set<number>();
		for (const block of this.#blocks) {
			const place = onPage.findIndex(
				({ code }, i) =>
					!taken.has(i) && code.trimEnd() === block.code.trimEnd(),
			);
			if (place < 0) continue;
			taken.add(place);
			places.set(block, place);
		}
		return places;
	}

	/** Runs blocks in order. One whose output stays runs only for its session. */
	async #runAll(
		page: Page,
		onPage: PageBlock[],
		places: Map<SourceBlock, number>,
	): Promise<Map<SourceBlock, Run>> {
		const runs = new Map<SourceBlock, Run>();
		for (const [block, place] of places) {
			if (onPage[place]?.host || (block.keep && !sessionOf(block))) continue;
			runs.set(block, await runBlock(page, place));
		}
		return runs;
	}

	/** Turns what a run showed into saved output, and says how that differs. */
	async #compare(
		page: Page,
		block: SourceBlock,
		shown: Shown[],
		night: Shown[],
	) {
		const outputs: Output[] = [];
		const files = new Map<string, Buffer>();
		const old = block.saved.filter(isFigure);
		const nightFigures = night.filter((item) => item.kind === "figure");
		const written = block.attributes.find(([name]) => name === "figure-alt");
		const alts = (written?.[1] ?? "").split("|").map((text) => text.trim());
		let figures = 0;
		let change = "";
		for (const item of shown) {
			if (item.kind === "text")
				outputs.push({ ...item, text: tidy(item.text) });
			else if (item.kind === "html") outputs.push(item);
			else {
				const saved = old[figures];
				const dark = nightFigures[figures]?.png;
				const pair = dark && !dark.equals(item.png) ? dark : undefined;
				const light = await this.#addressOf(saved?.light, "");
				const figure: Figure = {
					kind: "figure",
					light,
					dark: pair && (await this.#addressOf(saved?.dark, "-dark", light)),
					alt: saved?.alt || alts[figures] || "",
					width: String(item.width),
					height: String(item.height),
				};
				figures++;
				outputs.push(figure);
				for (const [address, png] of [
					[figure.light, item.png],
					[figure.dark, pair],
				] as const) {
					if (!address || !png) continue;
					const file = await this.#fileOf(address);
					const before = await readFile(file).catch(() => undefined);
					if (before && (await samePicture(page, before, png))) continue;
					change ||= before
						? `${address} looks different.`
						: `${address} is missing.`;
					files.set(file, png);
				}
			}
		}
		const merged = merge(outputs);
		return {
			outputs: merged,
			files,
			change: difference(merge(block.saved), merged) || change,
		};
	}

	/** Keeps a saved figure's address, or picks a name that isn't taken. */
	async #addressOf(
		saved: string | undefined,
		ending: string,
		light = "",
	): Promise<string> {
		if (saved && !/^(?:[a-z]+:|\/\/)/i.test(saved) && /\.png$/i.test(saved))
			return saved;
		if (light) return light.replace(/\.png$/i, `${ending}.png`);
		const stem = path.basename(this.#file, path.extname(this.#file));
		for (let i = 1; ; i++) {
			const file = path.join(this.#folder, `${stem}-figure-${i}.png`);
			const address = addressFrom(
				this.#file,
				file,
				this.#root,
				this.#given || isMarkdown(this.#file),
			);
			const exists = await kindOf(file);
			if (exists || this.#used.has(address) || FileWork.#taken.has(file))
				continue;
			this.#used.add(address);
			FileWork.#taken.add(file);
			return address;
		}
	}

	/** The file behind an address in the page. */
	async #fileOf(address: string): Promise<string> {
		const name = decode(address.replace(/[?#].*$/, ""));
		// A site can live in a folder of its host, as /NAME/ does on GitHub Pages.
		const withoutBase = name.replace(/^\/[^/]+(?=\/)/, "");
		// A figure missing from the source shouldn't hide behind a built copy.
		const [first = [], ...others] = name.startsWith("/")
			? [name, withoutBase].flatMap((name) =>
					topsOf(this.#file, this.#root).map((top) =>
						["", ...PUBLIC].map((folder) => path.join(top, folder, name)),
					),
				)
			: [[path.resolve(path.dirname(this.#file), name)]];
		if (this.#hasFolder)
			first.unshift(path.join(this.#folder, path.posix.basename(name)));
		for (const places of [first, ...others]) {
			for (const place of places)
				if (await kindOf(place)) return this.#allow(address, place);
			// A new one goes where its folder already is.
			for (const place of places)
				if (
					(await kindOf(path.dirname(place))) === "folder" ||
					(this.#hasFolder && path.dirname(place) === this.#folder)
				)
					return this.#allow(address, place);
		}
		throw new Problem(
			`${this.#file} uses ${address}, and there's no folder for it.`,
			"Create the folder, or name one with --figures.",
		);
	}

	/**
	 * Refuses a place outside the site. An address comes from the file, so one
	 * that somebody else wrote could name any PNG on this computer.
	 */
	async #allow(address: string, place: string): Promise<string> {
		const real = (file: string) => realpath(file).catch(() => file);
		const folder = await real(path.dirname(place));
		const file = await real(path.join(folder, path.basename(place)));
		const tops = [this.#root, process.cwd(), path.dirname(this.#file)];
		if (this.#hasFolder) tops.push(this.#folder);
		for (const top of tops)
			if (isIn(await real(path.resolve(top)), file)) return place;
		throw new Problem(
			`${this.#file} uses ${address}, which is outside the folder you're in.`,
			"Run callie from your site's top folder, or name that with --root.",
		);
	}
}

const messageOf = (troubles: Trouble[]) =>
	troubles
		.map(({ message }) => message)
		.join(" ")
		.trim();

const isFigure = (output: Output): output is Figure => output.kind === "figure";

const mightDraw = ({ code, saved }: SourceBlock) =>
	/matplotlib|pyplot|\bplt\b|\.plot\b/.test(code) || saved.some(isFigure);

const sessionOf = (block: SourceBlock) =>
	block.attributes.find(([name]) => name === "session")?.[1].trim();

/** Spaces at the end of a line don't show, and editors take them out. */
const tidy = (text: string) =>
	text
		.split("\n")
		.map((line) => line.trimEnd())
		.join("\n")
		.trimEnd();

/** Puts text that comes in a row in one piece. */
export function merge(outputs: Output[]): Output[] {
	const merged: Output[] = [];
	for (const output of outputs) {
		const last = merged.at(-1);
		if (output.kind === "text" && last?.kind === "text")
			merged[merged.length - 1] = {
				kind: "text",
				text: tidy(`${last.text}\n${output.text}`),
			};
		else if (output.kind !== "text") merged.push(output);
		else if (tidy(output.text))
			merged.push({ kind: "text", text: tidy(output.text) });
	}
	return merged;
}

/** The first way that saved output differs from a new run's, or nothing. */
function difference(saved: Output[], now: Output[]): string {
	if (saved.length === 0 && now.length > 0) return "It has no saved output.";
	if (now.length === 0 && saved.length > 0)
		return "It doesn't show anything now.";
	for (const [i, output] of now.entries()) {
		const before = saved[i];
		if (before?.kind !== output.kind)
			return before
				? `It showed ${describe([before])} there, and now shows ${describe([output])}.`
				: `It now shows ${describe([output])} too.`;
		if (output.kind === "text" && before.kind === "text") {
			const [was, is] = [before.text.split("\n"), output.text.split("\n")];
			const line = is.findIndex((text, at) => text !== was[at]);
			if (line >= 0 || was.length !== is.length) {
				const at = line < 0 ? is.length : line;
				return `Line ${at + 1} differs.\n  saved: ${was[at] ?? "(nothing)"}\n  now:   ${is[at] ?? "(nothing)"}`;
			}
		}
		if (output.kind === "html" && before.kind === "html") {
			const plain = (html: string) =>
				html
					.replaceAll("&#123;", "{")
					.replaceAll("&#125;", "}")
					.replace(/\s*(<[^>]*>)\s*/g, "$1")
					.replace(/\s+/g, " ")
					.trim();
			if (plain(before.html) !== plain(output.html))
				return "Its table or other HTML differs.";
		}
		if (output.kind === "figure" && before.kind === "figure") {
			if (Boolean(output.dark) !== Boolean(before.dark))
				return output.dark
					? "Its figure has no version for dark pages."
					: "Its figure is the same on light and dark pages now.";
			if (output.light !== before.light || output.dark !== before.dark)
				return `${before.light} isn't a PNG in this site.`;
			if (output.width !== before.width || output.height !== before.height)
				return `${output.light} is ${output.width} by ${output.height} now.`;
		}
	}
	return saved.length > now.length
		? `It doesn't show ${describe([saved[now.length] as Output])} at the end now.`
		: "";
}

/** "text and 2 figures" */
function describe(outputs: Output[]): string {
	const figures = outputs.filter(isFigure).length;
	return [
		outputs.some(({ kind }) => kind === "text") && "text",
		outputs.some(({ kind }) => kind === "html") && "a table",
		figures === 1 ? "a figure" : figures > 1 && `${figures} figures`,
	]
		.filter(Boolean)
		.join(" and ");
}
