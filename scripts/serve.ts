// A small static server for development and browser tests. It serves the same
// files on two ports, which browsers treat as two origins, and Pyodide under
// /pyodide/ as if the page's author hosted their own copy.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PYODIDE_URL } from "../src/pyodide.generated.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

const TYPES: Record<string, string> = {
	".css": "text/css",
	".html": "text/html; charset=utf-8",
	".js": "text/javascript",
	".json": "application/json",
	".mjs": "text/javascript",
	".png": "image/png",
	".svg": "image/svg+xml",
	".wasm": "application/wasm",
	".woff2": "font/woff2",
};

/** Pyodide's core from the installed package, and its wheels from the CDN, kept in .cache/. */
async function pyodideFile(name: string): Promise<Buffer> {
	try {
		return await readFile(path.join(root, "node_modules/pyodide", name));
	} catch {
		const cached = path.join(root, ".cache/pyodide", name);
		try {
			return await readFile(cached);
		} catch {
			const response = await fetch(PYODIDE_URL + name);
			if (!response.ok) throw new Error(`${name}: ${response.status}`);
			const body = Buffer.from(await response.arrayBuffer());
			await mkdir(path.dirname(cached), { recursive: true });
			await writeFile(cached, body);
			return body;
		}
	}
}

async function respond(url: URL, response: ServerResponse): Promise<void> {
	const page = pages.get(url.pathname);
	if (page) {
		response.writeHead(200, {
			"content-type": "text/html; charset=utf-8",
			...page.headers,
		});
		response.end(page.html);
		return;
	}
	let name = path.posix.normalize(decodeURIComponent(url.pathname));
	if (name.endsWith("/")) name += "index.html";
	const headers: Record<string, string> = {
		"access-control-allow-origin": "*",
		"cross-origin-resource-policy": "cross-origin",
		"cache-control": "no-cache",
		"content-type": TYPES[path.extname(name)] ?? "application/octet-stream",
	};
	try {
		const body = name.startsWith("/pyodide/")
			? await pyodideFile(name.slice("/pyodide/".length))
			: await readFile(
					path.join(root, name.startsWith("/dist/") ? name : `_site${name}`),
				);
		response.writeHead(200, { ...headers, "content-length": body.byteLength });
		response.end(body);
	} catch {
		response.writeHead(404, { ...headers, "content-type": "text/plain" });
		response.end("Not found\n");
	}
}

/** Pages that tests write, by address. */
const pages = new Map<
	string,
	{ html: string; headers: Record<string, string> }
>();

/** POST /pages/ keeps a page and answers with its address. */
async function keepPage(
	request: IncomingMessage,
	response: ServerResponse,
): Promise<void> {
	let body = "";
	for await (const chunk of request) body += chunk;
	const address = `/pages/${pages.size + 1}`;
	pages.set(address, JSON.parse(body));
	response.end(address);
}

for (const port of [4173, 4174]) {
	createServer((request, response) => {
		if (request.method === "POST" && request.url === "/pages/") {
			keepPage(request, response);
			return;
		}
		respond(new URL(request.url ?? "/", "http://localhost"), response);
	}).listen(port, () => console.log(`http://localhost:${port}/`));
}
