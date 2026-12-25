# Writing

Readers see a block's saved output before they run anything, and without JavaScript. One command writes it for you.

## Save output

```sh
npx callie save moons.md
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

Callie isn't on npm yet. For now, build it from [the repo](https://github.com/codesue/callie) and run `npm install` with the path to your copy, such as `npm install ../callie`.

### Match your page

Name the page your blocks are on, and figures get its colors:

```sh
npx callie save moons.md --page http://localhost:4321/moons/
```

Without `--page`, an HTML file is its own page, and Markdown gets a blank one with Callie's default look. `--page` can also be an HTML file that your site builder wrote.

Figures are saved next to the file. To put new ones somewhere else, add `--figures` and a folder:

```sh
npx callie save src/pages/moons.md --figures public/images
```

A figure in `public/` or `static/` gets an address that starts after that folder, such as `/images/moons-figure-1.png`. If your site needs another address or name, change it in your file. The command keeps using it.

### Keep it up to date

With `--check`, the command changes nothing. It exits with 1 if any output is out of date, so your tests can run it:

```sh
npx callie save --check posts/*.md
```

It prints where each block is and the first line that differs.

### What it leaves alone

- A block with an error, or one that runs for over two minutes. The command prints why and exits with 1.
- A block that runs on a server. Your code isn't sent there.
- Output you want to keep as you wrote it, such as a random number or an error you're explaining. Add `data-keep` to it in HTML, or `keep` in Markdown:

````markdown
```output keep
0.4967
```
````
