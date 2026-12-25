import { expect, it } from "vitest";
import { type Output, readBlocks, writeBlocks } from "../../src/cli/source.ts";

const text = (value: string): Output => ({ kind: "text", text: value });
const figure: Output = {
	kind: "figure",
	light: "a.png",
	dark: "a-dark.png",
	alt: 'Two "waves"',
	width: "30",
	height: "20",
};

/** The file after its first block gets this output. */
function write(name: string, source: string, outputs: Output[]): string {
	const [block] = readBlocks(name, source);
	if (!block) throw new Error("There's no block.");
	return writeBlocks(source, new Map([[block, outputs]]));
}

it("finds code blocks marked to run, and tags, but not examples of them", () => {
	const source = `---
title: "<callie-py>"
---

Type \`<callie-py>\` first.

\`\`\`python run session=moons packages="numpy matplotlib" readonly
x = 1
\`\`\`

\`\`\`python
print("not this one")
\`\`\`

\`\`\`\`html
<callie-py>nor this</callie-py>
\`\`\`\`

<callie-py label="A tag">

\`\`\`python
x = 2
\`\`\`

</callie-py>
`;
	const blocks = readBlocks("post.md", source);
	expect(blocks.map(({ line, code }) => [line, code])).toEqual([
		[7, "x = 1"],
		[19, "x = 2"],
	]);
	expect(blocks[0]?.attributes).toEqual([
		["session", "moons"],
		["packages", "numpy matplotlib"],
		["readonly", ""],
	]);
});

it("names an attribute it doesn't know", () => {
	expect(() => readBlocks("a.md", "```python run sesion=a\n1\n```")).toThrow(
		"The code block on line 1 has sesion, which isn't an attribute of Callie's.",
	);
});

it("reads the code in HTML the way the block does", () => {
	const code = (html: string) => readBlocks("a.html", html)[0]?.code;
	expect(code("<callie-py>\n  if a &lt; b:\n    c\n</callie-py>")).toBe(
		"if a < b:\n  c",
	);
	expect(
		code(
			'<callie-py><pre><code>x = 1</code></pre><pre slot="output">1</pre></callie-py>',
		),
	).toBe("x = 1");
});

it("says which tag isn't closed", () => {
	expect(() => readBlocks("a.html", "<p>\n<callie-py>1")).toThrow(
		"The <callie-py> on line 2 has no closing tag.",
	);
});

it("writes output under a code block, and replaces it the next time", () => {
	const source = "```python run\n1\n```\n\nAfter.\n";
	const once = write("a.md", source, [text("1"), figure]);
	expect(once).toBe(`\`\`\`python run
1
\`\`\`

\`\`\`output
1
\`\`\`

<picture slot="output">
<source srcset="a-dark.png" media="(prefers-color-scheme: dark)">
<img src="a.png" width="30" height="20" alt="Two &quot;waves&quot;">
</picture>

After.
`);
	expect(readBlocks("a.md", once)[0]?.saved).toEqual([text("1"), figure]);
	expect(write("a.md", once, [text("1"), figure])).toBe(once);
	expect(write("a.md", once, [])).toBe(source);
});

it("keeps a code block in a list or a quote where it is", () => {
	expect(
		write("a.md", "- One\n\n  ```python run\n  1\n  ```\n\n  More\n", [
			text("a\n\nb"),
		]),
	).toBe(
		"- One\n\n  ```python run\n  1\n  ```\n\n  ```output\n  a\n\n  b\n  ```\n\n  More\n",
	);
	expect(write("a.md", "> ```python run\n> 1\n> ```\n", [text("1")])).toBe(
		"> ```python run\n> 1\n> ```\n>\n> ```output\n> 1\n> ```\n",
	);
});

it("fences text that has backticks in it", () => {
	expect(write("a.md", "```python run\n1\n```", [text("```\nx")])).toContain(
		"\n````output\n```\nx\n````",
	);
});

it("writes tags that work in MDX", () => {
	const source = "<callie-py>\n\n```python\n1\n```\n\n</callie-py>\n";
	const written = write("a.mdx", source, [text("{1: 2}"), figure]);
	expect(written).toContain('<samp>{"{1: 2}"}</samp>');
	expect(written).toContain('alt="Two &quot;waves&quot;" />');
	expect(readBlocks("a.mdx", written)[0]?.saved[0]).toEqual(text("{1: 2}"));
	expect(write("a.mdx", source, [text("Io 1.769")])).toContain(
		"<samp>Io 1.769</samp>",
	);
});

it("doesn't write output into a paragraph, which can't hold it", () => {
	const inText = (name: string, source: string) =>
		readBlocks(name, source).map((block) => block.inText);
	const tag = "<callie-py>1</callie-py>";
	expect(inText("a.html", `<p>Try ${tag}</p>${tag}`)).toEqual([true, false]);
	expect(inText("a.md", `Try ${tag}\n\n<div>\n${tag}\n</div>\n`)).toEqual([
		true,
		false,
	]);
	const saved = `<p>\n<callie-py>1<pre slot="output">1</pre></callie-py></p>`;
	expect(() => readBlocks("a.html", saved)).toThrow(
		"The <callie-py> on line 2 is in a paragraph",
	);
});

it("lines output up with the HTML around it", () => {
	const source =
		"<div>\n  <callie-py>\n    print(1)\n  </callie-py>\n  <callie-py>2</callie-py>\n</div>\n";
	const [first, second] = readBlocks("a.html", source);
	if (!first || !second) throw new Error("There should be two blocks.");
	const written = writeBlocks(
		source,
		new Map([
			[first, [text("<1>"), figure]],
			[second, [text("2")]],
		]),
	);
	expect(written).toBe(`<div>
  <callie-py>
    print(1)
    <pre slot="output"><samp>&lt;1&gt;</samp></pre>
    <picture slot="output">
      <source srcset="a-dark.png" media="(prefers-color-scheme: dark)">
      <img src="a.png" width="30" height="20" alt="Two &quot;waves&quot;">
    </picture>
  </callie-py>
  <callie-py>2
    <pre slot="output"><samp>2</samp></pre>
  </callie-py>
</div>
`);
	const again = readBlocks("a.html", written);
	expect(again.map(({ code }) => code)).toEqual(["print(1)", "2"]);
	expect(again[0]?.saved).toEqual([text("<1>"), figure]);
});

it("keeps a line break that the output starts with", () => {
	const written = write("a.html", "<callie-py>1</callie-py>", [text("\na")]);
	expect(readBlocks("a.html", written)[0]?.saved).toEqual([text("\na")]);
});

it("sees which output the author wants to keep", () => {
	const keeps = (name: string, source: string) =>
		readBlocks(name, source)[0]?.keep;
	expect(keeps("a.md", "```python run\n1\n```\n\n```output keep\n2\n```")).toBe(
		true,
	);
	expect(keeps("a.md", "```python run\n1\n```\n\n```output\n2\n```")).toBe(
		false,
	);
	expect(
		keeps(
			"a.html",
			'<callie-py>1<pre slot="output" data-keep>2</pre></callie-py>',
		),
	).toBe(true);
});
