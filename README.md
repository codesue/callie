# Callie

Runnable Python code blocks for any web page.

The best way to understand code is to change it and see what happens. Most pages make that hard. We copy the example, set up Python somewhere else, and lose our place.

With Callie, we stay on the page. Press Run, change a number, and run it again. You can try it on the [project page](https://codesue.github.io/callie/).

![A loop over Jupiter's moons, with a copy icon in its corner, a plum line that says Run under it, and its output](docs/images/block.png)

- The code runs in the reader's browser, so they have nothing to install and you have no server to set up. If you'd rather use one, a block can run on Jupyter or Binder, and it asks before any code leaves the browser.
- Callie's script is 13 KB gzipped. Python is a 6 MB download, and it waits until someone presses Run.
- Blocks are ordinary HTML first, so a post still reads well without JavaScript.

## Install

Callie isn't on npm yet. For now, build it from this repo with Node 24 or later:

```sh
npm ci
npm run build
```

Copy the `dist/` folder next to your page as `callie/`. Keep its files together, because `callie.js` loads the others when it needs them. Here's a whole page to start from:

```html
<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Moons</title>
<script type="module" src="callie/callie.js"></script>

<callie-py>
  days = 16.689
  print(f"Callisto goes around {365 / days:.0f} times a year")
</callie-py>
```

Browsers don't load scripts like this one on a page you open as a file, so you'd see only the code. Start a server in the page's folder, then open <http://localhost:8000>:

```sh
python3 -m http.server
```

Once a version is out, you can load it from a CDN instead, or install it with `npm install @codesue/callie` and import it. Use the whole CDN address, because the rest of Callie loads from the same folder:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@codesue/callie@0.1/dist/callie.js"></script>
```

```js
import "@codesue/callie";
```

Callie needs a browser from about mid-2024 or later. Its tests run in Chromium, Firefox, and WebKit.

## Usage

Put your code in a tag, and list the packages it needs:

```html
<callie-py packages="numpy">
  import numpy as np

  moons = np.array([1.769, 3.551, 7.155, 16.689])
  moons / moons[0]
</callie-py>
```

Indent the code to match your HTML. Callie takes that indentation back out. HTML reads a `<` right before a letter as a tag, so write that one as `&lt;`.

A block shows what the code prints, the value of its last line, Matplotlib figures, and errors. `display()` shows a value sooner. Figures match the block's colors, in light and dark. Shift+Enter runs it too, and Stop works even on an infinite loop.

### In Markdown

With Callie's plugin for Astro or remark, add `run` to a code block. The [writing guide](docs/writing.md#mark-code-blocks-to-run) has the setup.

````markdown
```python run packages=numpy
import numpy as np
np.sqrt(16.689)
```
````

Anywhere else, put the code block in a tag, with a blank line above and below it:

````markdown
<callie-py>

```python
365 / 16.689
```

</callie-py>
````

Markdown turns that into `<pre><code>`, which keeps its line breaks before Callie loads, or without JavaScript. In HTML, you can write those tags yourself to get the same thing.

### Save the output

Readers see saved output before they run anything, and without JavaScript. One command runs your blocks and writes it into the file, HTML or Markdown:

```sh
npx @codesue/callie save moons.html
```

With `--check`, it changes nothing, and fails if any output is out of date. The [writing guide](docs/writing.md) has the details.

To start from a Jupyter notebook, run `npx @codesue/callie import moons.ipynb`. It writes `moons.md`, with the notebook's outputs saved.

You can also write saved output yourself. Text goes in a `<pre>`:

```html
<callie-py>
  print("hello")
  <pre slot="output"><samp>hello</samp></pre>
</callie-py>
```

A figure goes in an `<img slot="output">`. Its `alt` text also describes the figure that the code draws. To save one version for light pages and one for dark, use a `<picture>`:

```html
<picture slot="output">
  <source srcset="moons-dark.png" media="(prefers-color-scheme: dark)">
  <img src="moons.png" alt="Four waves, one for each moon">
</picture>
```

The block shows the version that goes with its own theme, even when the page has a theme switch.

### Share variables

Each block starts fresh every time it runs. To share variables between blocks, give them the same `session`:

```html
<callie-py session="moons">days = 16.689</callie-py>
<callie-py session="moons">365 / days</callie-py>
```

A button above the first runs them all in order, and stops at the first error.

### Attributes

| Attribute | What it does |
| --- | --- |
| `packages` | What to install before the first run: names, versions such as `numpy>=2`, or wheel addresses |
| `session` | Shares variables with other blocks that have the same name |
| `label` | Names the block for screen readers |
| `figure-alt` | Describes a figure. For several, put a vertical bar between them. |
| `readonly` | Lets readers run the code but not edit it |
| `hide-output` | Starts with only the code, so readers can guess before they press Run |
| `rich-output` | Shows a last value's HTML, such as a pandas table, in a frame that can't run scripts |
| `theme` | `light` or `dark`. Without it, the block follows the page. |
| `bare` | Leaves out the default look, so you can bring your own |
| `runtime`, `binder`, `binder-url`, `jupyter-url`, `pyodide-src` | Where the code runs. See the [runtimes guide](docs/runtimes.md). |

### From JavaScript

A block has `run()`, `stop()`, `reset()`, and `copy()` methods. Its `code` property holds the code, and `state` is `idle`, `loading`, `queued`, or `running`. A `callie-state` event says when the state changes.

### Guides

- [Writing](docs/writing.md): use plain code blocks in Markdown or Astro, start from a notebook, and keep saved output up to date.
- [Theming](docs/theming.md): change a color or two, or start from scratch.
- [Runtimes](docs/runtimes.md): add packages, or run the code on a Jupyter or Binder server.
- [Moving from io-repl](docs/moving-from-io-repl.md): what to rename, if you used Callie's predecessor.
- [Decisions](docs/decisions.md): why it works the way it does.

## Limits

- Code in the browser can't open sockets, start threads or subprocesses, or use a package that has no WebAssembly build. When a package won't install for that reason, the block says so.
- On most sites, Stop restarts Python, so every block loses its variables. The [runtimes guide](docs/runtimes.md#stopping-code) says how to keep them.
- PyTorch has no official build for browsers. Run it [on a server](docs/runtimes.md#on-a-server).
- `input()` needs a recent browser, or some setup. The [runtimes guide](docs/runtimes.md#questions-from-input) has the versions.
- `asyncio.run()` works outside of functions, but not inside them, where the block says to use `await`.

## Contributing

I'm not accepting pull requests for this project. It intentionally has no license, so I can't take in outside code. If you've found a bug or have an idea, please open an issue instead.

## Copyright

Copyright © 2026 Suzen Fylke. All rights reserved.

This project intentionally does not have a license. The code is public so you can read it, but I haven't given permission to copy, change, or redistribute it.
