// Keeps the plain parts of HTML that Python made, such as a pandas table.

import {
	type DefaultTreeAdapterTypes,
	defaultTreeAdapter,
	parseFragment,
} from "parse5";
import { escapeText, quote } from "./source.ts";

const TAGS = new Set(
	"a b br caption code col colgroup dd div dl dt em h1 h2 h3 h4 h5 h6 hr i li ol p pre s small span strong sub sup table tbody td tfoot th thead tr u ul".split(
		" ",
	),
);
const EMPTY = new Set(["br", "col", "hr"]);

/** Leaves out styles, scripts, and most attributes, and lists tags that it can't keep. */
export function plainHtml(source: string): { html: string; others: string[] } {
	const others = new Set<string>();
	const write = (nodes: DefaultTreeAdapterTypes.ChildNode[]): string =>
		nodes
			.map((node) => {
				if (defaultTreeAdapter.isTextNode(node)) {
					const { value } = node;
					if (!value.trim() && value.includes("\n")) return "\n";
					return escapeText(value).replaceAll("\u00a0", "&nbsp;");
				}
				if (!defaultTreeAdapter.isElementNode(node)) return "";
				const { tagName, attrs, childNodes } = node;
				if (tagName === "style" || tagName === "script") return "";
				if (!TAGS.has(tagName)) {
					others.add(tagName);
					return "";
				}
				const kept = attrs
					.filter(
						({ name, value }) =>
							/^(colspan|rowspan|scope)$/.test(name) ||
							(name === "href" && /^https?:/.test(value)),
					)
					.map(({ name, value }) => ` ${name}="${quote(value)}"`);
				const start = `<${tagName}${kept.join("")}>`;
				return EMPTY.has(tagName)
					? start
					: `${start}${write(childNodes)}</${tagName}>`;
			})
			.join("");
	let nodes = parseFragment(source).childNodes;
	// pandas puts a <div> around its tables, and saved output gets its own.
	const shown = nodes.filter(
		(node) =>
			!defaultTreeAdapter.isTextNode(node) || node.value.trim().length > 0,
	);
	const [only] = shown;
	if (shown.length === 1 && only?.nodeName === "div" && "childNodes" in only)
		nodes = only.childNodes;
	return {
		// Markdown ends HTML at a blank line.
		html: write(nodes).replace(/\n\s*/g, "\n").trim(),
		others: [...others],
	};
}
