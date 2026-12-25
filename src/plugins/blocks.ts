// Turns a Markdown code block marked "python run", and any saved output under
// it, into a <callie-py>. Every plugin uses this on the same kind of tree.

import { isOutput, readFence } from "../fence.ts";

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

/** Whether a node is saved output: an output block, or HTML with slot="output". */
function isSaved(node: Node): boolean {
	if (node.type === "code") return isOutput(node.lang);
	if (node.type === "html")
		return /^<[^>]*\sslot=["']?output\b/.test(node.value ?? "");
	// In MDX, HTML is JSX.
	return (
		node.type === "mdxJsxFlowElement" &&
		Array.isArray(node.attributes) &&
		node.attributes.some(
			({ name, value }) => name === "slot" && value === "output",
		)
	);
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

function savedOutput(node: Node): Node {
	if (node.type !== "code") return node;
	const value = node.value ?? "";
	// Callie drops the first line break, so text that starts with one gets two.
	const text = value.startsWith("\n") ? `\n${value}` : value;
	const samp = {
		type: "element",
		tagName: "samp",
		properties: {},
		children: [{ type: "text", value: text }],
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
 * that go in it. Undefined if there's no block here.
 */
export function blockAt(
	nodes: readonly Node[],
	index: number,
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
	const outputs: Node[] = [];
	for (const next of nodes.slice(index + 1)) {
		if (!isSaved(next)) break;
		outputs.push(next);
	}
	const properties = Object.fromEntries(
		fence.attributes.map(([name, value]) => [
			name === "class" ? "className" : name,
			value || true,
		]),
	);
	const code: Node = { type: "code", lang: "python", value: node.value ?? "" };
	const block = element("callie-py", properties, {
		children: [code, ...outputs.map(savedOutput)],
	});
	return { block, outputs };
}
