# Runtimes

A block runs its Python in the reader's browser. For code that a browser can't run, use a server instead.

| Where | Attribute | Good for |
| --- | --- | --- |
| The reader's browser | None | Most code. It works on any static site, and Callie never sends the code anywhere. |
| A Jupyter server | `jupyter-url` | Your own server, for a class or a team |
| A Binder server | `binder` | Packages that need regular Python, such as PyTorch, with nothing to host |

Set the attribute on one block. For every block on a page, use a `<meta>` tag with `callie-` before the attribute's name:

```html
<meta name="callie-binder" content="OWNER/REPO/REF">
```

A block's own attribute wins. `runtime="pyodide"` brings one block back to the browser. Blocks that run in the same place share one Python, and each keeps its own variables unless it has a `session`.

## In the browser

Callie uses [Pyodide](https://pyodide.org) 314.0.8, which is Python 3.14.2 compiled to WebAssembly. The first Run downloads 6.2 MB from jsDelivr and shows how far along the download is. Every block on the page shares that copy, and the browser keeps it for later visits.

### What the code can reach

Python here can do most of what a script on your page can do. The code can ask your own site for pages with the reader's cookies, and other sites for data if they allow it. It can also read and change what your site keeps in the browser's databases and caches.

The code might not be yours. Readers can paste in code from somewhere else, and a package can run code of its own. If your site has accounts, put runnable pages on a separate address that doesn't share its cookies.

### Packages

List what the code imports in `packages`, separated by spaces or commas:

```html
<callie-py packages="numpy pandas>=2.2 https://example.com/moons-1.0-py3-none-any.whl">
```

These work:

- Packages that come with Pyodide, such as NumPy, pandas, Matplotlib, and scikit-learn
- Pure Python packages from PyPI
- PyPI packages with a WebAssembly wheel for this Python
- The address of a wheel, on your site or on one that allows it with a CORS header

Callie installs only what you list and what those packages need. When a package can't run in a browser, the block says so instead of failing at the import.

For a package from PyPI, name its version, such as `packages="emoji==2.14.1"`. Otherwise readers get the newest one, and your page can change without you. Packages that come with Pyodide have one version each, so leave theirs out.

### Data files

The code can't open files on your computer or your reader's. Put the file on your site, and load it by its whole address with `open_url`:

```python
import pandas as pd
from pyodide.http import open_url

moons = pd.read_csv(open_url("https://www.example.com/moons.csv"))
```

If the file is on another site, that site has to allow it with a CORS header. An address given straight to `pd.read_csv` fails, because Python in a browser can't open its own connections. A few rows of data can go in the code itself.

### PyTorch

PyTorch has no official build for browsers, so run it [on a server](#on-a-server). This repo's [Binder environment](../binder/README.md) has PyTorch.

I also got an unofficial build to train a small model in a browser. [The write-up](../experiments/pytorch/README.md) says how I did that, and what doesn't work.

### Your own copy of Pyodide

To avoid the CDN, host [a Pyodide release](https://github.com/pyodide/pyodide/releases) and point to its folder. Use version 314.0.8, because that's the one I test with. Your server has to send `.wasm` files as `application/wasm`, as most do:

```html
<meta name="callie-pyodide-src" content="/pyodide/">
```

### Stopping code

Stop works on any code, even a loop that never ends. On most sites it restarts Python, so every block loses its variables, and Callie says so.

If your pages are [cross-origin isolated](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated), Stop interrupts the code instead, as Ctrl+C does, and variables stay. That takes two headers, which some hosts can't set:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Some code can't be interrupted, such as a long `time.sleep`. Callie gives it 1.5 seconds, then restarts Python.

### Questions from `input()`

When code calls `input()` or `getpass.getpass()`, the question shows in the output with a field beside it. Stop works while a question waits, and variables stay.

Python has to wait for the answer, and only some browsers can make it wait:

- Chrome and Edge 137, Firefox 153, Safari 27, and later versions, on any page
- Older browsers, on pages that send the two headers above

Anywhere else, the block says that `input()` can't ask questions in that browser, and keeps the saved output below. Write that output by hand, because `callie save` can't answer questions.

On a server, `input()` works in every browser. The answer goes to the server, and the block says so while it asks.

### Content security policy

With your own copy of Pyodide, this policy is enough:

```http
Content-Security-Policy: script-src 'self' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'self'; img-src 'self' data:
```

Figures need `data:` images. For the CDN and PyPI, also allow `https://cdn.jsdelivr.net` in `script-src` and `connect-src`, and `https://pypi.org` and `https://files.pythonhosted.org` in `connect-src`.

## On a server

A block on a server says where it runs, above the code. The first Run on a page asks before it sends anything:

> Running this sends the code to mybinder.org, outside your browser. Don't add anything private to it.

If the server is slow, full, or gone, the block says so and keeps showing the saved output. Always save an output in a block that uses a server.

A server has its own packages, so `packages` does nothing here.

### Jupyter

```html
<callie-py jupyter-url="https://jupyter.example.com/">
```

The server has to accept your page's origin. In its `jupyter_server_config.py`:

```python
c.ServerApp.allow_origin = "https://www.example.com"
```

**Never put a token in a page.** Anyone who can read the page could run code on your server. When a server needs a token, the block asks the reader for theirs and keeps it in memory until the page closes. It refuses to run if `jupyter-url` has a token or password in it.

Each page gets its own kernel, and Callie shuts it down when the page closes. If the server shuts it down first, the next Run starts a new one, and the blocks say their variables are gone.

A Jupyter server runs any code that it gets. Put yours behind a login, on a machine that holds nothing private.

### Binder

[Binder](https://mybinder.org) builds a public repo's environment and starts a free, temporary server from it:

```html
<callie-py binder="OWNER/REPO/REF">
```

Use a tag or a commit for `REF`, so the environment doesn't change after you publish. If you leave it out, Binder uses the default branch. For a GitLab repo, start with `gl/` and write the slash in its name as `%2F`. For another BinderHub, add `binder-url`.

The first start after a change builds the environment, which takes minutes. After that, starts are faster: `binder-examples/requirements` on mybinder.org, which was already built, took 24 seconds from Run to output. Servers have at least 1 GB of memory and at most 2 GB, and stop after about 10 minutes without use.
