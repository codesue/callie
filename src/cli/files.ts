// Finds files by a pattern, such as posts/*.md. Most shells do this before callie
// starts, but Windows ones don't, and neither does a pattern in quotes.

import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { Problem } from "./problem.ts";

/** What a name leads to, if anything. */
export const kindOf = (file: string) =>
	stat(file).then(
		(found) => (found.isDirectory() ? "folder" : "file"),
		() => undefined,
	);

/** Each part of a pattern that isn't an ordinary character. */
const PARTS = /\*\*\/|\*+|\?|[\\^$.+()[\]{}|]/g;

const partOf = (part: string) => {
	if (part === "**/") return "(?:[^/]+/)*";
	if (part === "?") return "[^/]";
	return part.startsWith("*") ? "[^/]*" : `\\${part}`;
};

/** The files that some names and patterns stand for. */
export async function findFiles(names: string[]): Promise<string[]> {
	const found = new Set<string>();
	for (const name of names) {
		if (!/[*?]/.test(name) || (await kindOf(name))) {
			found.add(name);
			continue;
		}
		const pattern = name.split(path.sep).join("/");
		const folder = pattern.slice(0, pattern.search(/[^/]*[*?]/));
		const rest = pattern.slice(folder.length);
		const matches = new RegExp(`^${rest.replace(PARTS, partOf)}$`);
		const inside = await readdir(folder || ".", {
			recursive: rest.includes("/"),
		}).catch(() => []);
		const files = inside
			.map((file) => file.split(path.sep).join("/"))
			.filter((file) => matches.test(file))
			// Shells leave hidden ones out, and a package's files aren't yours.
			.filter((file) => !/(?:^|\/)(?:\.|node_modules\/)/.test(file));
		if (files.length === 0)
			throw new Problem(`No files match ${name}.`, "Check the pattern.");
		for (const file of files.sort()) found.add(folder + file);
	}
	return [...found];
}
