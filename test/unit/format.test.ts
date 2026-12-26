import { fromMarkdown } from "mdast-util-from-markdown";
import { describe, expect, it } from "vitest";
import { type Output, readBlocks, writeBlocks } from "../../src/cli/source.ts";
import type { Node } from "../../src/plugins/blocks.ts";
import callieRemark from "../../src/plugins/remark.ts";
import { type Example, HTML, MARKDOWN, render } from "../format.ts";

/** What the command reads. Saved output with nothing in it shows nothing. */
function read(name: string, source: string): Omit<Example, "source"> {
	const blocks = readBlocks(name, source);
	expect(blocks).toHaveLength(1);
	const { code = "", saved = [] } = blocks[0] ?? {};
	return {
		code,
		saved: saved.filter((output) => output.kind !== "text" || output.text),
	};
}

describe("the command reads", () => {
	it.each(Object.entries(HTML))("%s", (_, { source, code, saved = [] }) => {
		expect(read("a.html", source)).toEqual({ code, saved });
	});
	it.each(Object.entries(MARKDOWN))("%s", (_, { source, code, saved = [] }) => {
		expect(read("a.md", source)).toEqual({ code, saved });
	});
});

describe("the plugin makes the same block from", () => {
	it.each(Object.entries(MARKDOWN))("%s", (_, { source, code, saved = [] }) => {
		const tree = fromMarkdown(source) as Node;
		callieRemark()(tree, {
			fail(message) {
				throw new Error(message);
			},
		});
		expect(read("a.html", render(tree))).toEqual({ code, saved });
	});
});

describe("the command reads back what it writes over", () => {
	const outputs: Output[] = [
		{ kind: "text", text: "\n<b> & {1: 2}" },
		{
			kind: "figure",
			light: "a.png",
			dark: "d.png",
			alt: 'Two "waves"',
			width: "30",
			height: "20",
		},
		{ kind: "html", html: "<table><tr><td>1</td></tr></table>" },
		{ kind: "text", text: "the end" },
	];
	it.each([
		...Object.entries(HTML).map(([name, { source, code }]) => ({
			name,
			file: "a.html",
			source,
			code,
		})),
		...Object.entries(MARKDOWN).map(([name, { source, code }]) => ({
			name,
			file: "a.md",
			source,
			code,
		})),
	])("$name", ({ file, source, code }) => {
		const [block] = readBlocks(file, source);
		if (!block) throw new Error("There's no block.");
		const written = writeBlocks(source, new Map([[block, outputs]]));
		expect(read(file, written)).toEqual({ code, saved: outputs });
	});
});
