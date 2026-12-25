import { fromMarkdown } from "mdast-util-from-markdown";
import { expect, it } from "vitest";
import { readFence } from "../../src/fence.ts";
import type { Node } from "../../src/plugins/blocks.ts";
import callieRemark from "../../src/plugins/remark.ts";

/** The tree after the plugin, or the message it stops with. */
function plugin(markdown: string): Node {
	const tree = fromMarkdown(markdown) as Node;
	callieRemark()(tree, {
		fail(message) {
			throw new Error(message);
		},
	});
	return tree;
}

const names = (node?: Node) =>
	node?.children?.map(({ type, data }) =>
		data && "hName" in data ? data.hName : type,
	);

it("reads the words after python run", () => {
	expect(readFence("python", "run")?.attributes).toEqual([]);
	expect(readFence("py", `run  packages="a b" label='c d' bare`)).toEqual({
		attributes: [
			["packages", "a b"],
			["label", "c d"],
			["bare", ""],
		],
		unknown: [],
	});
	expect(readFence("python", "run pakages=numpy")?.unknown).toEqual([
		"pakages",
	]);
	for (const [language, meta] of [
		["python", null],
		["python", "runs"],
		["python", 'title="run"'],
		["sh", "run"],
		[null, null],
	])
		expect(readFence(language, meta)).toBeUndefined();
});

it("puts a code block and the output under it in one tag", () => {
	const tree = plugin(`Before.

\`\`\`python run session=a readonly
1
\`\`\`

\`\`\`output
1
\`\`\`

<img slot="output" src="a.png" alt="A">

After.

\`\`\`output
On its own
\`\`\`
`);
	expect(names(tree)).toEqual(["paragraph", "callie-py", "paragraph", "code"]);
	const block = tree.children?.[1];
	expect(block?.data).toMatchObject({
		hProperties: { session: "a", readonly: true },
	});
	expect(names(block)).toEqual(["code", "pre", "html"]);
	expect(block?.children?.[0]).toMatchObject({ lang: "python", value: "1" });
});

it("finds code blocks in lists, and leaves ordinary ones alone", () => {
	const tree = plugin("- ```python run\n  1\n  ```\n\n```python\n2\n```\n");
	expect(names(tree.children?.[0]?.children?.[0])).toEqual(["callie-py"]);
	expect(tree.children?.[1]).toMatchObject({ type: "code", value: "2" });
});

it("stops at an attribute it doesn't know", () => {
	expect(() => plugin("```python run sesion=a\n1\n```")).toThrow(
		"This code block has sesion, which isn't an attribute of Callie's.",
	);
});
