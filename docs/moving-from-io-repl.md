# Moving from io-repl

Callie does what `<io-repl>` did, with a new tag and a different way to write the code.

## Change the tag

Load `callie.js` instead of `io-repl.js`, and rename the tag:

```html
<!-- Before -->
<io-repl>print('Hello, world!')</io-repl>

<!-- After -->
<callie-py>print('Hello, world!')</callie-py>
```

As before, you can indent the code to match your HTML.

If you have an `io-repl:not(:defined)` rule that hides the element while it loads, delete it. To keep the code readable until Callie loads, put it in a `<pre><code>`.

## Change the attributes

| io-repl | Callie |
| --- | --- |
| `disable-input` | `readonly` |
| `pyodide-src`, the path to `pyodide.js` | `pyodide-src`, the folder that holds a Pyodide 314.0.8 release |
| `button-label` | None. The button always says Run or Stop. |
| `disable-button` | None. For code that nobody should run, use a plain code block. |
| `execute` | None. Python is a big download, so it waits for the reader. To run a block yourself, call its `run()` method. |
| `src` | None. Put the code in the page, so it's there without JavaScript. |

## Change the styles

| io-repl | Callie |
| --- | --- |
| `--input-border-radius` | `--callie-radius` |
| `--button-border-radius` | `--callie-radius-control` |
| `--input-background-color`, `--input-text-color` | `--callie-surface`, `--callie-ink` |
| `--input-font-family`, `--input-font-size` | `--callie-font-code`, `--callie-text-code` |
| `--button-background-color`, `--button-text-color` | `--callie-run-background`, `--callie-run-ink` |
| `--button-font-family` | `--callie-font-body` |
| `--button-padding`, `--button-margin` | `--callie-space`, or `::part(button)` |
| `::part(input-container)` | `::part(code)` |
| `::part(label)` | `::part(about)` |
| `::part(button)`, `::part(input)`, `::part(output)` | The same names |

The code's text shows in `::part(source)`, right under the field, so set fonts on `::part(code)`, which holds both.

## What's different when it runs

- Blocks don't share variables unless you give them the same `session`.
- Python is 3.14 instead of 3.11, so check code that uses packages.
- List the packages that a block imports in `packages`. Callie doesn't install anything else.
