// The callie command, for the person who writes the page.

import { parseArgs } from "node:util";
import pack from "../../package.json" with { type: "json" };
import { importNotebook } from "./import.ts";
import { Problem } from "./problem.ts";
import { save } from "./save.ts";
import { plain } from "./say.ts";

const HELP = `Usage: callie <command> [options]

Saves the output of the Python blocks in your pages, and turns notebooks into
pages.

Commands:
  save FILE...            Run each block, and write what it shows into the file.
  import NOTEBOOK [FILE]  Turn a notebook into Markdown or an HTML page.

Options:
  -V, --version  Print the version number.
  -h, --help     Show help for a command.

Examples:
  callie save moons.md            # run the blocks in moons.md, and save their output
  callie save --check posts/*.md  # change nothing, and fail if any output is out of date
  callie import moons.ipynb       # write moons.md, with the notebook's outputs saved

Source and docs: https://github.com/codesue/callie`;

const SAVE_HELP = `Usage: callie save [options] FILE...

Opens a page with the file's blocks, runs them in order, and writes what each
one shows into the file. Works on HTML and Markdown. Needs Playwright, and says
how to get it.

A block with an error stays as it was. So does one that runs on a server, and
one whose saved output has data-keep, or keep in Markdown. One with hide-output
gets no output.

Options:
  --check           Change nothing. Exit with 1 if any output is out of date.
  --page PAGE       Run the blocks on this page, so figures get its colors. It
                    can be an address, such as http://localhost:4321/moons/, or
                    an HTML file.
  --figures FOLDER  Put new figures in this folder. The default is next to the
                    file.
  --root FOLDER     The top folder of your site. The default is where you are,
                    or the folder that a built page loads its files from.
  -h, --help        Show this help.`;

const IMPORT_HELP = `Usage: callie import [options] NOTEBOOK [FILE]

Turns a Jupyter notebook into Markdown, with its code in blocks that readers can
run and its outputs saved. Its code doesn't run, and the notebook doesn't change.

Without a FILE, moons.ipynb becomes moons.md. Name one that ends in .html to get
a whole page. Never replaces a file.

Options:
  --tags            Write <callie-py> tags in Markdown. Use it if your site
                    doesn't have Callie's plugin.
  --figures FOLDER  Put figures in this folder. The default is a new one next to
                    the file, such as moons-figures.
  -h, --help        Show this help.`;

const COMMANDS: Record<string, (args: string[]) => Promise<boolean>> = {
	async save(args) {
		const { values, positionals } = read(args, {
			check: { type: "boolean", default: false },
			page: { type: "string" },
			figures: { type: "string" },
			root: { type: "string" },
			help: { type: "boolean", short: "h", default: false },
		});
		if (values.help) return say(SAVE_HELP);
		if (positionals.length === 0)
			throw new Problem(
				"callie save needs a file.",
				"Name one, such as callie save moons.md.",
			);
		return save({ ...values, files: positionals });
	},
	async import(args) {
		const { values, positionals } = read(args, {
			tags: { type: "boolean", default: false },
			figures: { type: "string" },
			help: { type: "boolean", short: "h", default: false },
		});
		if (values.help) return say(IMPORT_HELP);
		const [notebook, to, ...others] = positionals;
		if (!notebook)
			throw new Problem(
				"callie import needs a notebook.",
				"Name one, such as callie import moons.ipynb.",
			);
		if (others.length > 0)
			throw new Problem(
				"callie import takes one notebook at a time.",
				"Name the notebook, and then the file to write.",
			);
		return importNotebook({ ...values, notebook, to });
	},
};

type Options = NonNullable<Parameters<typeof parseArgs>[0]>["options"];

/** Reads a command's options, and says it plainly when one doesn't exist. */
function read<const Known extends NonNullable<Options>>(
	args: string[],
	options: Known,
) {
	try {
		return parseArgs({ args, options, allowPositionals: true, strict: true });
	} catch (error) {
		const message = String((error as Error).message);
		throw new Problem(
			message.split(/(?<=\.)\s/, 1)[0] ?? message,
			"Add --help to see the options.",
		);
	}
}

function say(text: string): true {
	console.log(text);
	return true;
}

async function main([name, ...args]: string[]): Promise<boolean> {
	if (!name || name === "-h" || name === "--help" || name === "help")
		return say(HELP);
	if (name === "-V" || name === "--version") return say(pack.version);
	const command = COMMANDS[name];
	if (!command)
		throw new Problem(
			`callie has no command called ${name}.`,
			"Run callie --help to see them.",
		);
	return command(args);
}

try {
	process.exitCode = (await main(process.argv.slice(2))) ? 0 : 1;
} catch (error) {
	if (!(error instanceof Problem)) throw error;
	console.error(plain(`${error.message}\n${error.next}`));
	process.exitCode = 2;
}
