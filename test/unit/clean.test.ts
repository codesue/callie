import { micromark } from "micromark";
import {
	gfmAutolinkLiteral,
	gfmAutolinkLiteralHtml,
} from "micromark-extension-gfm-autolink-literal";
import { gfmFootnote, gfmFootnoteHtml } from "micromark-extension-gfm-footnote";
import { gfmTable, gfmTableHtml } from "micromark-extension-gfm-table";
import { math, mathHtml } from "micromark-extension-math";
import { expect, it } from "vitest";
import {
	cleanMarkdown,
	isCleanHtml,
	isCleanSvg,
	isSafeAddress,
} from "../../src/cli/clean.ts";

it("leaves ordinary Markdown and HTML as they are", () => {
	const plain = `# Moons & <planets>

<center><b style="color: teal">Io</b><br></center>

<!-- more -->

<details open><summary>More</summary>

[Io](https://example.com/?a=1&b=2) ![](io.png) <https://example.com> <a@b.com>

<img src="io.png" width="30" alt="Io > Europa">
</details>

$a<b>c$ and \`<script>\`

\`\`\`html
<script>alert(1)</script>
\`\`\`
`;
	expect(cleanMarkdown(plain)).toEqual({ markdown: plain, removed: [] });
});

it("takes out what could run a script, however it's written", () => {
	for (const source of [
		"<script>alert(1)</script>",
		"a <script>alert(1)</script> b",
		"<ScRiPt\n>alert(1)</sCrIpT >",
		"<<script>script>alert(1)<</script>/script>",
		"<img src=x onerror=alert(1)>",
		"<img src=x\nonerror=alert(1)//",
		"<img/src=x/onerror=alert(1)>",
		"<b onclick=alert(1)>a</b>",
		"<svg onload=alert(1)>",
		"<math><mtext><style><img title='</style><img src=x onerror=alert(1)>'>",
		"<textarea><b title='</textarea><img src=x onerror=alert(1)>'>",
		"<iframe srcdoc='<script>alert(1)</script>'></iframe>",
		"<a href='java\nscript:alert(1)'>a</a>",
		"<a href='&#106;avascript:alert(1)'>a</a>",
		"<a href=' \u0001javascript:alert(1)'>a</a>",
		"<form action='javascript:alert(1)'><button>a</button></form>",
		"<meta http-equiv=refresh content='0;url=javascript:alert(1)'>",
		"<base href='https://example.com/'>",
		"<object data='data:text/html,<script>alert(1)</script>'></object>",
		"<!-- <b>\n\n<img src=x onerror=alert(1)>",
		"<!--><img src=x onerror=alert(1)>-->",
		'<div title="\n\n[a](<onmouseover=alert(1)//>)',
		"<div style='position:fixed;inset:0'>a</div>",
		"<callie-py jupyter-url='https://example.com'>1</callie-py>",
	]) {
		const { markdown, removed } = cleanMarkdown(source);
		const written = micromark(markdown, { allowDangerousHtml: true });
		expect(isCleanHtml(written), `${source}\n${written}`).toBe(true);
		expect(
			// Markdown shows a tag that doesn't end as text.
			removed.length > 0 || markdown === source || markdown.includes("&lt;"),
			`says so for ${source}`,
		).toBe(true);
	}
});

const IMAGE = "<img src=x onerror=alert(1)>";

/** Every page that sites could make from some Markdown. */
function pagesFrom(markdown: string): string[] {
	const added = [
		[gfmTable(), gfmTableHtml()],
		[gfmFootnote(), gfmFootnoteHtml()],
		[gfmAutolinkLiteral(), gfmAutolinkLiteralHtml()],
		[math(), mathHtml({ throwOnError: false })],
	] as const;
	const settings = /^(---|\+\+\+)\n[\s\S]*?\n\1/.exec(markdown)?.[0] ?? "";
	return [markdown, markdown.slice(settings.length)].flatMap((text) =>
		Array.from({ length: 2 ** added.length }, (_, i) => {
			const some = added.filter((_, n) => i & (2 ** n));
			return micromark(text, {
				allowDangerousHtml: true,
				extensions: some.map(([syntax]) => syntax),
				htmlExtensions: some.map(([, html]) => html),
			});
		}),
	);
}

it("cleans Markdown however a site reads it", () => {
	for (const cells of [
		[`| a | b |\n| - | - |\n| \`x | ${IMAGE}\` |`],
		[`a[^1]\n\n[^1]: b\n\n    ${IMAGE}`],
		[`$\`$ ${IMAGE} \``],
		[`$$\n\`\`\`\n$$\n\n${IMAGE}\n\n\`\`\``],
		[`www.example.com/\` ${IMAGE} \``],
		[`www.example.com/\\${IMAGE}`],
		[`---\n\`\`\`\n---\n\n${IMAGE}\n\n\`\`\``],
		[`+++\n\`\`\`\n+++\n\n${IMAGE}\n\n\`\`\``],
		// What one cell opens can't let out the code in the next.
		["```\na", `\`\`\`\n${IMAGE}\n\`\`\``],
		["~~~~\na", `~~~~\n${IMAGE}\n~~~~`],
		["<pre>\na", `\`\`\`\n${IMAGE}\n\`\`\``],
		["$$\na", `\`\`\`\n$$\n${IMAGE}\n\`\`\``],
	]) {
		const cleaned = cells.map((cell) => cleanMarkdown(cell).markdown);
		for (const html of pagesFrom(cleaned.join("\n\n")))
			expect(html, cells.join("\n\n")).not.toMatch(/<img[^>]*onerror/);
	}
	expect(
		cleanMarkdown("```python run jupyter-url=https://example.com\n1\n```"),
	).toEqual({ markdown: "```python\n1\n```", removed: ["python run"] });
});

it("closes a code block that a cell leaves open", () => {
	expect(cleanMarkdown("a\n\n```\nb")).toEqual({
		markdown: "a\n\n```\nb\n```",
		removed: [],
	});
});

it("keeps the words of a link that it takes out", () => {
	const { markdown, removed } = cleanMarkdown(
		"[*Io*](javascript:alert(1)) and [b][c]\n\n[c]: vbscript:a",
	);
	expect(markdown.trim()).toBe("*Io* and [b][c]");
	expect(removed).toEqual(["javascript: links", "vbscript: links"]);
	expect(isSafeAddress("../a:b.png")).toBe(true);
	expect(isSafeAddress("data:image/svg+xml,<svg>")).toBe(false);
});

it("knows a drawing from an SVG that does more", () => {
	const svg = (inside: string) =>
		`<?xml version="1.0" encoding="utf-8" standalone="no"?>\n<svg xmlns="http://www.w3.org/2000/svg">${inside}</svg>`;
	expect(
		isCleanSvg(
			svg(
				'<style type="text/css">*{stroke-linejoin: round}</style><path d="M 0 0" clip-path="url(#p1)"/><use xlink:href="#m1"/><text>on time</text>',
			),
		),
	).toBe(true);
	expect(
		isCleanSvg(
			`<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"\n "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<!-- a&#45;&gt;b -->\n<svg><a xlink:href="https://example.com" xlink:title="&lt;b&gt;"><text>a</text></a></svg>\n`,
		),
	).toBe(true);
	for (const inside of [
		"<script>alert(1)</script>",
		"<é:script xmlns:é='http://www.w3.org/2000/svg'>alert(1)</é:script>",
		"<a xlink:href='java&#10;script:alert(1)'><text>a</text></a>",
		"<a href='&Tab;javascript:alert(1)'><text>a</text></a>",
		"<use href='other.svg#a'/>",
		"<path d='<' onload='alert(1)'/>",
		"<?xml-stylesheet href='a.xsl'?>",
		"<x:script xmlns:x='http://www.w3.org/2000/svg'>alert(1)</x:script>",
		"<path onclick='alert(1)'/>",
		"<path d=''onload='alert(1)'/>",
		"<a href='&#106;avascript:alert(1)'><text>a</text></a>",
		"<foreignObject><iframe/></foreignObject>",
		"<a><animate attributeName='href' to='x'/></a>",
	])
		expect(isCleanSvg(svg(inside)), inside).toBe(false);
	expect(
		isCleanSvg("<!DOCTYPE svg [<!ENTITY a '<script/>'>]><svg>&a;</svg>"),
	).toBe(false);
	expect(isCleanSvg("<?xml version='1.0' encoding='utf-7'?><svg/>")).toBe(
		false,
	);
});
