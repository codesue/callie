# Theming

A block starts as one quiet panel, with a line under the code that is the Run button. You can change values, restyle parts, or start from nothing. The [project page](https://codesue.github.io/callie/) has a demo that writes the CSS for you.

## Change values

Every color, font, size, and radius is a custom property. One line changes the accent:

```css
callie-py {
  --callie-accent: light-dark(#1f7a6c, #86d1c3);
}
```

`light-dark()` takes one color for light pages and one for dark. The default colors work that way too, so a block follows the page's `color-scheme`. To fix one block's theme, add `theme="light"` or `theme="dark"`.

You can set Callie's properties on `callie-py`, or on any element around it.

Callie reads only names that start with `--callie-`. Names such as `--accent` mean different things in different design systems, so Callie leaves them alone.

### Color properties

| Property | What it colors | Default |
| --- | --- | --- |
| `--callie-accent` | Keywords, strings, the word Run, and focus outlines | Plum |
| `--callie-accent-soft` | The tint of the Run line, its download fill, and selected text | The accent, or soft plum if you set neither |
| `--callie-ink` | Code and output | Ink |
| `--callie-ink-muted` | Labels, messages, comments, and quiet buttons | Muted ink |
| `--callie-surface` | The panel and the token field | Warm off-white |
| `--callie-rule` | Borders and lines | Pale rule |
| `--callie-error` | The line that names an error | Coral |
| `--callie-focus` | Focus outlines | The accent |
| `--callie-selection` | Selected code | The soft accent at 40% |

These properties color one place each, and fall back to the ones above:

| Property | What it colors |
| --- | --- |
| `--callie-code-ink`, `--callie-code-background` | The code |
| `--callie-color-comment`, `--callie-color-keyword`, `--callie-color-string`, `--callie-color-number`, `--callie-color-function` | One kind of code |
| `--callie-toolbar-background` | The line under the code, behind Run and Reset |
| `--callie-run-ink`, `--callie-run-background` | Run, Run all, and the button that agrees to send code to a server |
| `--callie-stop-ink`, `--callie-stop-background` | Stop |
| `--callie-button-ink`, `--callie-button-ink-hover`, `--callie-button-background` | Reset, Copy, and Cancel |
| `--callie-output-ink`, `--callie-output-background` | The output |
| `--callie-output-ink-muted` | Tracebacks and text sent to `stderr` |

### Type and size properties

| Property | What it sets | Default |
| --- | --- | --- |
| `--callie-font-body` | Buttons, labels, and messages | Hanken Grotesk, then system fonts |
| `--callie-font-code` | Code and output | IBM Plex Mono, then system fonts |
| `--callie-text-code`, `--callie-leading-code` | Code size and line height | Bartleby's |
| `--callie-text-output` | Output size | The code size |
| `--callie-text-small`, `--callie-leading-small` | Size and line height of everything else | Bartleby's |
| `--callie-space` | Padding. The smaller gaps are fractions of it. | 1rem |
| `--callie-margin` | Space above and below a block | 1.5rem |
| `--callie-radius` | The panel's corners | 8px |
| `--callie-radius-control` | Corners of the token field and the buttons beside it | 8px |
| `--callie-radius-toolbar` | Corners of Run and Reset | 0 |
| `--callie-radius-figure` | Figures' corners | 4px |
| `--callie-border-width` | The width of borders and lines | 1px |
| `--callie-control-size` | The height of buttons, and so of the line | 44px |
| `--callie-copy-width` | The room for Copy after a long first line | 3rem |
| `--callie-icon-size` | The icon in Copy | 1rem |
| `--callie-run-width` | The room for the words Run and Stop before a message starts | 4.5rem |
| `--callie-output-max-height` | How tall output gets before it scrolls | 30rem |

Callie doesn't include any fonts. If the page doesn't load Hanken Grotesk and IBM Plex Mono, blocks use the reader's system fonts.

## Figures

Matplotlib draws in the block's ink, on a clear background, so a figure fits a light page, a dark one, or your own colors.

If the code picks a style or a background, as `plt.style.use("ggplot")` does, Callie draws exactly what Matplotlib would. For Matplotlib's usual white background, start with `plt.style.use("default")`.

A color that the code names stays as it is, so a black line is hard to see on a dark page. For a line in the block's ink, use `color=plt.rcParams["text.color"]`.

When the theme changes after a run, Callie doesn't run the code again. The figure stays on the color it was drawn for, and the block offers to redraw it.

To save a light and a dark version of a figure, see [Save the output](../README.md#save-the-output).

## Restyle parts

For anything a property doesn't cover, use `::part()`:

```css
callie-py::part(run) {
  font-weight: 600;
}
```

| Part | What it is |
| --- | --- |
| `block` | The whole panel |
| `run-all` | The button above a session's first block that runs them all |
| `about`, `session`, `place` | The lines above the code: what it shares, and where it runs |
| `code`, `source`, `input` | The code's box, the colored code in it, and the field on top of that |
| `toolbar`, `button` | The line under the code, and every button |
| `run`, `stop`, `reset`, `copy` | One button. Run becomes Stop while code runs, and Reset shows up when there's something to put back. |
| `status`, `progress` | The message on the line, and the download that fills it |
| `ask`, `confirm`, `cancel` | The question before code goes to a server, and its buttons |
| `output`, `saved` | The output, and the output your page came with, before anyone presses Run |
| `output-text`, `stdout`, `stderr`, `value`, `traceback`, `error` | Kinds of text in the output. `error` is the line that names the error. |
| `question`, `prompt`, `answer`, `enter` | What `input()` asks, the field for the answer, and its button |
| `figure`, `rich` | Figures, and the frame around rich HTML |
| `note`, `problem` | Sentences from Callie, and the ones that say why code couldn't run |

## Start from nothing

A block with `bare` has no colors, corners, or tint. What's left is what the block needs to work: the code field, a few plain buttons, and a download bar. The controls use the page's own font and ink. Style them with `::part()`. To color the code, use the `--callie-color-*` properties.

## Looks to copy

Each of these files is a whole look, and the demo on the [project page](https://codesue.github.io/callie/) shows both:

- [`docs.css`](../site/looks/docs.css) is a dark panel with a blue Run line, for a docs site. It has 13 lines.
- [`bare.css`](../site/looks/bare.css) starts from a `bare` block, and adds a line above it, a line below it, and some space. It has 10 lines.

Check your colors in light and dark. Small text needs a contrast ratio of 4.5 to 1, and Callie can only promise that for its own colors.

## Match a Bartleby page

The default values are Bartleby's, so a block already fits in on a Bartleby page. To follow a page's own accent and theme, even when they change, add the `bartleby.css` in Callie's `dist/` folder after the page's own:

```html
<link rel="stylesheet" href="bartleby.css">
<link rel="stylesheet" href="callie/bartleby.css">
```
