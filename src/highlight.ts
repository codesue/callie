// A small Python highlighter for code at rest. The fuller editor brings its own.

/** The kinds of token Callie colors. Each has a --callie-color-* property. */
export type TokenKind =
	"comment" | "keyword" | "string" | "number" | "function";

const KEYWORDS = new Set(
	"False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(
		" ",
	),
);

/*
 * Matches, in order: a comment, a string with its prefix, a number, and a name.
 * An unfinished string runs to the end of its line, or of the code if it's
 * triple-quoted, so typing one doesn't throw off the rest.
 */
const TOKEN =
	/(#.*)|([rbuft]{0,2}(?:"""(?:\\[\s\S]|[^\\])*?(?:"""|$)|'''(?:\\[\s\S]|[^\\])*?(?:'''|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?))|(\b(?:0[xob][\da-f_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:e[+-]?\d+)?j?))|([\p{L}_][\p{L}\p{N}_]*)/giu;

/** Splits Python into pieces of text, each with the kind of token it is. */
export function tokenize(code: string): [text: string, kind?: TokenKind][] {
	const pieces: [string, TokenKind?][] = [];
	let end = 0;
	let previous = "";
	for (const match of code.matchAll(TOKEN)) {
		const [text, comment, string, number, name] = match;
		let kind: TokenKind | undefined;
		if (comment) kind = "comment";
		else if (string) kind = "string";
		else if (number) kind = "number";
		else if (previous === "def" || previous === "class") kind = "function";
		else if (name && KEYWORDS.has(name)) kind = "keyword";
		previous = text;
		if (!kind) continue;
		if (match.index > end) pieces.push([code.slice(end, match.index)]);
		pieces.push([text, kind]);
		end = match.index + text.length;
	}
	if (end < code.length) pieces.push([code.slice(end)]);
	return pieces;
}

/** Replaces what's in `target` with highlighted code, built from text nodes. */
export function renderCode(target: HTMLElement, code: string): void {
	const nodes = tokenize(code).map(([text, kind]) => {
		if (!kind) return document.createTextNode(text);
		const span = document.createElement("span");
		span.className = `token-${kind}`;
		span.textContent = text;
		return span;
	});
	// A final line break needs something after it to take up a line.
	target.replaceChildren(...nodes, "\n");
}
