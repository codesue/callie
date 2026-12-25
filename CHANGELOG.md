# Changelog

All notable changes to Callie are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

The first version of Callie, the successor to io-repl.

### Added

- `<callie-py>` makes the Python in it runnable, with Run, Stop, Reset, and Copy. Put your code straight in the tag, or use a Markdown code block.
- The code and its saved output are ordinary HTML, so they're there without JavaScript.
- Python runs in the reader's browser with Pyodide 314.0.8. It downloads on the first Run, and shows how far along it is.
- Blocks can use Pyodide's packages, packages from PyPI that work in a browser, and wheels by address. A block says so when a package can't run there.
- With the Astro integration or the remark plugin, a Markdown code block marked `python run` becomes a block.
- `callie save` runs the blocks in an HTML or Markdown file and writes what they show into it. With `--check`, it fails if any output is out of date.
- `callie import` turns a Jupyter notebook into Markdown or an HTML page, with its outputs saved.
- `display()` shows a value before the code ends, as it does in Jupyter.
- Matplotlib figures show with the author's description, in the block's own colors. An author can save a light and a dark version.
- Tracebacks show only the reader's own code.
- Blocks with the same `session` share variables, and say so. The first one has a button that runs them all in order.
- `input()` and `getpass()` ask the reader in the output. In a browser that can't wait for an answer, the block says so.
- `jupyter-url` and `binder` run a block on a Jupyter or Binder server. The block says where, and asks before it sends any code.
- PyTorch works in the browser as an experiment, with an unofficial build.
- Every color, font, size, and radius is a property, `bare` leaves out the default look, and `bartleby.css` follows a Bartleby page's accent and theme.
