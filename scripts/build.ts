// Bundles src/ into dist/: the script a page loads, and the parts it loads later.
// Every file keeps a plain name, so a page can preload one or a site can host them all.
// What authors run in Node goes in tools/, so dist/ has only what a site needs.

import { execFileSync } from "node:child_process";
import {
	chmod,
	cp,
	mkdir,
	readdir,
	readFile,
	rm,
	rmdir,
	writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type BuildOptions, build, type Plugin } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = (file: string) => path.join(root, "src", file);
const dist = path.join(root, "dist");
const tools = path.join(root, "tools");

/** What each file in src/ becomes in dist/. */
const BUNDLES: Record<string, string> = {
	"callie.ts": "callie.js",
	"editor.ts": "callie-editor.js",
	"runtimes/pyodide.ts": "callie-pyodide.js",
	"runtimes/jupyter.ts": "callie-jupyter.js",
};

/** What each file in src/ becomes in tools/. */
const TOOLS: Record<string, string> = {
	"cli/main.ts": "callie.js",
	"plugins/astro.ts": "astro.js",
	"plugins/remark.ts": "remark.js",
};

/** Points import() at the finished bundle instead of pulling it in. */
const lazyParts: Plugin = {
	name: "lazy-parts",
	setup(build) {
		build.onResolve({ filter: /^\./ }, (args) => {
			if (args.kind !== "dynamic-import") return undefined;
			const file = path.relative(
				src(""),
				path.join(args.resolveDir, args.path),
			);
			const bundle = BUNDLES[file];
			return bundle ? { path: `./${bundle}`, external: true } : undefined;
		});
	},
};

/** Imports CSS as a minified string, for the shadow root's stylesheets. */
const cssText: Plugin = {
	name: "css-text",
	setup(build) {
		build.onLoad({ filter: /\.css$/ }, async (args) => {
			const { code } = await build.esbuild.transform(
				await readFile(args.path, "utf8"),
				{ loader: "css", minify: true },
			);
			return { contents: code, loader: "text" };
		});
	},
};

/** Imports worker:FILE as a string: that file bundled whole. */
const workerText: Plugin = {
	name: "worker-text",
	setup(build) {
		build.onResolve({ filter: /^worker:/ }, (args) => ({
			path: path.join(args.resolveDir, args.path.slice("worker:".length)),
			namespace: "worker",
		}));
		build.onLoad({ filter: /./, namespace: "worker" }, async (args) => {
			const result = await build.esbuild.build({
				...shared,
				entryPoints: [args.path],
				write: false,
			});
			return { contents: result.outputFiles?.[0]?.text ?? "", loader: "text" };
		});
	},
};

const shared: BuildOptions = {
	bundle: true,
	format: "esm",
	target: "es2023",
	minify: true,
	loader: { ".py": "text" },
	legalComments: "none",
	logLevel: "warning",
};

/** The licenses of the packages bundled into a folder, which ask to travel with their code. */
async function writeNotices(
	folder: string,
	packages: Set<string>,
): Promise<void> {
	const notices: string[] = [
		"Callie's bundles include code from these packages, under these licenses.",
	];
	for (const name of [...packages].sort()) {
		const source = path.join(root, "node_modules", name);
		const file = (await readdir(source)).find((item) =>
			/^licen[sc]e/i.test(item),
		);
		if (!file) throw new Error(`${name} has no license file to include.`);
		const text = await readFile(path.join(source, file), "utf8");
		notices.push(`${name}\n${"=".repeat(name.length)}\n\n${text.trim()}`);
	}
	await writeFile(
		path.join(folder, "third-party-licenses.txt"),
		`${notices.join("\n\n\n")}\n`,
	);
}

/** Bundles files into a folder, along with the licenses of what's in them. */
async function bundle(
	folder: string,
	files: Record<string, string>,
	options: BuildOptions,
): Promise<void> {
	await rm(folder, { recursive: true, force: true });
	await mkdir(folder);
	const packages = new Set<string>();
	await Promise.all(
		Object.entries(files).map(async ([source, name]) => {
			const result = await build({
				...shared,
				...options,
				entryPoints: [src(source)],
				outfile: path.join(folder, name),
				metafile: true,
			});
			for (const input of Object.keys(result.metafile.inputs)) {
				const name = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(input)?.[1];
				if (name) packages.add(name);
			}
		}),
	);
	await writeNotices(folder, packages);
}

await Promise.all([
	bundle(dist, BUNDLES, { plugins: [lazyParts, cssText, workerText] }),
	bundle(tools, TOOLS, { platform: "node", target: "node22" }),
]);
const command = path.join(tools, "callie.js");
await writeFile(
	command,
	`#!/usr/bin/env node\n${await readFile(command, "utf8")}`,
);
await chmod(command, 0o755);
await cp(src("styles/follow-bartleby.css"), path.join(dist, "bartleby.css"));

/** Deletes the types in a folder that these files don't lead to. */
async function pruneTypes(folder: string, files: string[]): Promise<void> {
	const needed = new Set<string>();
	const follow = async (file: string): Promise<void> => {
		if (needed.has(file)) return;
		needed.add(file);
		const source = await readFile(file, "utf8");
		for (const [, name = ""] of source.matchAll(/["'](\.[^"']+)\.ts["']/g))
			await follow(path.join(path.dirname(file), `${name}.d.ts`));
	};
	for (const file of files) await follow(path.join(folder, file));
	for (const name of await readdir(folder, { recursive: true })) {
		const file = path.join(folder, name);
		if (name.endsWith(".d.ts") && !needed.has(file)) await rm(file);
	}
	for (const name of await readdir(folder))
		await rmdir(path.join(folder, name)).catch(() => {});
}

// The types of what a page imports, and of what a site's build imports.
for (const config of ["tsconfig.build.json", "tsconfig.tools.json"])
	execFileSync(path.join(root, "node_modules/.bin/tsc"), ["-p", config], {
		cwd: root,
		stdio: "inherit",
	});
await pruneTypes(dist, ["callie.d.ts"]);
await pruneTypes(tools, ["plugins/astro.d.ts", "plugins/remark.d.ts"]);
