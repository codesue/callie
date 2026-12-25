# Write blocks in Markdown

Mark a Python code block in Markdown, and your site turns it into one that readers can run. The file is still ordinary Markdown, so it reads well on GitHub too.

## Set up your site

First, [install Callie](../README.md#install-with-npm) in your site's folder. Then follow the steps for Astro, remark, or a site with neither.

### In Astro

Add Callie to `astro.config.mjs`:

```js
import callie from "@codesue/callie/astro";
import { defineConfig } from "astro/config";

export default defineConfig({
  integrations: [callie()],
});
```

The integration covers Markdown and MDX. It also loads Callie, but only on pages that have a block. Before Callie loads, and without JavaScript, readers see the code in Astro's own colors.

In an `.astro` file, write `<callie-py is:raw>`, so Astro leaves the braces in your Python alone.

### With remark

Add the plugin before the ones that color code:

```js
import callie from "@codesue/callie/remark";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

const processor = unified()
  .use(remarkParse)
  .use(callie)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeStringify, { allowDangerousHtml: true });
```

`allowDangerousHtml` keeps the HTML in your Markdown, which is where saved figures are. Then load Callie on the page yourself, with a `<script>` or an `import`.

If your site is in a folder, such as `/blog/` on GitHub Pages, name the folder, so saved figures load from there:

```js
.use(callie, { base: "/blog/" })
```

### Without a plugin

Load Callie on the page, and put each code block in a tag, with a blank line above and below it:

````markdown
<callie-py packages="numpy">

```python
import numpy as np
np.sqrt(16.689)
```

</callie-py>
````

Your site has to allow HTML in Markdown. Some sites leave HTML out until you change a setting.

## Mark a code block

With a plugin, write `run` after `python`:

````markdown
```python run
365 / 16.689
```
````

On the page, the block has Run under it. Other code blocks stay as they are.

[Attributes](../README.md#attributes) go after `run`. If a value has spaces, put it in quotes:

````markdown
```python run session=moons packages="numpy matplotlib"
import numpy as np
```
````

If you misspell an attribute, the build stops and says where.

## Add the output

Readers can see what a block shows before they press Run. You don't have to write that by hand. [`callie save`](command.md#save-output) runs your blocks and adds the output under each one, along with any figures:

````markdown
```python run
365 / 16.689
```

```output
21.870693271016837
```
````

To run your blocks every time you build your site, [put the command in your build script](command.md#save-output-when-you-build).

To start with only the code, so readers can guess first, write `python run hide-output`.
