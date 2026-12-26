// Turns a Markdown code block marked "python run", and any saved output under
// it, into a <callie-py>. Every plugin uses this on the same kind of tree.

import { readFence, savedUnder } from "../fence.ts";
import { textToSave } from "../format.ts";

/** The parts of a Markdown syntax tree (mdast) that matter here. */
export interface Node {
	type: string;
	lang?: string | null;
	meta?: string | null;
	value?: string;
	children?: Node[];
	attributes?: unknown;
	data?: object;
	position?: unknown;
}

/** An author's mistake, with the node that has it. */
export class FenceProblem extends Error {
	readonly node: Node;

	constructor(message: string, node: Node) {
		super(message);
		this.node = node;
	}
}

/** An element that a Markdown processor writes out as HTML. */
const element = (
	name: string,
	properties: Record<string, unknown>,
	content: Partial<Node> & { data?: object },
): Node => ({
	...content,
	type: "callie",
	data: { hName: name, hProperties: properties, ...content.data },
});

/** Puts a site's base in front of an address that starts at the top, unless it's there. */
const withBase = (address: string, base: string) =>
	/^\/(?!\/)/.test(address) && !`${address}/`.startsWith(`${base}/`)
		? base + address
		: address;

/**
 * A saved figure whose addresses have the site's base. A site can live in a
 * folder of its host, and callie save doesn't know its name.
 */
function moveFigure(node: Node, base: string): Node {
	const moved = { ...node };
	if (node.type === "html")
		moved.value = (node.value ?? "").replace(
			/(\s(?:src|srcset)=)(["']?)(\/[^"'\s>]*)/g,
			(_, name, quote, address) => name + quote + withBase(address, base),
		);
	if (Array.isArray(node.attributes))
		moved.attributes = node.attributes.map((attribute) =>
			/^src(?:[sS]et)?$/.test(attribute.name) &&
			typeof attribute.value === "string"
				? { ...attribute, value: withBase(attribute.value, base) }
				: attribute,
		);
	if (node.children)
		moved.children = node.children.map((child) => moveFigure(child, base));
	return moved;
}

function savedOutput(node: Node, base: string): Node {
	if (node.type !== "code") return base ? moveFigure(node, base) : node;
	const samp = {
		type: "element",
		tagName: "samp",
		properties: {},
		children: [{ type: "text", value: textToSave(node.value ?? "") }],
	};
	return element(
		"pre",
		{ slot: "output" },
		// Not a child, so plugins that change quotes and dashes in text skip it.
		{ children: [], data: { hChildren: [samp] } },
	);
}

/**
 * The block that starts at this place among some nodes, and the saved outputs
 * that go in it. Undefined if there's no block here. `base` is the folder of
 * its host that the site is in, such as /blog/.
 */
export function blockAt(
	nodes: readonly Node[],
	index: number,
	base = "/",
): { block: Node; outputs: Node[] } | undefined {
	const node = nodes[index];
	if (node?.type !== "code") return undefined;
	const fence = readFence(node.lang, node.meta);
	if (!fence) return undefined;
	if (fence.unknown.length > 0)
		throw new FenceProblem(
			`This code block has ${fence.unknown[0]}, which isn't an attribute of Callie's.`,
			node,
		);
	const outputs = savedUnder(nodes.slice(index + 1));
	const properties = Object.fromEntries(
		fence.attributes.map(([name, value]) => [
			name === "class" ? "className" : name,
			value || true,
		]),
	);
	const code: Node = { type: "code", lang: "python", value: node.value ?? "" };
	const block = element("callie-py", properties, {
		children: [
			code,
			...outputs.map((node) => savedOutput(node, base.replace(/\/$/, ""))),
		],
	});
	return { block, outputs };
}
