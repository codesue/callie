// Takes what could run a script out of a notebook's Markdown and pictures, so an
// author can publish one that somebody else wrote.

import type { Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmAutolinkLiteral } from "micromark-extension-gfm-autolink-literal";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { gfmTable } from "micromark-extension-gfm-table";
import { math } from "micromark-extension-math";
import { type DefaultTreeAdapterTypes, parse, Tokenizer } from "parse5";
import { readFence } from "../fence.ts";
import { codeBlock } from "./source.ts";

/** Tags that run code, load a page, restyle this one, or change how the rest is read. */
const UNSAFE = new Set(
	"applet base body button callie-py embed form frame frameset head html iframe input link math meta noembed noframes noscript object option plaintext portal script select style svg template textarea title xmp".split(
		" ",
	),
);

/** Of those, the ones whose text isn't for readers. */
const HIDDEN = new Set(["script", "style", "title"]);

const ADDRESSES = new Set(["href", "src", "poster"]);
const SAFE = new Set(
	"align alt border cellpadding cellspacing cite class color colspan controls dir height href hspace id lang loop muted open poster rel reversed rowspan scope size span src start style target title valign value vspace width".split(
		" ",
	),
);

/** Whether an address leads to a page or a picture, and doesn't hold code. */
export function isSafeAddress(address: string): boolean {
	// Browsers skip spaces and line breaks in the word before the colon.
	// biome-ignore lint/suspicious/noControlCharactersInRegex: browsers skip these too
	const plain = address.replace(/[\u0000-\u0020]/g, "");
	const [, scheme] = /^([^/?#:]*):/.exec(plain) ?? [];
	return (
		scheme === undefined ||
		/^(?:https?|mailto|tel|attachment)$/i.test(scheme) ||
		/^data:image\/(?:png|jpeg|gif|webp)[;,]/i.test(plain)
	);
}

const isSafe = ({ name, value }: { name: string; value: string }) => {
	if (/^(?:data|aria)-[\w-]+$/.test(name)) return true;
	if (!SAFE.has(name)) return false;
	if (name === "style") return !/position|url|expression|[\\@]/i.test(value);
	return !ADDRESSES.has(name) || isSafeAddress(value);
};

const quoted = (text: string) =>
	text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

type Change = [from: number, to: number, by: string];

/** What to change in one piece of HTML, which can be a tag on its own. */
function* changesIn(html: string, removed: Set<string>): Generator<Change> {
	const changes: Change[] = [];
	/** Where the last whole piece ended. A tag that's cut off comes after it. */
	let read = 0;
	const at = (token: { location: unknown }) => {
		const { startOffset, endOffset } = token.location as {
			startOffset: number;
			endOffset: number;
		};
		read = Math.max(read, endOffset);
		return [startOffset, endOffset] as const;
	};
	let inside: string | undefined;
	const text = (token: { location: unknown }) => {
		const [from, to] = at(token);
		if (inside) changes.push([from, to, ""]);
	};
	const skip = () => {};
	const tokenizer = new Tokenizer(
		{ sourceCodeLocationInfo: true },
		{
			onStartTag(token) {
				const [from, to] = at(token);
				const { tagName, attrs } = token;
				if (inside || UNSAFE.has(tagName)) {
					if (!inside) removed.add(`<${tagName}>`);
					changes.push([from, to, ""]);
					if (HIDDEN.has(tagName) && html.includes("</", to))
						inside ??= tagName;
					return;
				}
				const kept = attrs.filter(isSafe);
				if (kept.length === attrs.length) return;
				for (const attr of attrs)
					if (!kept.includes(attr)) removed.add(attr.name);
				const written = kept.map(
					({ name, value }) => ` ${name}="${quoted(value)}"`,
				);
				changes.push([from, to, `<${tagName}${written.join("")}>`]);
			},
			onEndTag(token) {
				const [from, to] = at(token);
				if (inside || UNSAFE.has(token.tagName)) changes.push([from, to, ""]);
				if (inside === token.tagName) inside = undefined;
			},
			onComment(token) {
				const [from, to] = at(token);
				// One that isn't closed would hide the page below it.
				const whole = /^<!--(?!-?>)(?:(?!--!?>)[\s\S])*-->$/;
				if (whole.test(html.slice(from, to))) return;
				removed.add("a comment that doesn't end");
				changes.push([from, to, ""]);
			},
			onDoctype: (token) => changes.push([...at(token), ""]),
			onCharacter: text,
			onWhitespaceCharacter: text,
			onNullCharacter: text,
			onEof: skip,
			onParseError: skip,
		},
	);
	tokenizer.write(html, true);
	yield* changes;
	if (read < html.length)
		yield [read, html.length, html.slice(read).replaceAll("<", "&lt;")];
}

function* nodesIn(node: Nodes): Generator<Nodes> {
	yield node;
	if ("children" in node)
		for (const child of node.children) yield* nodesIn(child);
}

const spanOf = ({ position }: Nodes) =>
	[position?.start.offset ?? 0, position?.end.offset ?? 0] as const;

/** What sites add to Markdown, and what has to be there for it to matter. */
const ADDED: [extension: ReturnType<typeof math>, needs: RegExp][] = [
	[gfmTable(), /\|/],
	[gfmFootnote(), /\[\^/],
	[gfmAutolinkLiteral(), /www\.|https?:|@/i],
	[math(), /\$/],
];

/**
 * Every combination of those. What's code to one site can be HTML to another,
 * such as `a | <b>` in a table.
 */
function dialects(markdown: string): ReturnType<typeof math>[][] {
	const all: ReturnType<typeof math>[][] = [[]];
	for (const [extension, needs] of ADDED)
		if (needs.test(markdown))
			all.push(...all.map((some) => [...some, extension]));
	return all;
}

/** Settings at the top of a file, which end at the first line that starts with either mark. */
const SETTINGS = /^\s*(?:---|\+\+\+)[^\n]*\n(?:[\s\S]*?\n)??(?:---|\+\+\+)/;

/** Each way that a site could read some Markdown, and where that starts. */
function* readings(markdown: string): Generator<[root: Root, start: number]> {
	const starts = [0];
	const settings = SETTINGS.exec(markdown)?.[0];
	if (settings) starts.push(settings.length);
	for (const start of starts)
		for (const extensions of dialects(markdown))
			yield [fromMarkdown(markdown.slice(start), { extensions }), start];
}

/** Takes what's unsafe out of one reading of some Markdown. */
function cleanReading(
	markdown: string,
	root: Root,
	removed: Set<string>,
): string {
	const changes: Change[] = [];
	for (const node of nodesIn(root)) {
		const [from, to] = spanOf(node);
		if (node.type === "html")
			for (const [start, end, by] of changesIn(
				markdown.slice(from, to),
				removed,
			))
				changes.push([from + start, from + end, by]);
		else if (node.type === "code" && readFence(node.lang, node.meta)) {
			// Its words could name a server for readers to send code to.
			const [info = ""] = markdown.slice(from, to).split("\n", 1);
			const [mark = ""] = /^[`~]+/.exec(info) ?? [];
			removed.add("python run");
			changes.push([from, from + info.length, `${mark}python`]);
		} else if (
			(node.type === "link" ||
				node.type === "image" ||
				node.type === "definition") &&
			!isSafeAddress(node.url)
		) {
			removed.add(`${/^[^:]*/.exec(node.url.trim())?.[0]}: links`);
			const inside = "children" in node ? node.children : [];
			const [first, last] = [inside[0], inside.at(-1)];
			const words =
				first && last
					? markdown.slice(spanOf(first)[0], spanOf(last)[1])
					: "alt" in node
						? (node.alt ?? "")
						: "";
			changes.push([from, to, words]);
		}
	}
	let cleaned = markdown;
	let least = markdown.length;
	for (const [from, to, by] of changes.sort((a, b) => b[0] - a[0])) {
		// A link in another link's words waits for the next round.
		if (to > least) continue;
		cleaned = cleaned.slice(0, from) + by + cleaned.slice(to);
		least = from;
	}
	return cleaned;
}

/**
 * What closes the code, formula, or <pre> that some Markdown leaves open. An
 * open one would take in the next cell, and let out what's in that one's code.
 */
function closing(markdown: string, extensions: ReturnType<typeof math>[]) {
	const next = `${markdown}\n\n# Next`;
	const { children } = fromMarkdown(next, { extensions });
	const start = markdown.length + 2;
	if (children.some((node) => spanOf(node)[0] === start)) return undefined;
	const last = children.at(-1);
	const open = last ? next.slice(spanOf(last)[0]) : "";
	const [, mark] = /^(`{3,}|~{3,})/.exec(open) ?? [];
	if (mark) return `\n${mark}`;
	if (last?.type === "html") return "\n</pre>";
	// Formulas aren't in the tree.
	const [dollars] = [...markdown.matchAll(/^ {0,3}(\${2,})[^$\n]*$/gm)].slice(
		-1,
	);
	return dollars ? `\n${dollars[1]}` : "\n```";
}

/** One round of cleaning. It's done when a round changes nothing. */
function cleanOnce(markdown: string, removed: Set<string>): string {
	for (const [root, start] of readings(markdown)) {
		const read = markdown.slice(start);
		const cleaned = cleanReading(read, root, removed);
		// The other readings are of the Markdown as it was.
		if (cleaned !== read) return markdown.slice(0, start) + cleaned;
	}
	for (const extensions of dialects(markdown)) {
		const close = closing(markdown, extensions);
		if (close) return markdown + close;
	}
	return markdown;
}

/** Markdown that can't run a script, and the names of what it lost. */
export function cleanMarkdown(markdown: string): {
	markdown: string;
	removed: string[];
} {
	const removed = new Set<string>();
	let cleaned = markdown;
	// Taking a piece out can join the two around it into something new.
	for (let round = 0; round < 50; round++) {
		const next = cleanOnce(cleaned, removed);
		if (next === cleaned) return { markdown: cleaned, removed: [...removed] };
		cleaned = next;
	}
	// As code, nothing in it can run, whoever reads it.
	return { markdown: codeBlock("", markdown), removed: ["its formatting"] };
}

/** Whether a browser would find nothing unsafe in some HTML. KaTeX's MathML is fine. */
export function isCleanHtml(html: string): boolean {
	const check = (node: DefaultTreeAdapterTypes.Node): boolean => {
		if ("tagName" in node) {
			const { tagName, attrs, namespaceURI } = node;
			const math = namespaceURI.endsWith("MathML");
			if (tagName === "math" ? !math : !math && UNSAFE.has(tagName))
				return /^(?:html|head|body)$/.test(tagName) && attrs.length === 0
					? node.childNodes.every(check)
					: false;
			if (math && attrs.some(({ name }) => /^on|href/i.test(name)))
				return false;
			if (!math && !attrs.every(isSafe)) return false;
		}
		return !("childNodes" in node) || node.childNodes.every(check);
	};
	return check(parse(html));
}

/** The parts of a drawing, and of the facts that programs save with one. */
const DRAWN = new Set(
	"svg g defs symbol use path rect circle ellipse line polyline polygon text tspan textPath image a switch title desc style clipPath mask pattern marker linearGradient radialGradient stop filter feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence metadata RDF Work type date format creator Agent language rights publisher source description namedview grid page".split(
		" ",
	),
);

/** One piece of an SVG: a declaration, a comment, a tag, some CDATA, or text. */
const PIECE =
	/<\?xml(?<xml>\s[^<>?]*)\?>|<!DOCTYPE[^<>[\]]*>|<!--(?:(?!--)[\s\S])*-->|<!\[CDATA\[(?:(?!\]\]>)[\s\S])*\]\]>|<\/[\w:.-]+\s*>|<(?:[\w.-]+:)?(?<tag>[\w.-]+)(?<attributes>(?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*\/?>|[^<]+/gy;

/**
 * Whether an SVG has nothing but a drawing in it. A script in one doesn't run
 * in an <img>, but it does for a reader who opens the picture's own address.
 */
export function isCleanSvg(svg: string): boolean {
	let read = 0;
	for (const match of svg.matchAll(PIECE)) {
		read = match.index + match[0].length;
		const { xml, tag, attributes } = match.groups ?? {};
		if (/encoding\s*=\s*["'](?!(?:utf-8|us-ascii|ascii)["'])/i.test(xml ?? ""))
			return false;
		if (!tag) continue;
		if (!DRAWN.has(tag)) return false;
		for (const [, name = "", double, single] of (attributes ?? "").matchAll(
			/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
		)) {
			const plain = name.replace(/^.*:/, "").toLowerCase();
			if (plain.startsWith("on") || plain === "base") return false;
			if (plain !== "href" && plain !== "src") continue;
			const address = unescapeXml(double ?? single ?? "");
			if (address === undefined || !isSafeAddress(address)) return false;
			// Only a link can lead out of the file.
			if (tag !== "a" && !/^\s*(?:#|data:)/i.test(address)) return false;
		}
	}
	// Whatever comes after the last piece isn't anything that a drawing needs.
	return read === svg.length;
}

/** An attribute as a browser reads it. Undefined if it has a name nobody defined. */
function unescapeXml(text: string): string | undefined {
	const names: Record<string, string> = {
		amp: "&",
		apos: "'",
		gt: ">",
		lt: "<",
		quot: '"',
	};
	let known = true;
	const plain = text.replace(
		/&(?:#x([\da-f]+)|#(\d+)|(\w+));?/gi,
		(_, hex, decimal, name) => {
			if (name) known &&= name in names;
			if (name) return names[name] ?? "";
			const code = Number.parseInt(hex ?? decimal, hex ? 16 : 10);
			return code <= 0x10ffff ? String.fromCodePoint(code) : "";
		},
	);
	return known ? plain : undefined;
}
