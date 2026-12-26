// Code blocks in Markdown that are marked to run, such as
// ```python run packages="numpy". The Markdown plugin and the callie command
// both read them here.

/** What a <callie-py> tag takes, so a typo gets noticed. */
const ATTRIBUTES = new Set(
	"packages session label figure-alt readonly hide-output rich-output theme bare runtime binder binder-url jupyter-url pyodide-src id class".split(
		" ",
	),
);

export interface Fence {
	/** The tag's attributes, in order. One without a value has "". */
	attributes: [name: string, value: string][];
	/** Names after "run" that Callie doesn't know. */
	unknown: string[];
}

/** Reads what comes after the three backticks. Undefined if it isn't marked to run. */
export function readFence(
	language: string | null | undefined,
	meta: string | null | undefined,
): Fence | undefined {
	if (!/^(python3?|py)$/i.test(language ?? "")) return undefined;
	const [, rest] = /^\s*run(?:\s+(.*))?$/s.exec(meta ?? "") ?? [undefined];
	if (rest === undefined && !/^\s*run\s*$/.test(meta ?? "")) return undefined;
	const fence: Fence = { attributes: [], unknown: [] };
	const words = /([^\s=]+)(?:=(?:"([^"]*)"|'([^']*)'|(\S+)))?/g;
	for (const [, name = "", double, single, plain] of (rest ?? "").matchAll(
		words,
	))
		if (ATTRIBUTES.has(name))
			fence.attributes.push([name, double ?? single ?? plain ?? ""]);
		else fence.unknown.push(name);
	return fence;
}

/** The parts of a node in a Markdown tree that say whether it's saved output. */
interface MarkdownNode {
	type: string;
	lang?: string | null | undefined;
	value?: string | undefined;
	attributes?: unknown;
}

/** Whether a node is saved output: an output block, or HTML with slot="output". */
function isSaved(node: MarkdownNode): boolean {
	if (node.type === "code") return node.lang === "output";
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

/** The saved outputs of a code block, which are right under it. `after` is what follows it. */
export function savedUnder<Node extends MarkdownNode>(
	after: readonly Node[],
): Node[] {
	const end = after.findIndex((node) => !isSaved(node));
	return after.slice(0, end < 0 ? undefined : end);
}
