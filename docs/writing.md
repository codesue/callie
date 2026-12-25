# Writing

Write runnable blocks as plain Markdown, or start from a notebook. Let one command save what they show.

## Mark code blocks to run

With a plugin, a code block marked `python run` becomes a `<callie-py>`. Its attributes go after `run`:

````markdown
```python run session=moons packages="numpy matplotlib"
import numpy as np
```

```output
What the block shows
```
````

A code block marked `output` right under it is its saved output. So is a `<picture>` or an `<img>` with `slot="output"`. Other code blocks stay as they are. A misspelled attribute stops the build and says where it is.

The file is still ordinary Markdown, so it reads well on GitHub too.

### In Astro

Add Callie to `astro.config.mjs`:

```js
import callie from "@codesue/callie/astro";
import { defineConfig } from "astro/config";

export default defineConfig({
  integrations: [callie()],
});
```

That covers Markdown and MDX. It also loads Callie, but only on pages that have a block. Before Callie loads, and without JavaScript, readers see the code in Astro's own colors.

In an `.astro` file, write `<callie-py is:raw>`, so Astro leaves the braces in your Python alone.

### With remark

Add the plugin before the ones that color code, and load Callie on the page yourself:

```js
import callie from "@codesue/callie/remark";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

unified()
  .use(remarkParse)
  .use(callie)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeStringify, { allowDangerousHtml: true });
```

`allowDangerousHtml` keeps the HTML in your Markdown, which is where saved figures are.

## Get the command

The rest of this guide uses the `callie` command, which comes with Callie.

Callie isn't on npm yet. For now, build it from [the repo](https://github.com/codesue/callie). Then run `npm install` in your site's folder with the path to your copy, such as `npm install ../callie`.

## Start from a notebook

```sh
npx @codesue/callie import moons.ipynb
```

`callie import` turns a Jupyter notebook into `moons.md`. Its code goes in blocks that share variables, with the notebook's outputs saved under them. Its figures go in a new folder, `moons-figures`. The command doesn't run your code, change the notebook, or replace a file.

- To get a whole HTML page instead, name one: `npx @codesue/callie import moons.ipynb moons.html`.
- If your site doesn't have Callie's plugin, add `--tags` to get `<callie-py>` tags in the Markdown.
- In Astro, add `--figures public/images`, so Astro publishes the figures.

The command lists the packages that your code imports. It doesn't guess: if a module doesn't come with Pyodide, it tells you, so you can add the right name to `packages`.

Some code only makes sense in Jupyter:

- Lines that set it up, such as `%matplotlib inline`, are left out.
- `%pip install` turns into `packages`.
- Code that only Jupyter can run, such as `!ls`, becomes an ordinary code block.

Then run `callie save` on the new file. It finds the blocks that don't run in a browser, such as one that opens a file on your computer. It also draws the figures in your page's colors.

## Save output

```sh
npx @codesue/callie save moons.md
```

`callie save` opens a page in a browser, runs each block in order, and writes what it shows into your file. It works on HTML and Markdown, and changes nothing else in the file.

- Printed text and a last value go in a code block or a `<pre>`.
- A Matplotlib figure goes in a PNG next to the file. If it looks different on dark pages, there's a second one, such as `moons-figure-1-dark.png`.
- With `rich-output`, a pandas table goes in as an HTML table.

Describe each figure in its `alt` text, for readers who can't see it. The command reminds you, and keeps what you wrote the next time.

### Before the first time

The command needs Playwright and a browser for it to open:

```sh
npm install --save-dev playwright
npx playwright install chromium
```

### Match your page

Name the page your blocks are on, and figures get its colors:

```sh
npx @codesue/callie save moons.md --page http://localhost:4321/moons/
```

Without `--page`, an HTML file is its own page, and Markdown gets a blank one with Callie's default look. `--page` can also be an HTML file that your site builder wrote, such as `dist/moons/index.html`.

Figures are saved next to the file. To put new ones somewhere else, add `--figures` and a folder:

```sh
npx @codesue/callie save src/pages/moons.md --figures public/images
```

Astro sites need that, because Astro only publishes a saved figure from `public/`. A figure in `public/` or `static/` gets an address that starts after that folder, such as `/images/moons-figure-1.png`. If your site needs another address or name, change it in your file. The command keeps using it.

### Keep it up to date

With `--check`, the command changes nothing. It exits with 1 if any output is out of date, so your tests can run it:

```sh
npx @codesue/callie save --check posts/*.md
```

For each block that changed, you see where it is and the first line that differs.

### What it leaves alone

- A block with an error, or one that runs for over two minutes. The command prints why and exits with 1.
- A block that runs on a server. Your code isn't sent there.
- A `<callie-py>` in the middle of a paragraph, which can't hold saved output. Put the tag on lines of its own.
- A block that asks something with `input()`, because nobody is there to answer.
- A block with `hide-output`, which starts with only its code.
- Output you want to keep as you wrote it, such as a random number or an error you're explaining. Add `data-keep` to it in HTML, or `keep` in Markdown:

````markdown
```output keep
0.4967
```
````
