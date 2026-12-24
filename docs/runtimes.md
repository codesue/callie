# Runtimes

A block's Python runs in one of three places. The first is the default, and the other two are for code that a browser can't run.

| Where | Set it with | Good for |
| --- | --- | --- |
| The reader's browser | Nothing | Most code. It works on any static site, and Callie never sends the code anywhere. |
| A Jupyter server | `jupyter-url` | Your own server, for a class or a team |
| A Binder server | `binder` | Packages that need regular Python, such as full PyTorch, with nothing to host |

Set an attribute on one block, or set it for the whole page with a `<meta>` tag whose name starts with `callie-`:

```html
<meta name="callie-binder" content="OWNER/REPO/REF">
```

A block's own attribute wins. `runtime="pyodide"` brings one block back to the browser. Blocks that run in the same place share one Python, and each keeps its own variables unless it has a `session`.

## In the browser

Callie uses [Pyodide](https://pyodide.org) 314.0.8, which is Python 3.14.2 compiled to WebAssembly. The first Run downloads it from jsDelivr, 6.2 MB, and shows the progress. All of a page's blocks share it, and the browser keeps it for later visits.

### What the code can reach

Python here can do what a script on your page can do. It can ask other sites for data, if they allow it, and it can ask your own site for pages as the reader, with their cookies. Readers run code that they can see, but they may paste code from somewhere else. If your site has accounts, put runnable pages on a separate address that doesn't share its cookies.

### Packages

List what the code imports in `packages`, with spaces or commas between:

```html
<callie-py packages="numpy pandas>=2.2 https://example.com/moons-1.0-py3-none-any.whl">
```

These work:

- Packages that come with Pyodide, such as NumPy, pandas, Matplotlib, and scikit-learn
- Pure Python packages from PyPI
- PyPI packages with a WebAssembly wheel for this Python
- Any of those as a wheel's address, which can be relative to the page. Another site has to allow it with a CORS header.

Callie installs only what's listed, plus what those packages need. When a package can't run in a browser, the block says so instead of failing at the import.

### PyTorch, as an experiment

There's no official PyTorch for browsers. Callie works with [an unofficial build](https://github.com/mmtftr/pyodide-pytorch) of PyTorch 2.13.0:

| | |
| --- | --- |
| Wheel | [`torch-2.13.0+pyodide314.0.2.r7-cp314-cp314-pyemscripten_2026_0_wasm32.whl`](https://github.com/mmtftr/pyodide-pytorch/releases/tag/torch-2.13.0-pyodide-314.0.2-r7) |
| SHA-256 | `074e99919ddc271a0e955c90dac57a0aab5569db5bcf3ae0941b75e11b8a5e69` |
| Download | 27 MB for the wheel and 20 MB for the packages it needs, on top of Python |
| First run | 21 seconds in one test on a fast connection |

Our tests train a small linear regression with it, and the losses, weight, and bias match regular CPU PyTorch to five decimal places. That's the evidence so far, so test your own code before you rely on it.

It doesn't have `torch.compile`, GPUs, more than one thread, or data loader workers.

GitHub doesn't let other sites read its downloads, so host the wheel yourself. Then list its address:

```html
<callie-py packages="wheels/torch-2.13.0+pyodide314.0.2.r7-cp314-cp314-pyemscripten_2026_0_wasm32.whl">
```

In this repo, `npm run site` downloads the wheel, checks it, and puts it in `_site/wheels/`.

We also tried [torchnative](https://pypi.org/project/torchnative/) 0.1.0b12 from PyPI. It imports, but `mse_loss` raises `NotImplementedError`.

### Your own copy of Pyodide

To avoid the CDN, host [a Pyodide release](https://github.com/pyodide/pyodide/releases) and point to its folder. Use version 314.0.8, which is the one Callie is tested with:

```html
<meta name="callie-pyodide-src" content="/pyodide/">
```

### Stopping code

Stop works on any code, even a loop that never ends. Usually it ends Python and starts a new one, so every block loses its variables, and Callie says so.

If your pages are [cross-origin isolated](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated), Stop interrupts the code instead, as Ctrl+C does, and variables stay. That takes two headers, which some hosts can't set:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

### Content security policy

With your own copy of Pyodide, this is enough:

```http
Content-Security-Policy: script-src 'self' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'self'; img-src 'self' data:
```

Figures need `data:` images. For the CDN and PyPI, also allow `https://cdn.jsdelivr.net` in `script-src` and `connect-src`, and `https://pypi.org` and `https://files.pythonhosted.org` in `connect-src`.

## On a server

A block that runs on a server says where above the code. The first Run on a page asks before it sends anything:

> Running this sends the code to mybinder.org, outside your browser. Don't add anything private to it.

If the server is slow, full, or gone, the block says so in plain words and keeps showing the saved output. So always save an output in these blocks.

Packages come from the server, so `packages` does nothing here.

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

A server like this runs any code it's sent. Put it behind a login, and don't run it on a machine that holds anything private.

### Binder

[Binder](https://mybinder.org) builds a public repo's environment and starts a free, temporary server from it:

```html
<callie-py binder="OWNER/REPO/REF">
```

Put a tag or a commit in place of `REF`, so the environment doesn't change under your page. Without one, it's the default branch. For a GitLab repo, start with `gl/` and write the slash in its name as `%2F`. For another BinderHub, add `binder-url`.

The first start after a change builds the environment, which can take several minutes. After that, starts are much faster. In our one live test, `binder-examples/requirements` on mybinder.org took 24 seconds from Run to output. Servers have at least 1 GB of memory and at most 2 GB, and stop after about 10 minutes without use.

### This repo's Binder environment

[`binder/`](../binder/) has regular CPU PyTorch 2.16.0, NumPy, and Matplotlib on Python 3.13. In our tests, a small training run and a figure peaked at 381 MB of memory.

Binder can only build public repos, so this hasn't run on Binder yet. The same package versions have been tested on a local Jupyter server. Once the repo is public, test it like this:

1. Start the development server:

   ```sh
   npm run dev
   ```

2. Open <http://localhost:4173/binder.html>.
3. Press Run, then agree. The first build can take 10 minutes or more. If it passes 15, Callie gives up waiting, but Binder keeps building, so press Run again.
4. Check that the output says `2.16.0+cpu` and shows a loss near zero.
5. Press Run again, which should take under a second.

## Add another runtime

A runtime is a class with one `run` method. [`src/runtimes/types.ts`](../src/runtimes/types.ts) describes it: a runtime gets the code, reports events such as text, figures, and errors, and says how the run ended. Both of Callie's use [`src/python/runner.py`](../src/python/runner.py), which turns code into those events in any Python, so output looks the same everywhere.
