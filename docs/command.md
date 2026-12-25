# The callie command

Run the blocks in a file and save what they show, or turn a Jupyter notebook into a post.

## Get the command

[Install Callie](../README.md#install-with-npm) in your project's folder. The `callie` command comes with Callie, and needs Node 22 or later. To check that the command works, ask for help:

```sh
npx @codesue/callie --help
```

`callie save` also needs Playwright, and a browser for it to open:

```sh
npm install --save-dev playwright
npx playwright install chromium
```

## Save output

Name the HTML or Markdown files that have your blocks:

```sh
npx @codesue/callie save moons.md
```

`callie save` opens a page in a browser, runs each block in order, and writes what it shows into your file. It changes nothing else, and says what it did with each block.

- Printed text and a last value go in a code block or a `<pre>`.
- A Matplotlib figure goes in a PNG next to the file. If it looks different on dark pages, there's a second one, such as `moons-figure-1-dark.png`.
- With `rich-output`, a pandas table goes in as an HTML table.

Describe each figure in its `alt` text, for readers who can't see it. The command reminds you, and keeps what you wrote the next time.

### Match your page

If your site is always light, always dark, or has its own colors, name the page your blocks are on. Then figures match that page:

```sh
npx @codesue/callie save moons.md --page http://localhost:4321/moons/
```

Without `--page`, an HTML file is its own page, and Markdown gets a blank one with Callie's default look. `--page` can also be an HTML file that your site builder wrote, such as `dist/moons/index.html`.

### Put figures somewhere else

To put new figures in another folder, add `--figures`. The command creates the folder if it isn't there:

```sh
npx @codesue/callie save src/pages/moons.md --figures public/images
```

Astro sites need that, because Astro only publishes a saved figure from `public/`. A figure in `public/` or `static/` gets an address that starts after that folder, such as `/images/moons-figure-1.png`. If your site needs another address or name, change it in your file. The command keeps the one you wrote.

### Save output when you build

To run your blocks in every build, put the command before the one that builds your site. In `package.json`, for an Astro site:

```json
{
  "scripts": {
    "build": "callie save src/pages/*.md --figures public/images && astro build"
  }
}
```

New and changed blocks get their output, and a block with an error stops the build. The computer that builds your site needs Playwright and its browser too.

### Check without changing anything

If you'd rather save output yourself, your tests can tell you when it's out of date:

```sh
npx @codesue/callie save --check posts/*.md
```

With `--check`, the command changes nothing, and exits with 1 if any output is out of date. For each block that changed, you see where it is and the first line that differs.

### What `callie save` leaves alone

- A block with an error, or one that runs for over two minutes. The command prints why and exits with 1.
- A block that asks something with `input()`, because nobody is there to answer. The command exits with 1 for that too.
- A block that runs on a server. Your code isn't sent there.
- A `<callie-py>` in the middle of a paragraph, which can't hold saved output. Put the tag on lines of its own.
- A block with `hide-output`, which starts with only its code. If that code fails, the command says so, and your build goes on.
- Output you want to keep as you wrote it, such as a random number or an error you're explaining. Add `data-keep` to it in HTML, or `keep` in Markdown:

````markdown
```output keep
0.4967
```
````

### Before you save someone else's file

`callie save` runs the file's code, so read the code first. It runs in a browser, where it can use the internet. It can also read the files in your site's folder, except hidden ones such as `.env`. The command writes only inside the folder you're in, the file's own folder, and the ones you name.

## Start from a notebook

```sh
npx @codesue/callie import moons.ipynb
```

`callie import` turns a Jupyter notebook into `moons.md`. Its code goes in blocks that share variables, with the notebook's outputs saved under them. Its figures go in a new folder, `moons-figures`. The command doesn't run your code, change the notebook, or replace a file.

The Markdown is for a site with [Callie's plugin](markdown.md#set-up-your-site). You can also get something else:

- For a whole HTML page, name one: `npx @codesue/callie import moons.ipynb moons.html`.
- For a site without the plugin, add `--tags` to get `<callie-py>` tags in the Markdown.
- For Astro, add `--figures public/images`, so Astro publishes the figures.

The command lists the packages that your code imports. The command doesn't guess: if a module doesn't come with Pyodide, it tells you, so you can add the right name to `packages`.

Some things only make sense in Jupyter:

- Lines that set up Jupyter, such as `%matplotlib inline`, are left out.
- `%pip install` turns into `packages`.
- Code that only Jupyter can run, such as `!ls`, becomes an ordinary code block.
- HTML and SVG that can run a script are cleaned or left out, and the command says so. If your site adds more to Markdown, such as Liquid or Nunjucks tags, read the file before you build.

Formulas stay as they were in Markdown, so your site needs to support math. An HTML page shows formulas on its own.

Then run `callie save` on the new file. It draws the figures in your page's colors, and finds the blocks that don't run in a browser. One that opens a file on your computer, for example, has to [load the file from your site](runtimes.md#data-files) instead.
