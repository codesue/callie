// What's in a <callie-py> tag: its code, and the output an author saved. The
// block reads it from the page, and the command reads it from a file. They look
// at different kinds of node, so each one says how to look.

export interface View<Node> {
	/** The nodes in this one, without comments. */
	children(node: Node): Node[];
	/** A tag's name in small letters, or "" for text. */
	tag(node: Node): string;
	slot(node: Node): string;
	text(node: Node): string;
}

/** Tags whose saved output is text. Any other tag is shown as it is. */
export const isText = (tag: string) => /^(pre|samp|code)$/.test(tag);

/** The outputs that an author saved in a block, in order. */
export const savedIn = <Node>(block: Node, { children, slot }: View<Node>) =>
	children(block).filter((node) => slot(node) === "output");

/**
 * The code in a block, before dedent(). It's what's in the first <pre> or
 * <code>, or without one, all of the text that isn't saved output.
 */
export function codeIn<Node>(block: Node, view: View<Node>): string {
	const { children, tag, slot, text } = view;
	const first = (nodes: Node[]): Node | undefined => {
		for (const node of nodes) {
			const found = /^(pre|code)$/.test(tag(node))
				? node
				: first(children(node));
			if (found) return found;
		}
		return undefined;
	};
	const nodes = children(block).filter((node) => slot(node) !== "output");
	const own = first(nodes);
	return own ? text(own) : nodes.map(text).join("");
}

/** What shows of saved text. A line break after the tag is only for the source. */
export const savedText = (text: string) => text.replace(/^\n|\s+$/g, "");

/** Text to save, so that savedText() gives it back. */
export const textToSave = (text: string) =>
	text.startsWith("\n") ? `\n${text}` : text;

/** The theme that a <source> in a saved <picture> is for, from its media attribute. */
export const themeOf = (media: string) =>
	/prefers-color-scheme:\s*(\w+)/.exec(media)?.[1];
