// A remark plugin: ```python run becomes a <callie-py>.

import { blockAt, FenceProblem, type Node } from "./blocks.ts";

/** The file a tree came from, which can point to a place in it. */
interface File {
	fail(message: string, place?: unknown): never;
}

export interface Options {
	/** The folder of its host that your site is in, such as /blog/. The default is /. */
	base?: string | undefined;
}

function rewrite(parent: Node, base: string | undefined): void {
	const nodes = parent.children;
	if (!nodes) return;
	for (let i = 0; i < nodes.length; i++) {
		const found = blockAt(nodes, i, base);
		if (found) nodes.splice(i, 1 + found.outputs.length, found.block);
		else rewrite(nodes[i] as Node, base);
	}
}

/** Turns code blocks marked `python run` into runnable blocks. */
export default function callieRemark({
	base,
}: Options = {}): (tree: Node, file: File) => void {
	return (tree, file) => {
		try {
			rewrite(tree, base);
		} catch (error) {
			if (error instanceof FenceProblem) file.fail(error.message, error.node);
			throw error;
		}
	};
}
