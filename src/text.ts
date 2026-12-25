// Small text helpers, kept free of the DOM so they're easy to test.

/** How many spaces or tabs a line starts with. */
const indentOf = (line: string) => line.length - line.trimStart().length;

/** Removes blank lines around the code and the indentation it got from the HTML. */
export function dedent(text: string): string {
	const lines = text
		.replace(/\r\n?/g, "\n")
		.replace(/^(?:[ \t]*\n)+|\s+$/g, "")
		.split("\n");
	const skipped = startsAfterTag(lines) ? 1 : 0;
	const indents = lines
		.slice(skipped)
		.filter((line) => line.trim())
		.map(indentOf);
	const shared = Math.min(...indents);
	if (!Number.isFinite(shared)) return lines.join("\n");
	return lines
		.map((line, i) => (i < skipped ? line : line.slice(shared)))
		.join("\n");
}

/**
 * Whether the code starts right after its tag, as in <code>x = 1, so only the
 * lines below have the HTML's indentation. Python indents only after a line
 * that opens something. When the first line does, the line below it is deeper
 * than all the others only if there's extra indentation.
 */
function startsAfterTag([first = "", ...rest]: string[]): boolean {
	const indents = rest.filter((line) => line.trim()).map(indentOf);
	const [next = 0] = indents;
	const least = Math.min(...indents);
	if (indentOf(first) > 0 || least === 0 || next === 0) return false;
	// A string that goes on past the first line has its own spaces.
	if (/"""|'''/.test(first)) return false;
	const opens = /[:([{,\\]\s*(?:#.*)?$/.test(first);
	return !opens || next > least;
}

/** 6.2 MB for 6238850. */
export function megabytes(bytes: number): string {
	return (bytes / 1e6).toFixed(1);
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the escape codes terminals use for color
const ANSI = /\u001b\[[\d;?]*[A-Za-z]/g;

export function withoutColors(text: string): string {
	return text.replace(ANSI, "");
}

/**
 * Adds printed text to a line the way a terminal does: a carriage return goes
 * back to the start, so a progress bar redraws itself. Returns finished lines
 * and the line still being written.
 */
export function writeText(
	line: string,
	text: string,
): { finished: string; line: string } {
	const parts = (line + withoutColors(text).replace(/\r+\n/g, "\n")).split(
		"\n",
	);
	const last = parts.pop() ?? "";
	const finished = parts.map((part) => `${overwrite(part)}\n`).join("");
	return { finished, line: last };
}

/** The line as it looks after any carriage returns in it. */
export function overwrite(line: string): string {
	if (!line.includes("\r")) return line;
	let shown = "";
	for (const part of line.split("\r")) shown = part + shown.slice(part.length);
	return shown;
}

export function plural(count: number, one: string, many = `${one}s`): string {
	return `${count} ${count === 1 ? one : many}`;
}
