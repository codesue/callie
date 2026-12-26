# Callie

Runnable Python code blocks for any web page.

The best way to understand code is to change it and see what happens. Most pages make that hard. You copy the example, set up Python somewhere else, and lose your place.

With Callie, you stay on the page. Press Run, change a number, and press Run again. You can try Callie on the [project page](https://codesue.github.io/callie/).

![A loop over Jupiter's moons, with a copy icon in its corner, a plum line that says Run under it, and its output](docs/images/block.png)

- The code runs in your reader's browser, so there's no Python to install and no server to set up. For code that a browser can't run, there's Jupyter and Binder. A block asks before it sends any code to a server.
- Callie's script is 15 KB gzipped. Python is a 6 MB download, and it waits until someone presses Run.
- The code and its saved output are ordinary HTML, so they're there without JavaScript.

## Install

### Make a page

Save this page as `index.html`, in a folder of its own:

```html
<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Moons</title>
<script type="module" src="https://cdn.jsdelivr.net/npm/@codesue/callie@0.1.0/dist/callie.js"></script>

<callie-py>
  days = 16.689
  print(f"Callisto goes around {365 / days:.0f} times a year")
</callie-py>
```

Then start a server in that folder, because browsers don't run a page like this one when it's open as a file:

```sh
python3 -m http.server
```

Open <http://localhost:8000> and press Run. The first time, Python takes a few seconds to download. Then the block says `Callisto goes around 22 times a year`.

To serve Callie yourself instead, copy the npm package's `dist/` folder to your site and load `callie.js` from there. Keep its files together, because `callie.js` loads the others when it needs them.

### Install with npm

If your site has a build step, install Callie in its folder:

```sh
npm install @codesue/callie
```

Then import it in a script that runs on the page. In Astro, [the integration](docs/markdown.md#in-astro) does that for you.

```js
import "@codesue/callie";
```

### Before you publish

- Callie needs a browser from about mid-2024 or later. Its tests run in Chromium, Firefox, and WebKit, and a shorter one runs in Safari on a Mac.
- Python in a block can do most of what a script on your page can. If your site has accounts, read [what the code can reach](docs/runtimes.md#what-the-code-can-reach) first.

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

A block shows what the code prints, the value of its last line, Matplotlib figures, and errors. To show a value from any other line, use `print()` or `display()`. Figures match the block's colors, in light and dark.

Readers can change any of the code, then press Run or Shift+Enter. Stop works even on an infinite loop, and Reset puts your code back. To let readers run the code but not change it, add `readonly`.

Before Callie loads, or without JavaScript, code in a plain tag runs together on one line. To keep its lines, put it in a `<pre><code>`:

```html
<callie-py>
  <pre><code>days = 16.689
365 / days</code></pre>
</callie-py>
```

### In Markdown

With Callie's plugin for Astro or remark, add `run` to a code block:

````markdown
```python run packages=numpy
import numpy as np
np.sqrt(16.689)
```
````

[Write blocks in Markdown](docs/markdown.md) has the setup, and says what to do without a plugin.

### Save the output

Readers see saved output before they run anything, and without JavaScript. One command runs the blocks in an HTML or Markdown file, and writes what they show into it:

```sh
npx @codesue/callie save index.html
```

`callie save` needs a browser of its own, so [set up the command](docs/command.md#get-the-command) first. Then you can also [save output when you build your site](docs/command.md#save-output-when-you-build), or [start from a Jupyter notebook](docs/command.md#start-from-a-notebook).

You can write saved output yourself, too. Text goes in a `<pre>`:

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

A button above the first block runs all of them in order, and stops at the first error.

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

`run()` resolves with what happened:

```js
const { result, outputs, problems } = await document.querySelector("callie-py").run();
```

- `result` is `done`, `failed`, `stopped`, or `skipped`. A run is skipped when a reader doesn't want to use its server.
- `outputs` lists what the code showed, in order. Each one's `kind` is `text`, `figure`, or `html`.
- `problems` lists what went wrong. Each has a `kind`, such as `error`, and a `message` you can show.

`host` names the server that a block runs on. It's undefined for Python in the browser.

### Guides

- [Write blocks in Markdown](docs/markdown.md): use plain code blocks in Astro, or with remark.
- [The callie command](docs/command.md): save output and keep it up to date, or start from a notebook.
- [Theming](docs/theming.md): change a color or two, or start from scratch.
- [Runtimes](docs/runtimes.md): add packages, load data, or run the code on a Jupyter or Binder server.
- [Moving from io-repl](docs/moving-from-io-repl.md): what to rename, if you used Callie's predecessor.
- [Decisions](docs/decisions.md): why Callie works the way it does.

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
