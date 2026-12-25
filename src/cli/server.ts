// Serves a site's folder to the browser that runs its blocks.

import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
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
export function isIn(folder: string, file: string): boolean {
	const name = path.relative(folder, path.resolve(file));
	return name.split(path.sep)[0] !== ".." && !path.isAbsolute(name);
}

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

/** An address's own characters, or the address as it is if it's not a good one. */
export function decode(address: string): string {
	try {
		return decodeURIComponent(address);
	} catch {
		return address;
	}
}

const isFile = (file: string) =>
	stat(file).then(
		(found) => found.isFile(),
		() => false,
	);

export interface Site {
	/** The site's top folder, which has the files its pages load. */
	root: string;
	/** What its addresses start with. A project's site on GitHub Pages has /NAME/. */
	base: string;
	/** The folder of the page that was named. It's served even if it's hidden. */
	named?: string;
}

/** The site that a built page is in, from the files that it loads. */
export async function siteOf(page: string): Promise<Site> {
	const folder = path.dirname(path.resolve(page));
	const html = await readFile(page, "utf8");
	const names = [
		...html.matchAll(/\s(?:src|href)=["']?\/([^"'\s>/?#][^"'\s>?#]*\.\w+)/gi),
	]
		.map(([, name = ""]) => decode(name))
		.filter((name) => !/\.html?$/i.test(name));
	// The page's code can read the whole site, so this never goes above the folder
	// that has the command, or up to somebody's whole home or disk.
	const limits = isIn(process.cwd(), folder)
		? [process.cwd()]
		: [path.dirname(homedir()), homedir(), path.parse(folder).root];
	const tops = [folder];
	for (let top = folder; !limits.includes(top); ) {
		top = path.dirname(top);
		if (top === process.cwd() || !limits.includes(top)) tops.push(top);
	}
	const deepest = Math.max(0, ...names.map((name) => name.split("/").length));
	for (let skipped = 0; skipped < deepest; skipped++)
		for (const top of tops)
			for (const name of names) {
				const parts = name.split("/");
				const rest = parts.slice(skipped).join("/");
				if (rest && (await isFile(path.join(top, rest))))
					return {
						root: top,
						base: ["", ...parts.slice(0, skipped), ""].join("/"),
					};
			}
	return { root: folder, base: "/" };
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

/** Whether a name leads to a hidden file, such as .env or anything in .git. */
const isHidden = (name: string) => /(?:^|[\\/])\./.test(name);

export async function serve({ root, base, named }: Site): Promise<Server> {
	const nameOf = (file: string) =>
		`/${path.relative(root, file).split(path.sep).join("/")}`;
	const open = named === undefined ? "" : nameOf(named);
	const pages = new Map<string, string>();
	const server = createServer(async (request, response) => {
		const [address = "/"] = (request.url ?? "/").split(/[?#]/, 1);
		const asked = path.posix.normalize(`/${decode(address)}`);
		const name = asked.startsWith(base) ? asked.slice(base.length - 1) : asked;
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
		// Code in a page can read what's here, and hidden files hold passwords.
		const inside = full.startsWith(`${open}/`) ? full.slice(open.length) : full;
		for (const file of isHidden(inside) ? [] : files) {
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
	const encode = (name: string) => name.split("/").map(encodeURIComponent);
	return {
		address: (file) =>
			`http://127.0.0.1:${port}${base.slice(0, -1)}${encode(nameOf(file)).join("/")}`,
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
