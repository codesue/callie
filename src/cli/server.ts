// Serves a site's folder to the browser that runs its blocks.

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TYPES: Record<string, string> = {
	".css": "text/css",
	".htm": "text/html",
	".html": "text/html",
	".js": "text/javascript",
	".json": "application/json",
	".mjs": "text/javascript",
	".png": "image/png",
	".svg": "image/svg+xml",
	".wasm": "application/wasm",
};

/** Where site builders keep files that they copy to the top of the site. */
export const PUBLIC = ["public", "static"];

/** Whether a file is in a folder, at any depth. */
const isIn = (folder: string, file: string) =>
	!path.relative(folder, path.resolve(file)).startsWith("..");

/** Where an address that starts at the top of a site can lead: its source, then the built one. */
export const topsOf = (source: string, root: string) =>
	isIn(root, source) ? [root] : [process.cwd(), root];

/** What a page calls a file. Without a site builder, a page is served from where it is. */
export function addressFrom(
	page: string,
	file: string,
	root: string,
	built: boolean,
): string {
	for (const top of built ? topsOf(page, root) : []) {
		const [first = "", ...names] = path.relative(top, file).split(path.sep);
		if (PUBLIC.includes(first))
			return `/${names.map(encodeURIComponent).join("/")}`;
	}
	const names = path.relative(path.dirname(path.resolve(page)), file);
	return names.split(path.sep).map(encodeURIComponent).join("/");
}

/** The top folder of the site that a built page is in, which has the files it loads. */
export async function rootOf(page: string): Promise<string> {
	const folder = path.dirname(path.resolve(page));
	const html = await readFile(page, "utf8");
	const names = [
		...html.matchAll(/\s(?:src|href)=["']?\/([^"'\s>/?#][^"'\s>?#]*\.\w+)/gi),
	]
		.map(([, name = ""]) => decodeURIComponent(name))
		.filter((name) => !/\.html?$/i.test(name));
	for (let top = folder; ; top = path.dirname(top)) {
		for (const name of names)
			if (await readFile(path.join(top, name)).catch(() => undefined))
				return top;
		if (top === path.dirname(top)) return folder;
	}
}

/** The files a page loads, next to the folder that has the command. */
const CALLIE = "/_callie/";
const callie = fileURLToPath(new URL("../dist/", import.meta.url));

export interface Server {
	/** Where a file in the folder is served. */
	address(file: string): string;
	/** Serves some HTML in place of a file, so relative addresses in it work. */
	stand(file: string, html: string): void;
	close(): void;
}

export async function serve(root: string): Promise<Server> {
	const pages = new Map<string, string>();
	const server = createServer(async (request, response) => {
		const { pathname } = new URL(request.url ?? "/", "http://localhost");
		const name = path.posix.normalize(decodeURIComponent(pathname));
		const page = pages.get(name);
		if (page !== undefined) {
			response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
			response.end(page);
			return;
		}
		const full = name.endsWith("/") ? `${name}index.html` : name;
		const files = name.startsWith(CALLIE)
			? [path.join(callie, name.slice(CALLIE.length))]
			: ["", ...PUBLIC].map((folder) => path.join(root, folder, full));
		for (const file of files) {
			const body = await readFile(file).catch(() => undefined);
			if (!body) continue;
			const type = TYPES[path.extname(file)] ?? "application/octet-stream";
			response.writeHead(200, {
				"content-type": /^text/.test(type) ? `${type}; charset=utf-8` : type,
			});
			response.end(body);
			return;
		}
		response.writeHead(404).end();
	});
	// Only this computer can reach it.
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	const { port } = server.address() as AddressInfo;
	const nameOf = (file: string) =>
		`/${path.relative(root, file).split(path.sep).join("/")}`;
	return {
		address: (file) => `http://127.0.0.1:${port}${encodeURI(nameOf(file))}`,
		stand: (file, html) => pages.set(nameOf(file), html),
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
}

/** A page with nothing but these blocks, for Markdown that has no page yet. */
export const blankPage = (blocks: string) => `<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<title>callie save</title>
<script type="module" src="${CALLIE}callie.js"></script>
${blocks}
</html>`;
