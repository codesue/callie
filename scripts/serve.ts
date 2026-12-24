// A small static server for development and browser tests. It serves the same
// files on two ports, which browsers treat as two origins, and Pyodide under
// /pyodide/ and PyTorch under /wheels/, as if the page's author hosted copies.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PYODIDE_URL } from "../src/pyodide.generated.ts";
import { TORCH_WHEEL, torchWheel } from "./torch-wheel.ts";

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

/**
 * Stands in for a BinderHub, so tests can meet a slow, full, or broken one.
 * The ready one hands out the Jupyter server that tests run.
 */
function binder(repo: string, response: ServerResponse): void {
	if (repo.includes("/limited/")) {
		response.writeHead(429, { "access-control-allow-origin": "*" });
		response.end();
		return;
	}
	response.writeHead(200, {
		"access-control-allow-origin": "*",
		"content-type": "text/event-stream",
	});
	const send = (message: object) =>
		response.write(`data: ${JSON.stringify(message)}\n\n`);
	response.write(":keepalive\n\n");
	send({ phase: "waiting", message: "Waiting for a build slot" });
	if (repo.includes("/full/")) {
		send({
			phase: "failed",
			message: "Too many users running this repository! Try again soon.",
		});
		response.end();
		return;
	}
	if (repo.includes("/broken/")) {
		send({ phase: "failed", message: "Could not resolve ref" });
		response.end();
		return;
	}
	send({ phase: "building", message: "Step 1" });
	setTimeout(() => {
		send({ phase: "launching", message: "Launching server" });
		send({
			phase: "ready",
			url: "http://localhost:8890/",
			token: "callie-test-token",
		});
		response.end();
	}, 1500);
}

function file(name: string): Promise<Buffer> {
	if (name.startsWith("/pyodide/"))
		return pyodideFile(name.slice("/pyodide/".length));
	// For trying this repo's own Binder environment by hand. See docs/runtimes.md.
	if (name === "/binder.html")
		return readFile(path.join(root, "test/binder.html"));
	if (name === `/wheels/${TORCH_WHEEL}`) return torchWheel();
	return readFile(
		path.join(root, name.startsWith("/dist/") ? name : `_site${name}`),
	);
}

async function respond(url: URL, response: ServerResponse): Promise<void> {
	if (url.pathname.startsWith("/binder/build/")) {
		binder(url.pathname, response);
		return;
	}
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
		const body = await file(name);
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
