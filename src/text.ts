// Small text helpers, kept free of the DOM so they're easy to test.

/** Removes blank lines around the code and the indentation every line shares. */
export function dedent(text: string): string {
	const lines = text
		.replace(/\r\n?/g, "\n")
		.replace(/^(?:[ \t]*\n)+|\s+$/g, "")
		.split("\n");
	const indents = lines
		.filter((line) => line.trim())
		.map((line) => /^[ \t]*/.exec(line)?.[0].length ?? 0);
	const shared = Math.min(...indents);
	return shared > 0 && Number.isFinite(shared)
		? lines.map((line) => line.slice(shared)).join("\n")
		: lines.join("\n");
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
