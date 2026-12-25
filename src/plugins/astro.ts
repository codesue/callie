// An Astro integration: it adds the Markdown plugin, and loads Callie on pages
// that have a block.

import { blockAt, FenceProblem, type Node } from "./blocks.ts";
import callieRemark from "./remark.ts";

/** What Astro 6.4 and later run Markdown with. Older versions only have remark. */
interface Processor {
	name: string;
	options?: { remarkPlugins?: unknown[]; mdastPlugins?: unknown[] };
}

/** The parts of Astro's setup hook that this uses. */
interface Setup {
	config: { base: string; markdown: { processor?: unknown } };
	updateConfig(change: { markdown: { remarkPlugins: never[] } }): unknown;
	injectScript(stage: "page", code: string): void;
}

/** What Sätteri, Astro's own Markdown processor, gives a plugin. */
interface Context {
	fileURL: URL | undefined;
	parent(node: Node): Node | undefined;
	indexOf(node: Node): number | undefined;
	removeNode(node: Node): void;
	replaceNode(node: Node, by: Node): void;
}

const callieSatteri = (base: string) => ({
	name: "callie",
	code(node: Node, context: Context) {
		const nodes = context.parent(node)?.children ?? [];
		let found: ReturnType<typeof blockAt>;
		try {
			found = blockAt(nodes, context.indexOf(node) ?? -1, base);
		} catch (error) {
			if (error instanceof FenceProblem && context.fileURL)
				error.message = `${decodeURIComponent(context.fileURL.pathname)}: ${error.message}`;
			throw error;
		}
		if (!found) return;
		for (const output of found.outputs) context.removeNode(output);
		context.replaceNode(node, found.block);
	},
});

// Pages with no block get only this line. Astro's page-load event fires after
// a view transition brings in another page.
const LOAD = `
const load = () => { if (document.querySelector("callie-py")) import("@codesue/callie"); };
load();
document.addEventListener("astro:page-load", load);`;

/** Makes code blocks marked `python run` runnable, in Markdown and MDX. */
export default function callie(): {
	name: string;
	hooks: { "astro:config:setup": (setup: Setup) => void };
} {
	return {
		name: "@codesue/callie",
		hooks: {
			"astro:config:setup": ({ config, updateConfig, injectScript }) => {
				const { base } = config;
				const remark = [callieRemark, { base }];
				const processor = config.markdown.processor as Processor | undefined;
				if (processor?.options?.mdastPlugins)
					processor.options.mdastPlugins.push(callieSatteri(base));
				else if (processor?.options?.remarkPlugins)
					processor.options.remarkPlugins.push(remark);
				else updateConfig({ markdown: { remarkPlugins: [remark as never] } });
				injectScript("page", LOAD);
			},
		},
	};
}
