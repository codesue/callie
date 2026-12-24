// Bundles src/ into dist/: the script a page loads, and the parts it loads later.
// Every file keeps a plain name, so a page can preload one or a site can host them all.

import { execFileSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type BuildOptions, build, type Plugin } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = (file: string) => path.join(root, "src", file);
const dist = path.join(root, "dist");

/** What each file in src/ becomes in dist/. */
const BUNDLES: Record<string, string> = {
	"callie.ts": "callie.js",
	"editor.ts": "callie-editor.js",
	"runtimes/pyodide.ts": "callie-pyodide.js",
	"runtimes/jupyter.ts": "callie-jupyter.js",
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

/** The licenses of the packages bundled into dist/, which ask to travel with their code. */
async function writeNotices(packages: Set<string>): Promise<void> {
	const notices: string[] = [
		"Callie's bundles include code from these packages, under these licenses.",
	];
	for (const name of [...packages].sort()) {
		const folder = path.join(root, "node_modules", name);
		const file = (await readdir(folder)).find((item) =>
			/^licen[sc]e/i.test(item),
		);
		if (!file) throw new Error(`${name} has no license file to include.`);
		const text = await readFile(path.join(folder, file), "utf8");
		notices.push(`${name}\n${"=".repeat(name.length)}\n\n${text.trim()}`);
	}
	await writeFile(
		path.join(dist, "third-party-licenses.txt"),
		`${notices.join("\n\n\n")}\n`,
	);
}

await rm(dist, { recursive: true, force: true });
await mkdir(dist);

const packages = new Set<string>();
await Promise.all(
	Object.entries(BUNDLES).map(async ([source, bundle]) => {
		const result = await build({
			...shared,
			entryPoints: [src(source)],
			outfile: path.join(dist, bundle),
			plugins: [lazyParts, cssText, workerText],
			metafile: true,
		});
		for (const input of Object.keys(result.metafile.inputs)) {
			const name = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(input)?.[1];
			if (name) packages.add(name);
		}
	}),
);
await writeNotices(packages);
await cp(src("styles/follow-bartleby.css"), path.join(dist, "bartleby.css"));

execFileSync(
	path.join(root, "node_modules/.bin/tsc"),
	["-p", "tsconfig.build.json"],
	{ cwd: root, stdio: "inherit" },
);
