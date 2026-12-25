# Callie

Runnable Python code blocks for any web page.

Callie is a web component that makes the Python code blocks on a page runnable. Someone reading a post presses Run, edits the code, and runs it again without leaving the page. I made it to replace io-repl, my first try at the same idea.

![A block with a loop over Jupiter's moons, and a Run button that fills the line between the code and its saved output](docs/images/block.png)

- The code and its saved output are ordinary HTML, so a post still reads well without JavaScript, or if Python never loads.
- Callie's own script is 10 KB gzipped. Python is a 6 MB download that starts only when someone presses Run.
- Python runs in the reader's browser by default. A block can also use a Jupyter or Binder server, and says so before any code leaves the browser.

## Install

Callie isn't on npm yet. For now, build it from this repo with Node 24 or later:

```sh
npm ci
npm run build
```

Copy the `dist/` folder to your site, as `callie/` for example, and load the script from there. Keep the files together, because `callie.js` loads the others when it needs them:

```html
<script type="module" src="/callie/callie.js"></script>
```

Once a version is out, you can load it from a CDN instead, or add it to a project with a bundler:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@codesue/callie@0.1/dist/callie.js"></script>
```

```sh
npm install @codesue/callie
```

```js
import "@codesue/callie";
```

Callie needs a browser from about mid-2024 or later. Its tests run in Chromium, Firefox, and WebKit.

## Usage

Wrap a code block in `<callie-py>`:

```html
<callie-py packages="numpy">
  <pre><code>import numpy as np

moons = np.array([1.769, 3.551, 7.155, 16.689])
moons / moons[0]</code></pre>
</callie-py>
```

Run shows what the code prints, the value of its last line, figures from Matplotlib, and errors, with tracebacks cut down to the reader's own code. Shift+Enter runs it too. Reset brings back your code, and Stop works even on an infinite loop.

In Markdown, leave a blank line inside the tags and use a fenced code block.

### Save the output

Put the output you expect in the page, and readers see it before they run anything. Text goes in a `<pre>`, and a figure in an `<img>`. Callie uses the image's `alt` text for the figure that the code draws:

```html
<callie-py>
  <pre><code>print("hello")</code></pre>
  <pre slot="output"><samp>hello</samp></pre>
</callie-py>
```

### Share variables

Each block has its own variables, and starts fresh every time it runs. To let blocks share, give them the same `session`. The page says which blocks share.

```html
<callie-py session="moons"><pre><code>days = 16.689</code></pre></callie-py>
<callie-py session="moons"><pre><code>365 / days</code></pre></callie-py>
```

### Attributes

| Attribute | What it does |
| --- | --- |
| `packages` | What to install before the first run: names, versions such as `numpy>=2`, or wheel addresses |
| `session` | Shares variables with other blocks that have the same name |
| `label` | Names the block for screen readers |
| `figure-alt` | Describes a figure. For several, put a vertical bar between them. |
| `readonly` | Lets readers run the code but not edit it |
| `rich-output` | Shows a last value's HTML, such as a pandas table, in a frame that can't run scripts |
| `theme` | `light` or `dark`. Without it, the block follows the page. |
| `bare` | Leaves out the default look, so you can bring your own |
| `runtime`, `binder`, `binder-url`, `jupyter-url`, `pyodide-src` | Where the code runs. See the [runtimes guide](docs/runtimes.md). |

### From JavaScript

A block has `run()`, `stop()`, `reset()`, and `copy()` methods, a `code` property, and a `state` property, which is `idle`, `loading`, `queued`, or `running`. It sends a `callie-state` event when its state changes.

### Guides

- [Theming](docs/theming.md): change values, restyle parts, or start from nothing
- [Runtimes](docs/runtimes.md): packages, PyTorch, Jupyter, Binder, and security policies
- [Moving from io-repl](docs/moving-from-io-repl.md)
- [Decisions](docs/decisions.md): why it works the way it does, and what else was possible

## Limits

- Code in the browser can't open sockets, start threads or subprocesses, or use a package that has no WebAssembly build. The block says so when that's the reason a package won't install.
- Without two extra headers, stopping code also ends every block's variables. The [runtimes guide](docs/runtimes.md#stopping-code) explains why.
- PyTorch in the browser is an experiment with an unofficial build. For anything serious, use a server.
- `input()` doesn't work. `asyncio.run()` works outside of functions, but not inside them, where the block says to use `await`.

## Contributing

I'm not accepting pull requests for this project. It intentionally has no license, so I can't take in outside code. If you've found a bug or have an idea, please open an issue instead.

## Copyright

Copyright © 2026 Suzen Fylke. All rights reserved.

This project intentionally does not have a license. The code is public so you can read it, but I haven't given permission to copy, change, or redistribute it.
