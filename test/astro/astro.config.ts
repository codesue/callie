import { unified } from "@astrojs/markdown-remark";
import { satteri } from "@astrojs/markdown-satteri";
import mdx from "@astrojs/mdx";
import callie from "@codesue/callie/astro";
import { defineConfig } from "astro/config";

// Astro has two ways to read Markdown, and Callie has to work with both.
const processor = process.env.PROCESSOR === "remark" ? unified() : satteri();

export default defineConfig({
	// Like a project's site on GitHub Pages, which isn't at the top of its host.
	base: "/moons",
	markdown: { processor },
	integrations: [callie(), mdx()],
});
