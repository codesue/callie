// Opens a page in a browser and runs its blocks, the way a reader would.

import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserType, Page } from "@playwright/test";
import type { CalliePy } from "../element.ts";
import { plainHtml } from "./html.ts";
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
	const missing: string[] = [];
	page.on("requestfinished", async (request) => {
		const response = await request.response().catch(() => null);
		if (request.resourceType() === "script" && response && !response.ok())
			missing.push(request.url());
	});
	page.on("requestfailed", (request) => {
		if (request.resourceType() === "script") missing.push(request.url());
	});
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
			// By now a page has its scripts, unless one failed.
			timeout: missing.length > 0 ? 2000 : 15_000,
		})
		.catch(() => {
			if (missing[0])
				throw new Problem(
					`${address} couldn't load ${missing[0]}, so its blocks can't run.`,
					"Check that the file is there. If your site's top folder isn't the one you're in, name it with --root.",
				);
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
	const problems = problem ? [problem] : [];
	const run: Run = {
		shown: shown.map((item) => {
			if (item.kind === "figure") {
				const { kind, data, width, height } = item;
				return { kind, png: Buffer.from(data, "base64"), width, height };
			}
			if (item.kind === "text") return item;
			const { html, others } = plainHtml(item.html);
			if (others.length > 0)
				problems.push(
					`its HTML has <${others.join(">, <")}>, which callie doesn't save. Save it by hand, with data-keep on it.`,
				);
			return { kind: "html", html };
		}),
	};
	if (problems.length > 0) run.problem = problems.join(" ");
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

	const problems: string[] = [];
	let failed = false;
	const output = block.shadowRoot?.querySelector("[part~=output]");
	const status = block.shadowRoot?.querySelector("[part~=status]")?.textContent;
	for (const item of output?.children ?? []) {
		const has = (part: string) => item.part.contains(part);
		if (has("problem")) return answer(item.textContent ?? "");
		if (has("output-label")) return answer(status || "it didn't run.");
		if (has("traceback")) {
			failed = true;
			problems.push(item.querySelector("[part~=error]")?.textContent ?? "");
		} else if (has("note") && !failed) problems.push(item.textContent ?? "");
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
		else if (item instanceof HTMLIFrameElement)
			shown.push({ kind: "html", html: item.srcdoc.split("<body>")[1] ?? "" });
	}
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
