// Finds the blocks in an HTML or Markdown file, and writes their saved output
// without touching anything around it.

import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import {
	type DefaultTreeAdapterTypes,
	defaultTreeAdapter,
	parse,
	parseFragment,
} from "parse5";
import { isOutput, readFence } from "../fence.ts";
import { dedent } from "../text.ts";
import { Problem } from "./problem.ts";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

export type Output =
	| { kind: "text"; text: string }
	| {
			kind: "figure";
			/** The addresses in the page. Only a clear figure has one for dark pages. */
			light: string;
			dark?: string | undefined;
			alt: string;
			width?: string | undefined;
			height?: string | undefined;
	  }
	| { kind: "html"; html: string };

export interface SourceBlock {
	line: number;
	code: string;
	attributes: [name: string, value: string][];
	saved: Output[];
	/** The author marked the saved output to stay as it is. */
	keep: boolean;
	/** The block starts without output, so there's none to save. */
	hidden: boolean;
	/** It's in a paragraph, which ends where a <pre> starts, so output can't go in it. */
	inText: boolean;
	/** Where each saved output is now, or the one place where they'd go. */
	places: [from: number, to: number][];
	/** Turns outputs into text for the first place. */
	write(outputs: Output[]): string;
}

export const isMarkdown = (name: string) =>
	/\.(md|mdx|markdown|mdown)$/i.test(name);

export const escapeText = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const quote = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** Words and numbers, which mean the same in Markdown as in HTML. */
const PLAIN = /^[\p{L}\p{N}]+(?:[ .,][\p{L}\p{N}]+)*$/u;

/**
 * Text for MDX, which reads what's between tags as Markdown. Anything more
 * than words goes in a string, in braces, where only JavaScript reads it.
 */
const mdxText = (text: string) =>
	PLAIN.test(text)
		? text
		: `{${JSON.stringify(text).replace(
				/[<>&`]/g,
				(mark) => `\\u00${mark.charCodeAt(0).toString(16)}`,
			)}}`;

/** HTML for MDX, which also wants every tag closed. */
const mdxHtml = (html: string) =>
	html.replace(
		/<(br|col|hr)\b([^<>]*)>|(<[^<>"]*(?:"[^"]*"[^<>"]*)*>)|([^<]+)/g,
		(all, empty, rest, _, text) => {
			if (empty) return `<${empty}${rest} />`;
			return text?.trim() ? mdxText(textOf(parseFragment(text))) : all;
		},
	);

/** Undoes mdxText. An author's own braces can hold something else, which stays. */
const unquote = (mdx: string, change = (text: string) => text) =>
	mdx.replace(/\{("(?:[^"\\]|\\.)*")\}/g, (all, text) => {
		try {
			return change(JSON.parse(text));
		} catch {
			return all;
		}
	});

/** Undoes mdxHtml. */
const plainAgain = (mdx: string) =>
	unquote(mdx, (text) =>
		escapeText(text).replaceAll("\u00a0", "&nbsp;"),
	).replace(/<(br|col|hr)\b([^<>]*?) ?\/>/g, "<$1$2>");

/** The HTML for one saved output. */
export function html(output: Output, mdx = false): string {
	const end = mdx ? " />" : ">";
	if (output.kind === "text") {
		// Callie drops the first line break, so text that starts with one gets two.
		const first = output.text.startsWith("\n") ? "\n" : "";
		const text = first + output.text;
		return `<pre slot="output"><samp>${mdx ? mdxText(text) : escapeText(text)}</samp></pre>`;
	}
	if (output.kind === "html")
		return `<div slot="output">\n${mdx ? mdxHtml(output.html) : output.html}\n</div>`;
	const { light, dark, alt, width, height } = output;
	const size =
		width && height ? ` width="${quote(width)}" height="${quote(height)}"` : "";
	const image = (slot: string) =>
		`<img${slot} src="${quote(light)}"${size} alt="${quote(alt)}"${end}`;
	return dark
		? `<picture slot="output">\n<source srcset="${quote(dark)}" media="(prefers-color-scheme: dark)"${end}\n${image("")}\n</picture>`
		: image(' slot="output"');
}

/** The Markdown for one saved output, for under a code block. */
export function markdown(output: Output, mdx = false): string {
	return output.kind === "text"
		? codeBlock("output", output.text)
		: html(output, mdx);
}

/** A Markdown code block, with more backticks than any run of them in its text. */
export function codeBlock(info: string, text: string): string {
	const runs = [...text.matchAll(/`+/g)].map(([run]) => run.length);
	const fence = "`".repeat(Math.max(2, ...runs) + 1);
	return `${fence}${info}\n${text}\n${fence}`;
}

// ---------- HTML ----------

const isElement = (node: Node): node is Element => "tagName" in node;

const attribute = (element: Element, name: string) =>
	element.attrs.find((attr) => attr.name === name)?.value;

function childrenOf(node: Node): Node[] {
	const inside = "content" in node ? [node.content] : [];
	return [...inside, ...("childNodes" in node ? node.childNodes : [])];
}

function* elements(node: Node): Generator<Element> {
	for (const child of childrenOf(node)) {
		if (isElement(child)) yield child;
		yield* elements(child);
	}
}

const textOf = (node: Node): string =>
	defaultTreeAdapter.isTextNode(node)
		? node.value
		: childrenOf(node).map(textOf).join("");

const find = (root: Element, name: string) =>
	root.tagName === name
		? root
		: [...elements(root)].find((element) => element.tagName === name);

/** Reads saved outputs the way a block does. */
function readSaved(element: Element, source: string, mdx: boolean): Output {
	const { tagName } = element;
	if (/^(pre|samp|code)$/.test(tagName)) {
		const written = textOf(element);
		const text = mdx ? unquote(written) : written;
		return { kind: "text", text: text.replace(/^\n|\s+$/g, "") };
	}
	const image = /^(img|picture)$/.test(tagName) && find(element, "img");
	if (image) {
		const dark = [...elements(element)].find(
			(child) =>
				child.tagName === "source" &&
				/prefers-color-scheme:\s*dark/.test(attribute(child, "media") ?? ""),
		);
		return {
			kind: "figure",
			light: attribute(image, "src") ?? "",
			dark: dark && attribute(dark, "srcset"),
			alt: attribute(image, "alt") ?? "",
			width: attribute(image, "width"),
			height: attribute(image, "height"),
		};
	}
	const { startTag, endTag } = element.sourceCodeLocation ?? {};
	const inside = source.slice(startTag?.endOffset, endTag?.startOffset).trim();
	return { kind: "html", html: mdx ? plainAgain(inside) : inside };
}

const inParagraph = (node: Node | null): boolean =>
	node !== null &&
	((isElement(node) && node.tagName === "p") ||
		("parentNode" in node && inParagraph(node.parentNode)));

/** The code inside a tag, as the block itself reads it. */
function readCode(block: Element, outputs: Element[]): string {
	const others = block.childNodes.filter(
		(child) => !outputs.includes(child as Element),
	);
	for (const child of others.filter(isElement)) {
		const own = find(child, "pre") ?? find(child, "code");
		if (own) return textOf(own);
	}
	return others.map(textOf).join("");
}

/** What the spaces before this place on its line are, or undefined after other text. */
function indentAt(source: string, offset: number): string | undefined {
	const before = source.slice(source.lastIndexOf("\n", offset - 1) + 1, offset);
	return /^[ \t]*$/.test(before) ? before : undefined;
}

interface Code {
	from: number;
	to: number;
	code: string;
	/** It's the code of the <callie-py> around it. */
	inTag?: boolean;
}

/**
 * The <callie-py> tags in some HTML. In Markdown, `codes` holds its code blocks,
 * and blank lines go around each output so the Markdown around it still works.
 */
function readTags(
	source: string,
	hidden: string,
	codes?: Code[],
	mdx = false,
	paragraphs: [from: number, to: number][] = [],
): SourceBlock[] {
	const tags = [
		...elements(parse(hidden, { sourceCodeLocationInfo: true })),
	].filter((element) => element.tagName === "callie-py");
	return tags.map((tag) => {
		const at = tag.sourceCodeLocation;
		if (!at) throw new Error("A <callie-py> has no place in its file.");
		const end = at.endTag?.startOffset;
		const inText =
			inParagraph(tag) ||
			paragraphs.some(
				([from, to]) => from <= at.startOffset && at.startOffset < to,
			);
		const closed = source.includes("</callie-py>", at.startOffset);
		if (end === undefined && inText && closed)
			throw new Problem(
				`The <callie-py> on line ${at.startLine} is in a paragraph, which can't hold its saved output.`,
				"Put the tag on lines of its own, outside the paragraph.",
			);
		if (end === undefined)
			throw new Problem(
				`The <callie-py> on line ${at.startLine} has no closing tag.`,
				"Add </callie-py> after its code.",
			);
		const outputs = tag.childNodes
			.filter(isElement)
			.filter((child) => attribute(child, "slot") === "output");
		const fence = codes?.find(
			(code) => code.from > at.startOffset && code.to < end,
		);
		if (fence) fence.inTag = true;
		const places = outputs.map((output): [number, number] => [
			output.sourceCodeLocation?.startOffset ?? end,
			output.sourceCodeLocation?.endOffset ?? end,
		]);
		const existing = places.length > 0;
		const closing = indentAt(source, end);
		if (!existing) places.push([end - (closing?.length ?? 0), end]);
		const first = /\n([ \t]*)\S/.exec(
			source.slice(at.startTag?.endOffset, end),
		)?.[1];
		return {
			line: at.startLine,
			code: dedent(fence?.code ?? readCode(tag, outputs)),
			attributes: tag.attrs.map(({ name, value }) => [name, value]),
			saved: outputs.map((output) => readSaved(output, source, mdx)),
			inText,
			keep: outputs.some(
				(output) => attribute(output, "data-keep") !== undefined,
			),
			hidden: attribute(tag, "hide-output") !== undefined,
			places,
			write(all) {
				// Markdown ends HTML at a blank line, and reads deep indents as code.
				const outside = indentAt(source, at.startOffset) ?? "";
				const indent = codes ? "" : (first ?? `${outside}  `);
				const text = all
					.map((output) => {
						const text = html(output, mdx);
						// A <pre> keeps its spaces, so only the others can line up.
						return indent && output.kind !== "text"
							? text
									.replace(/\n(?=<(?!\/(?:picture|div)>))/g, `\n  ${indent}`)
									.replace(/\n(?=<)/g, `\n${indent}`)
							: text;
					})
					.join(codes ? "\n\n" : `\n${indent}`);
				if (existing || !text) return text;
				if (closing === undefined)
					return codes ? `\n\n${text}\n\n` : `\n${indent}${text}\n${outside}`;
				const gap = codes && !/\n[ \t]*\n[ \t]*$/.test(source.slice(0, end));
				return `${gap ? "\n" : ""}${indent}${text}\n${codes ? "\n" : ""}${closing}`;
			},
		};
	});
}

// ---------- Markdown ----------

function* nodes(node: Nodes): Generator<{ node: Nodes; after: Nodes[] }> {
	if (!("children" in node)) return;
	for (const [i, child] of node.children.entries()) {
		yield { node: child, after: node.children.slice(i + 1) };
		yield* nodes(child);
	}
}

const span = ({ position }: Nodes): [number, number] => [
	position?.start.offset ?? 0,
	position?.end.offset ?? 0,
];

/** Covers a stretch of text, so nothing in it looks like HTML. */
const cover = (text: string, [from, to]: [number, number]) =>
	text.slice(0, from) +
	text.slice(from, to).replace(/[^\n]/g, "x") +
	text.slice(to);

function readMarkdown(source: string, mdx: boolean): SourceBlock[] {
	// Settings at the top of a post aren't Markdown.
	const front = /^---\n[\s\S]*?\n---(?:\n|$)/.exec(source)?.[0].length ?? 0;
	const text = cover(source, [0, front]);
	let hidden = text;
	const codes: Code[] = [];
	const fences: [Code, SourceBlock][] = [];
	const paragraphs: [number, number][] = [];
	for (const { node, after } of nodes(fromMarkdown(text))) {
		if (node.type === "paragraph") paragraphs.push(span(node));
		if (node.type !== "code" && node.type !== "inlineCode") continue;
		const [from, to] = span(node);
		hidden = cover(hidden, [from, to]);
		if (node.type === "inlineCode") continue;
		const code: Code = { from, to, code: node.value };
		codes.push(code);
		const fence = readFence(node.lang, node.meta);
		if (!fence) continue;
		const line = node.position?.start.line ?? 0;
		if (fence.unknown.length > 0)
			throw new Problem(
				`The code block on line ${line} has ${fence.unknown[0]}, which isn't an attribute of Callie's.`,
				"Check its spelling. The README lists them all.",
			);
		const outputs: Nodes[] = [];
		for (const next of after) {
			const saved =
				(next.type === "code" && isOutput(next.lang)) ||
				(next.type === "html" &&
					/^<[^>]*\sslot=["']?output\b/.test(next.value));
			if (!saved) break;
			outputs.push(next);
		}
		// In a list or a quote, each line starts the way the code block's own does.
		const lead = source
			.slice(source.lastIndexOf("\n", from - 1) + 1, from)
			.replace(/[^>\s]/g, " ");
		const block: SourceBlock = {
			line,
			code: dedent(node.value),
			attributes: fence.attributes,
			saved: outputs.map((output) => {
				if (output.type === "code") return { kind: "text", text: output.value };
				const inside = "value" in output ? output.value : "";
				const [element] = [
					...elements(parse(inside, { sourceCodeLocationInfo: true })),
				].filter((child) => attribute(child, "slot") === "output");
				return element
					? readSaved(element, inside, mdx)
					: { kind: "html", html: inside };
			}),
			keep: outputs.some(
				(output) =>
					(output.type === "code" && /\bkeep\b/.test(output.meta ?? "")) ||
					(output.type === "html" && /^<[^>]*\sdata-keep\b/.test(output.value)),
			),
			hidden: fence.attributes.some(([name]) => name === "hide-output"),
			inText: false,
			places: outputs.length > 0 ? outputs.map(span) : [[to, to]],
			write(all) {
				const text = all
					.map((output) => markdown(output, mdx))
					.join("\n\n")
					.replace(/\n(.*)/g, (_, line) =>
						line ? `\n${lead}${line}` : `\n${lead.trimEnd()}`,
					);
				if (outputs.length > 0 || !text) return text;
				return `\n${lead.trimEnd()}\n${lead}${text}`;
			},
		};
		fences.push([code, block]);
	}
	const tags = readTags(source, hidden, codes, mdx, paragraphs);
	const alone = fences.filter(([code]) => !code.inTag);
	return [...tags, ...alone.map(([, block]) => block)].sort(
		(a, b) => a.line - b.line,
	);
}

/** Finds the blocks in a file. Its lines have to end with \n alone. */
export function readBlocks(name: string, source: string): SourceBlock[] {
	return isMarkdown(name)
		? readMarkdown(source, name.endsWith(".mdx"))
		: readTags(source, source);
}

export function startTag(attributes: SourceBlock["attributes"]): string {
	const written = attributes.map(([name, value]) =>
		value ? ` ${name}="${quote(value)}"` : ` ${name}`,
	);
	return `<callie-py${written.join("")}>`;
}

/** A block as HTML, for a page of its own. */
export const blockTag = ({ attributes, code }: SourceBlock) =>
	`${startTag(attributes)}<pre><code>\n${escapeText(code)}</code></pre></callie-py>`;

/** The file's text with new outputs in some of its blocks. */
export function writeBlocks(
	source: string,
	changes: Map<SourceBlock, Output[]>,
): string {
	const edits = [...changes].flatMap(([block, outputs]) =>
		block.places.map(([from, to], i) => ({
			// Without its output, a block doesn't keep the blank lines before it.
			from:
				i === 0 && outputs.length > 0
					? from
					: from - (/\s*$/.exec(source.slice(0, from))?.[0].length ?? 0),
			to,
			text: i === 0 ? block.write(outputs) : "",
			old: source.slice(from, to),
		})),
	);
	let text = source;
	// There's nothing to take out where there was no output.
	for (const { from, to, text: written, old } of edits.sort(
		(a, b) => b.from - a.from,
	))
		if (written || old.trim())
			text = text.slice(0, from) + written + text.slice(to);
	return text;
}
