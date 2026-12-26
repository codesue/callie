// What a block is, as examples. The block, the command, and the Markdown plugin
// each read every one, and have to agree on what's in it.

import { escapeText, type Output, quote } from "../src/cli/source.ts";
import type { Node } from "../src/plugins/blocks.ts";

export interface Example {
	/** What an author writes, in HTML or in Markdown. */
	source: string;
	code: string;
	/** What the block shows before anyone presses Run. */
	saved?: Output[];
}

const text = (text: string): Output => ({ kind: "text", text });
const figure = (light: string, alt: string, dark?: string): Output => ({
	kind: "figure",
	light,
	dark,
	alt,
	width: undefined,
	height: undefined,
});
const PICTURE = `<picture slot="output">
<source srcset="d.png" media="(prefers-color-scheme: dark)">
<img src="a.png" alt="A">
</picture>`;

export const HTML: Record<string, Example> = {
	"code on lines of its own": {
		source: "<callie-py>\n  if a &lt; b:\n    c\n</callie-py>",
		code: "if a < b:\n  c",
	},
	"code that starts after its tag": {
		source: "<callie-py>x = 1\n      x\n    </callie-py>",
		code: "x = 1\nx",
	},
	"code in a <pre>": {
		source: "<callie-py><pre>\nx = 1\n</pre></callie-py>",
		code: "x = 1",
	},
	"code that a site colored": {
		source:
			'<callie-py><div class="highlight"><pre><code><span>for</span> i <span>in</span> x:\n    <b>i</b></code></pre></div></callie-py>',
		code: "for i in x:\n    i",
	},
	"words before the code": {
		source: "<callie-py>Try it:<pre><code>x = 1</code></pre></callie-py>",
		code: "x = 1",
	},
	"two places with code": {
		source:
			"<callie-py><div><code>a = 1</code><pre>b = 2</pre></div></callie-py>",
		code: "a = 1",
	},
	"a comment beside the code": {
		source: "<callie-py><!-- a note -->x = 1</callie-py>",
		code: "x = 1",
	},
	"a comment in the code": {
		source:
			"<callie-py><pre><code><!-- a note -->x = 1</code></pre></callie-py>",
		code: "x = 1",
	},
	"a template, which a page doesn't show": {
		source: "<callie-py><template><pre>y</pre></template>x = 1</callie-py>",
		code: "x = 1",
	},
	"saved text": {
		source:
			'<callie-py>x<pre slot="output"><samp>1 &lt; 2</samp></pre></callie-py>',
		code: "x",
		saved: [text("1 < 2")],
	},
	"saved text before the code": {
		source: '<callie-py><samp slot="output">1</samp>x</callie-py>',
		code: "x",
		saved: [text("1")],
	},
	"saved text that starts with an empty line": {
		source:
			'<callie-py>x<pre slot="output"><samp>\n\n  a\n\n</samp></pre></callie-py>',
		code: "x",
		saved: [text("\n  a")],
	},
	"saved output with nothing in it": {
		source: '<callie-py>x<pre slot="output"> </pre></callie-py>',
		code: "x",
	},
	"a saved figure for each theme, and a table": {
		source: `<callie-py>x
${PICTURE}
<img slot="output" src="b.png" alt="B">
<div slot="output"><table><tbody><tr><td>1</td></tr></tbody></table></div>
</callie-py>`,
		code: "x",
		saved: [
			figure("a.png", "A", "d.png"),
			figure("b.png", "B"),
			{
				kind: "html",
				html: "<table><tbody><tr><td>1</td></tr></tbody></table>",
			},
		],
	},
};

export const MARKDOWN: Record<string, Example> = {
	"a code block": {
		source: "```python run\nif a < b:\n  c\n```\n",
		code: "if a < b:\n  c",
	},
	"a code block with outputs under it": {
		source: `\`\`\`py run
x
\`\`\`

\`\`\`output
1 < 2
\`\`\`

${PICTURE}

\`\`\`output

a  
\`\`\`
`,
		code: "x",
		saved: [text("1 < 2"), figure("a.png", "A", "d.png"), text("\na")],
	},
	"two figures on lines in a row": {
		source: `\`\`\`python run
x
\`\`\`

<img slot="output" src="a.png" alt="A">
<img slot="output" src="b.png" alt="B">
`,
		code: "x",
		saved: [figure("a.png", "A"), figure("b.png", "B")],
	},
	"an output that isn't right under the code": {
		source: "```python run\nx\n```\n\nSo:\n\n```output\n1\n```\n",
		code: "x",
	},
	"a code block in a list": {
		source: "- One\n\n  ```python run\n  x\n  ```\n\n  ```output\n  1\n  ```\n",
		code: "x",
		saved: [text("1")],
	},
	"a code block in a quote": {
		source: "> ```python run\n> x\n> ```\n>\n> ```output\n> 1\n> ```\n",
		code: "x",
		saved: [text("1")],
	},
	"a tag around a code block": {
		source: `<callie-py>

\`\`\`python
x = 1
\`\`\`

<pre slot="output"><samp>1</samp></pre>

</callie-py>
`,
		code: "x = 1",
		saved: [text("1")],
	},
};

/** Writes a Markdown tree as HTML, the way a site does after the plugin. */
export function render(node: Node): string {
	const { hName, hProperties, hChildren } = (node.data ?? {}) as {
		hName?: string;
		hProperties?: object;
		hChildren?: Node[];
	};
	const inside = (hChildren ?? node.children ?? []).map(render);
	const name = hName ?? (node as { tagName?: string }).tagName;
	if (name) {
		const attributes = Object.entries(hProperties ?? {}).map(([name, value]) =>
			value === true ? ` ${name}` : ` ${name}="${quote(String(value))}"`,
		);
		return `<${name}${attributes.join("")}>${inside.join("")}</${name}>`;
	}
	if (node.type === "html") return node.value ?? "";
	if (node.type === "code")
		return `<pre><code>${escapeText(node.value ?? "")}\n</code></pre>`;
	return node.value === undefined ? inside.join("\n") : escapeText(node.value);
}
