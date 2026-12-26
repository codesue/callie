// Opens a page in a browser and runs its blocks, the way a reader would.

import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserType, Page } from "@playwright/test";
import type { CalliePy } from "../element.ts";
import type { RunProblem } from "../report.ts";
import { plainHtml } from "./html.ts";
import { Problem } from "./problem.ts";

/** What a run showed. */
export type Shown =
	| { kind: "text"; text: string }
	| { kind: "figure"; png: Buffer; width: number; height: number }
	| { kind: "html"; html: string };

/** Why a run's output can't be saved. */
export interface Trouble {
	/**
	 * What the block says went wrong, or what the command does: it asks a
	 * question, never ends, was stopped, has HTML to write by hand, or is gone.
	 */
	kind: RunProblem["kind"] | "asks" | "late" | "stopped" | "html" | "gone";
	message: string;
	type?: string;
}

export interface Run {
	shown: Shown[];
	troubles: Trouble[];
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
			host: block.host,
		})),
	);
	return { page, blocks };
}

/** Runs one block, and says what it showed and what went wrong. */
export async function runBlock(page: Page, index: number): Promise<Run> {
	const { report, asks, late } = await page.evaluate(runInPage, {
		index,
		longest: LONGEST_RUN,
	});
	const only = (kind: Trouble["kind"], message: string): Run => ({
		shown: [],
		troubles: [{ kind, message }],
	});
	if (!report) return only("gone", "it's gone from the page.");
	if (asks)
		return only(
			"asks",
			"it asks a question with input(), and nobody is there to answer.",
		);
	if (late)
		return only(
			"late",
			`it was still running after ${LONGEST_RUN / 1000} seconds.`,
		);
	const { result, outputs, problems } = report;
	const troubles: Trouble[] = [...problems];
	if (troubles.length === 0 && result !== "done")
		troubles.push({
			kind: "stopped",
			message:
				result === "stopped"
					? "it stopped before it finished."
					: "it didn't run.",
		});
	const shown = outputs.map((output): Shown => {
		if (output.kind === "text") return output;
		if (output.kind === "figure") {
			const { kind, src, width, height } = output;
			const png = Buffer.from(src.slice(src.indexOf(",") + 1), "base64");
			return { kind, png, width, height };
		}
		const { html, others } = plainHtml(output.html);
		if (others.length > 0)
			troubles.push({
				kind: "html",
				message: `its HTML has <${others.join(">, <")}>, which callie doesn't save.`,
			});
		return { kind: "html", html };
	});
	return { shown, troubles };
}

/** This runs in the page, so it can't use anything outside itself. */
async function runInPage({
	index,
	longest,
}: {
	index: number;
	longest: number;
}) {
	const block = document.querySelectorAll<CalliePy>("callie-py")[index];
	let [asks, late] = [false, false];
	if (!block) return { asks, late };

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
	const listen = setInterval(() => {
		if (!block.shadowRoot?.querySelector("[part~=question]")) return;
		asks = true;
		block.stop();
	}, 100);
	block.addEventListener("callie-state", watch);
	const report = await block.run();
	block.removeEventListener("callie-state", watch);
	clearInterval(listen);
	clearTimeout(timer);
	return { report, asks, late };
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
