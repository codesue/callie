import { type Locator, type Page, test as plainTest } from "@playwright/test";

export { expect } from "@playwright/test";

/** Logs what each block says when a test fails, for browsers that only CI has. */
export const test = plainTest.extend<{ explain: undefined }>({
	explain: [
		async ({ page }, use, info) => {
			await use(undefined);
			if (info.status === info.expectedStatus || page.isClosed()) return;
			const blocks = await page
				.locator("callie-py")
				.evaluateAll((all) =>
					all.map((block) =>
						["status", "output"].map(
							(name) =>
								block.shadowRoot
									?.querySelector(`.${name}`)
									?.textContent?.slice(0, 200) ?? "",
						),
					),
				);
			console.log("[page] status and output:", JSON.stringify(blocks));
		},
		{ auto: true },
	],
});

export interface PageOptions {
	/** The origin callie.js loads from. */
	scripts?: string;
	/** Where Pyodide loads from. Undefined leaves Callie's own default. */
	pyodide?: string | undefined;
	head?: string;
	headers?: Record<string, string>;
}

const HERE = "http://localhost:4173";
export const OTHER = "http://localhost:4174";

/** Opens a page with this in its body, as if an author had written it. */
export async function open(
	page: Page,
	body: string,
	options: PageOptions = {},
): Promise<void> {
	// Callie warns with details that readers don't see. They explain a failed test.
	page.on("console", (message) => {
		if (message.type() === "warning") console.log(`[page] ${message.text()}`);
	});
	const { scripts = HERE, head = "", headers = {} } = options;
	const pyodide = "pyodide" in options ? options.pyodide : `${HERE}/pyodide/`;
	const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Test page</title>
${pyodide ? `<meta name="callie-pyodide-src" content="${pyodide}">` : ""}
<script type="module" src="${scripts}/dist/callie.js"></script>
${head}
</head>
<body><main><h1>Test page</h1>
${body}
</main></body>
</html>`;
	const kept = await page.request.post(`${HERE}/pages/`, {
		data: { html, headers },
	});
	await page.goto(`${HERE}${await kept.text()}`);
}

/** The HTML an author writes for one block. */
export function block(code: string, attributes = "", inside = ""): string {
	const escaped = code
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
	return `<callie-py ${attributes}><pre><code>${escaped}</code></pre>${inside}</callie-py>`;
}

/** The parts of a block, found the way a reader would find them. */
export function parts(page: Page, index = 0) {
	const host: Locator = page.locator("callie-py").nth(index);
	return {
		host,
		run: host.getByRole("button", { name: "Run", exact: true }),
		stop: host.getByRole("button", { name: "Stop", exact: true }),
		reset: host.getByRole("button", { name: "Reset", exact: true }),
		copy: host.getByRole("button", { name: "Copy", exact: true }),
		code: host.getByRole("textbox", { name: "Python code" }),
		output: host.locator(".output"),
		status: host.locator(".status"),
		spoken: host.locator(".spoken[role=status]"),
		error: host.locator(".traceback"),
	};
}

/** Replaces the code by typing, as a reader would. */
export async function type(
	page: Page,
	target: Locator,
	code: string,
): Promise<void> {
	await target.click();
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.insertText(code);
}
