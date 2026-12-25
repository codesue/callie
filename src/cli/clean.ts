// Takes what could run a script out of a notebook's Markdown and pictures, so an
// author can publish one that somebody else wrote.

import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { type DefaultTreeAdapterTypes, parse, Tokenizer } from "parse5";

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

function cleanOnce(markdown: string, removed: Set<string>): string {
	const changes: Change[] = [];
	for (const node of nodesIn(fromMarkdown(markdown))) {
		const [from, to] = spanOf(node);
		if (node.type === "html")
			for (const [start, end, by] of changesIn(
				markdown.slice(from, to),
				removed,
			))
				changes.push([from + start, from + end, by]);
		else if (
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

/** Markdown that can't run a script, and the names of what it lost. */
export function cleanMarkdown(markdown: string): {
	markdown: string;
	removed: string[];
} {
	const removed = new Set<string>();
	let cleaned = markdown;
	// Taking a piece out can join the two around it into something new.
	for (let round = 0; round < 20; round++) {
		const next = cleanOnce(cleaned, removed);
		if (next === cleaned) return { markdown: cleaned, removed: [...removed] };
		cleaned = next;
	}
	return {
		markdown: markdown.replaceAll("<", "&lt;"),
		removed: ["all of its HTML"],
	};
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

/**
 * Whether an SVG has nothing but a drawing in it. A script in one doesn't run
 * in an <img>, but it does for a reader who opens the picture's own address.
 */
export function isCleanSvg(svg: string): boolean {
	const plain = svg
		.replace(/&#x([\da-f]+);/gi, (_, code) => letter(Number.parseInt(code, 16)))
		.replace(/&#(\d+);/g, (_, code) => letter(Number(code)));
	return !/<(?:[\w.-]+:)?(?:script|foreignObject|iframe|embed|object|handler|listener|set|animate\w*)\b|[\s"'/]on\w+\s*=|(?:java|vb)script\s*:|<!ENTITY|<!\[CDATA\[[^\]]*<\/|<\?xml-stylesheet|encoding\s*=\s*["'](?!utf-8["']|ascii["']|us-ascii["'])/i.test(
		plain,
	);
}

const letter = (code: number) =>
	code <= 0x10ffff ? String.fromCodePoint(code) : "";
