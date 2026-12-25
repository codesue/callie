// Opens a page in a browser and runs its blocks, the way a reader would.

import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserType, Page } from "@playwright/test";
import type { CalliePy } from "../element.ts";
import { Problem } from "./problem.ts";

/** What a run showed. */
export type Shown =
	| { kind: "text"; text: string }
	| { kind: "figure"; png: Buffer; width: number; height: number }
	| { kind: "html"; html: string };

export interface Run {
	shown: Shown[];
	/** Why its output can't be saved. */
	problem?: string;
}

export interface PageBlock {
	code: string;
	/** The server it runs on, if it isn't the browser. */
	host: string | undefined;
}

/** In milliseconds. A reader wouldn't wait this long either. */
const LONGEST_RUN = 120_000;

/** Finds Playwright in the author's project. Callie doesn't install it for them. */
async function playwright(): Promise<BrowserType> {
	const places = [path.join(process.cwd(), "here.js"), import.meta.url];
	for (const place of places)
		for (const name of ["playwright", "@playwright/test", "playwright-core"]) {
			let file: string;
			try {
				file = createRequire(place).resolve(name);
			} catch {
				continue;
			}
			const module = await import(pathToFileURL(file).href);
			return (module.default ?? module).chromium;
		}
	throw new Problem(
		"callie save runs your code in a browser, and it needs Playwright to open one.",
		"Run npm install --save-dev playwright, then npx playwright install chromium.",
	);
}

export async function launch(): Promise<Browser> {
	const chromium = await playwright();
	const { HTTPS_PROXY, https_proxy = HTTPS_PROXY } = process.env;
	const options = https_proxy
		? { proxy: { server: https_proxy, bypass: "127.0.0.1,localhost" } }
		: {};
	// Playwright's own browser first, then Chrome or Edge if they're installed.
	for (const channel of [undefined, "chrome", "msedge"])
		try {
			return await chromium.launch(channel ? { ...options, channel } : options);
		} catch (error) {
			if (!/Executable doesn't exist|is not found at/.test(String(error)))
				throw error;
		}
	throw new Problem(
		"Playwright has no browser to run your code in.",
		"Run npx playwright install chromium.",
	);
}

/** Opens a page, and lists the blocks on it once Callie has set them up. */
export async function openPage(
	browser: Browser,
	address: string,
	colorScheme: "light" | "dark",
): Promise<{ page: Page; blocks: PageBlock[] }> {
	const page = await browser.newPage({ colorScheme });
	const response = await page.goto(address).catch((error: Error) => {
		throw new Problem(
			`Couldn't open ${address}. ${error.message.split("\n")[0]}`,
			"Check the address, and that your site's server is running.",
		);
	});
	if (response && !response.ok())
		throw new Problem(
			`${address} answered with ${response.status()}.`,
			"Check the address after --page.",
		);
	await page
		.waitForFunction(() => customElements.get("callie-py"), undefined, {
			timeout: 15_000,
		})
		.catch(() => {
			throw new Problem(
				`${address} doesn't load Callie, so its blocks can't run.`,
				"Add Callie's script to it, or name a page that has these blocks with --page.",
			);
		});
	const blocks = await page.evaluate(() =>
		[...document.querySelectorAll<CalliePy>("callie-py")].map((block) => ({
			code: block.code,
			host: block.shadowRoot
				?.querySelector("[part~=place]")
				?.textContent?.replace("Runs on ", ""),
		})),
	);
	return { page, blocks };
}

/** Runs one block and reads what it shows. */
export async function runBlock(page: Page, index: number): Promise<Run> {
	const { shown, problem } = await page.evaluate(runInPage, {
		index,
		longest: LONGEST_RUN,
	});
	const run: Run = {
		shown: shown.map((item) =>
			item.kind === "figure"
				? {
						kind: "figure",
						png: Buffer.from(item.data, "base64"),
						width: item.width,
						height: item.height,
					}
				: item,
		),
	};
	if (problem) run.problem = problem;
	return run;
}

/** This runs in the page, so it can't use anything outside itself. */
async function runInPage({
	index,
	longest,
}: {
	index: number;
	longest: number;
}) {
	type Found =
		| { kind: "text"; text: string }
		| { kind: "figure"; data: string; width: number; height: number }
		| { kind: "html"; html: string };
	const shown: Found[] = [];
	const answer = (problem?: string) => ({ shown, problem });
	const block = document.querySelectorAll<CalliePy>("callie-py")[index];
	if (!block) return answer("it's gone from the page.");

	let late = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const watch = () => {
		clearTimeout(timer);
		if (block.state !== "running") return;
		timer = setTimeout(() => {
			late = true;
			block.stop();
		}, longest);
	};
	// Nobody is here to answer input().
	let asks = false;
	const listen = setInterval(() => {
		if (!block.shadowRoot?.querySelector("[part~=question]")) return;
		asks = true;
		block.stop();
	}, 100);
	block.addEventListener("callie-state", watch);
	await block.run();
	block.removeEventListener("callie-state", watch);
	clearInterval(listen);
	clearTimeout(timer);
	if (asks)
		return answer(
			"it asks a question with input(). Write its output by hand, with data-keep on it.",
		);
	if (late)
		return answer(`it was still running after ${longest / 1000} seconds.`);

	const TAGS = new Set(
		"A B BR CAPTION CODE COL COLGROUP DD DIV DL DT EM H1 H2 H3 H4 H5 H6 HR I LI OL P PRE S SMALL SPAN STRONG SUB SUP TABLE TBODY TD TFOOT TH THEAD TR U UL".split(
			" ",
		),
	);
	const unsafe = new Set<string>();
	/** Copies the plain parts of some HTML, without its styles and scripts. */
	const copy = (from: Node, to: Node): void => {
		for (const child of from.childNodes) {
			if (child instanceof Text)
				to.appendChild(
					new Text(
						child.data.trim() || !child.data.includes("\n") ? child.data : "\n",
					),
				);
			if (!(child instanceof Element) || /^(STYLE|SCRIPT)$/.test(child.tagName))
				continue;
			if (!TAGS.has(child.tagName)) {
				unsafe.add(child.tagName.toLowerCase());
				continue;
			}
			const made = document.createElement(child.tagName);
			for (const name of ["colspan", "rowspan", "scope"])
				if (child.hasAttribute(name))
					made.setAttribute(name, child.getAttribute(name) ?? "");
			const link = child.getAttribute("href");
			if (link && /^https?:/.test(link)) made.setAttribute("href", link);
			copy(child, made);
			to.appendChild(made);
		}
	};

	const problems: string[] = [];
	const output = block.shadowRoot?.querySelector("[part~=output]");
	const status = block.shadowRoot?.querySelector("[part~=status]")?.textContent;
	for (const item of output?.children ?? []) {
		const has = (part: string) => item.part.contains(part);
		if (has("problem")) return answer(item.textContent ?? "");
		if (has("output-label")) return answer(status || "it didn't run.");
		if (has("traceback"))
			problems.push(item.querySelector("[part~=error]")?.textContent ?? "");
		else if (has("note")) problems.push(item.textContent ?? "");
		else if (has("output-text"))
			shown.push({ kind: "text", text: item.textContent ?? "" });
		else if (item instanceof HTMLImageElement)
			shown.push({
				kind: "figure",
				data: item.src.slice(item.src.indexOf(",") + 1),
				// Its properties say how big it is on this page, which may shrink it.
				width: Number(item.getAttribute("width")),
				height: Number(item.getAttribute("height")),
			});
		else if (item instanceof HTMLIFrameElement) {
			const { body } = new DOMParser().parseFromString(
				item.srcdoc,
				"text/html",
			);
			const clean = document.createElement("div");
			copy(body, clean);
			// pandas puts a <div> around its tables, and saved output gets its own.
			const [only] = clean.children;
			const wrapped =
				only?.tagName === "DIV" && clean.children.length === 1 ? only : clean;
			shown.push({
				kind: "html",
				// Markdown ends HTML at a blank line.
				html: wrapped.innerHTML.replace(/\n\s*/g, "\n").trim(),
			});
		}
	}
	if (unsafe.size > 0)
		problems.push(
			`its HTML has <${[...unsafe].join(">, <")}>, which callie doesn't save. Save it by hand, with data-keep on it.`,
		);
	if (problems.length === 0 && status?.startsWith("Stopped"))
		problems.push("it stopped before it finished.");
	return answer(problems.join(" ") || undefined);
}

/** Whether two PNGs look the same. Python can round the odd pixel differently. */
export async function samePicture(
	page: Page,
	one: Buffer,
	other: Buffer,
): Promise<boolean> {
	if (one.equals(other)) return true;
	return page.evaluate(
		async (pictures) => {
			const read = async (data: string) => {
				const image = new Image();
				image.src = `data:image/png;base64,${data}`;
				try {
					await image.decode();
				} catch {
					return undefined;
				}
				const canvas = document.createElement("canvas");
				canvas.width = image.naturalWidth;
				canvas.height = image.naturalHeight;
				const context = canvas.getContext("2d");
				context?.drawImage(image, 0, 0);
				return context?.getImageData(0, 0, canvas.width, canvas.height);
			};
			const [a, b] = await Promise.all(pictures.map(read));
			if (!a || !b || a.width !== b.width || a.height !== b.height)
				return false;
			let different = 0;
			for (let i = 0; i < a.data.length; i += 4) {
				const [seen = 0, saved = 0] = [a.data[i + 3], b.data[i + 3]];
				let most = Math.abs(seen - saved);
				// A clear pixel's color doesn't matter, and a faint one's hardly does.
				for (let c = i; c < i + 3; c++)
					most = Math.max(
						most,
						Math.abs((a.data[c] ?? 0) * seen - (b.data[c] ?? 0) * saved) / 255,
					);
				if (most > 16) different++;
			}
			return different <= (a.data.length / 4) * 0.0005;
		},
		[one.toString("base64"), other.toString("base64")],
	);
}
