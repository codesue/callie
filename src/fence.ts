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

/** Whether a code block is the saved output of the one before it. */
export const isOutput = (language: string | null | undefined) =>
	language === "output";
