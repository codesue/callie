// The block reads every example the way the command and the plugin do.

import type { Page } from "@playwright/test";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Output } from "../../src/cli/source.ts";
import type { CalliePy } from "../../src/element.ts";
import type { Node } from "../../src/plugins/blocks.ts";
import callieRemark from "../../src/plugins/remark.ts";
import { type Example, HTML, MARKDOWN, render } from "../format.ts";
import { expect, open, test } from "./helpers.ts";

function plugin(markdown: string): string {
	const tree = fromMarkdown(markdown) as Node;
	callieRemark()(tree, {
		fail(message) {
			throw new Error(message);
		},
	});
	return render(tree);
}

/** Opens a page with each example in it, and says what each block has and shows. */
async function read(page: Page, sources: string[]) {
	await open(page, sources.map((html) => `<div>${html}</div>`).join("\n"));
	return page.locator("callie-py").evaluateAll((blocks) =>
		blocks.map((block) => {
			const output = block.shadowRoot?.querySelector("[part~=output]");
			const saved = [...(output?.children ?? [])].map((item): Output => {
				if (!(item instanceof HTMLSlotElement))
					return { kind: "text", text: item.textContent ?? "" };
				const [own] = item.assignedElements();
				const image = own?.matches("img") ? own : own?.querySelector("img");
				if (!image) return { kind: "html", html: own?.innerHTML ?? "" };
				const dark = own?.querySelector("source")?.getAttribute("srcset");
				return {
					kind: "figure",
					light: image.getAttribute("src") ?? "",
					dark: dark ?? undefined,
					alt: image.getAttribute("alt") ?? "",
				};
			});
			return { code: (block as CalliePy).code, saved };
		}),
	);
}

const expected = (examples: Example[]) =>
	examples.map(({ code, saved = [] }) => ({ code, saved }));

test("reads code and saved output from HTML", async ({ page }) => {
	const examples = Object.values(HTML);
	expect(
		await read(
			page,
			examples.map(({ source }) => source),
		),
	).toEqual(expected(examples));
});

test("reads code and saved output from what the plugin makes", async ({
	page,
}) => {
	const examples = Object.values(MARKDOWN);
	expect(
		await read(
			page,
			examples.map(({ source }) => plugin(source)),
		),
	).toEqual(expected(examples));
});
