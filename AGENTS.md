# Working on Callie

Callie is one custom element, `<callie-py>`, that makes the Python in a page runnable. `docs/decisions.md` says why things are the way they are. Read it before changing behavior.

## Commands

```sh
npm ci
npm run check          # types, Biome, markdownlint, and Bartleby
npm run format         # fix what those can fix
npm test               # build, then unit tests
npm run test:python    # test runner.py in ordinary Python
npm run test:browser   # build, then browser tests in Chromium
npm run test:safari    # build, then try blocks in Safari, on a Mac
npm run test:packed    # install the packed package in a scratch project
npm run test:astro     # install it in a small Astro site, and try its pages
npm run dev            # build, then serve on http://localhost:4173/
npm run site           # build the project page into _site/
npm run save           # save the output of the project page's blocks (add -- --check to only compare)
npm run generate       # copy values from Bartleby and Pyodide again, after updating either
```

Python and browser tests need Python 3.13 with the packages in `test/requirements.txt`. The browser tests use them for a local Jupyter server and regular PyTorch. If that isn't your `python3`, set `CALLIE_PYTHON` to it. Set `CALLIE_BROWSERS=chromium,firefox,webkit` to test in more than one browser.

## Where things are

- `src/element.ts` is the block. It sets up these parts, and runs the code:
  - `src/code.ts` is the code field: its keys, copying, and when `src/editor.ts` takes over.
  - `src/output.ts` shows what a run produces.
  - `src/sessions.ts` keeps track of blocks that share variables, and has Run all.
  - `src/status.ts` is the line beside Run, the download's progress, and what screen readers hear.
  - `src/ask.ts` asks before code goes to a server, and for the server's token.
- `src/report.ts` is what `run()` resolves with. The `callie` command reads it too.
- `src/format.ts` says what's in a tag: its code and saved output. `src/fence.ts` does the same for Markdown. The block, the command, and the plugins all use them, and `test/format.ts` has examples that each one has to read the same way.
- `src/colors.ts` reads a block's colors for its figures.
- `src/runtimes/types.ts` is the interface between a block and whatever runs its Python. `pyodide.ts` and `jupyter.ts` implement it.
- `src/python/runner.py` runs a reader's code in both. It's plain Python with no dependencies. `test/python/` tests it without a browser.
- `src/cli/` is the `callie` command. `source.ts` finds blocks in a file and writes their output, `browser.ts` runs them, and `save.ts` compares. `notebook.ts` reads notebooks, and `import.ts` writes them as blocks. It builds into `tools/`, which pages never load.
- `src/plugins/` has the remark plugin and the Astro integration, which also build into `tools/`. `test/astro/` is a small site that tests them.
- `src/styles/layout.css` is what every block needs to work. `look.css` is the Bartleby look, which `bare` leaves out.
- `site/index.md` is the project page, which Bartleby builds, and `site/head.html` goes in its head. `scripts/widgets/` has the demo and the Markdown example on it, `site/demo.js` runs the demo, and `site/looks/` holds the looks it offers. Tests run the page's blocks, compare them with their saved output, and check that the HTML the demo shows works.
- `binder/` is the Binder environment for this repo's examples.
- `experiments/` holds things that work but don't ship, with a write-up of each. CI checks their types and formatting, and doesn't run their tests.
- `src/*.generated.ts` files come from `scripts/generate.ts`. Don't edit them.

## Rules

- Never open GitHub issues. They'd be under the maintainer's name. Write up what you find in the conversation, and let them decide.
- Output is text. Never pass a reader's output to `innerHTML`. A test checks.
- `dist/callie.js` stays under 15 KB gzipped. Anything bigger loads later, with `import()`. A test checks.
- Every color, font, size, and radius is a `--callie-*` property. Never read a generic name such as `--accent`, because other design systems use it in other formats.
- Tab always moves to the next control, even in the editor.
- Test behavior in a real browser. Don't skip or loosen a test to make it pass.
- Commit subjects follow Conventional Commits, on one line, with no body.
- Follow Bartleby's [voice guide](https://github.com/codesue/bartleby/blob/main/docs/voice.md). Say what it does, then be exact. Keep sentences under 25 words, and allow one wry line per page at most.
