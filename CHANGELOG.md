# Changelog

All notable changes to Callie are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

The first version of Callie, a tag that makes the Python on a web page runnable. It replaces io-repl, and [a guide](https://github.com/codesue/callie/blob/main/docs/moving-from-io-repl.md) says what to rename.

### Added

- `<callie-py>` makes the Python in it runnable, with Run, Stop, Reset, and Copy. Readers can change the code, unless the block is `readonly`.
- Python runs in the reader's browser with Pyodide 314.0.8. The first Run downloads Python, and shows how far along the download is.
- The code and its saved output are ordinary HTML, so they're there without JavaScript. With `hide-output`, a block starts with only its code.
- Blocks can use Pyodide's packages, packages from PyPI that work in a browser, and wheels by address. A block says so when a package can't run there.
- With the Astro integration or the remark plugin, a Markdown code block marked `python run` becomes a block.
- `callie save` runs the blocks in an HTML or Markdown file and writes what they show into it. It can run in each build of your site. With `--check`, it fails if any output is out of date.
- `callie import` turns a Jupyter notebook into Markdown or an HTML page, with its outputs saved. The import doesn't run the notebook, and takes out HTML that could run a script.
- Matplotlib figures show with the author's description, in the block's own colors. An author can save a light and a dark version.
- `display()` shows a value before the code ends, as it does in Jupyter.
- `input()` and `getpass()` ask the reader in the output. In a browser that can't wait for an answer, the block says so.
- Tracebacks show only the reader's own code.
- Blocks with the same `session` share variables, and say so. A button above the first runs them all in order.
- `jupyter-url` and `binder` run a block on a Jupyter or Binder server. The block says where, and asks before it sends any code.
- Every color, font, size, and radius is a property, `bare` leaves out the default look, and `bartleby.css` follows a Bartleby page's accent and theme.
