import { micromark } from "micromark";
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
	for (const inside of [
		"<script>alert(1)</script>",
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
