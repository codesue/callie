# Theming

A block comes with a calm default look: one panel, two quiet tones for code, and teal for Run. You can change values, restyle parts, or start from nothing. The [project page](https://codesue.github.io/callie/) shows the same block three ways.

## Change values

Every color, font, size, and radius is a custom property. Set the ones you want on `callie-py`, or on any element around it:

```css
callie-py {
  --callie-accent: #7a3ea8;
  --callie-accent-soft: #c9a2ea;
  --callie-radius: 0;
}
```

Colors can be `light-dark(LIGHT, DARK)` pairs. The defaults are, so a block follows the page's `color-scheme`. To fix one block's theme, add `theme="light"` or `theme="dark"`.

Callie reads only names that start with `--callie-`. Names such as `--accent` mean different things in different design systems, so it leaves them alone.

### Color properties

| Property | What it colors | Default |
| --- | --- | --- |
| `--callie-accent` | Keywords, strings, and focus outlines | Teal |
| `--callie-accent-soft` | The Run button, progress, and selected text | Soft teal |
| `--callie-accent-ink` | Text on the Run button | Dark ink |
| `--callie-ink` | Code and output | Ink |
| `--callie-ink-muted` | Labels, messages, comments, and quiet buttons | Muted ink |
| `--callie-surface` | The panel | Warm off-white |
| `--callie-paper` | The Stop button and the token field | The page's paper |
| `--callie-rule` | Borders and lines | Pale rule |
| `--callie-error` | The line that names an error | Coral |
| `--callie-focus` | Focus outlines | The accent |
| `--callie-selection` | Selected code | The soft accent at 40% |

These color one place each, and fall back to the ones above:

| Property | What it colors |
| --- | --- |
| `--callie-code-ink`, `--callie-code-background` | The code |
| `--callie-color-comment`, `--callie-color-keyword`, `--callie-color-string`, `--callie-color-number`, `--callie-color-function` | One kind of code |
| `--callie-toolbar-background` | The row of buttons |
| `--callie-run-ink`, `--callie-run-background` | The Run button |
| `--callie-stop-ink`, `--callie-stop-background` | The Stop button |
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
| `--callie-radius-control` | Corners of buttons and the token field | 8px |
| `--callie-radius-figure` | Figures' corners | 4px |
| `--callie-border-width` | The width of borders and lines | 1px |
| `--callie-control-size` | The height of buttons | 44px |
| `--callie-run-width` | The least width of Run and Stop, so the row doesn't jump | 4.5rem |
| `--callie-output-max-height` | How tall output gets before it scrolls | 30rem |

Callie doesn't include any fonts. If the page doesn't load Hanken Grotesk and IBM Plex Mono, blocks use the reader's system fonts.

## Restyle parts

For anything a property doesn't cover, use `::part()`:

```css
callie-py::part(toolbar) {
  flex-direction: row-reverse;
}
```

| Part | What it is |
| --- | --- |
| `block` | The whole panel |
| `about` | The line above the code that says what it shares and where it runs |
| `code`, `source`, `input` | The code's box, the colored code in it, and the field on top of that |
| `toolbar`, `button` | The row of controls, and every button |
| `run`, `stop`, `reset`, `copy` | One button. Run becomes Stop while code runs. |
| `status`, `progress` | The message and the download bar |
| `ask`, `confirm`, `cancel` | The question before code goes to a server, and its buttons |
| `output`, `output-label` | The output, and the words "Saved output" |
| `output-text`, `stdout`, `stderr`, `value`, `traceback`, `error` | Kinds of text in it. `error` is the line that names the error. |
| `figure`, `rich` | Figures, and the frame around rich HTML |
| `note`, `problem` | Sentences from Callie, and the ones that say why code couldn't run |

## Start from nothing

A block with `bare` skips the default look. It keeps what it needs to work: the code field, the layout of the row, and buttons in the text color around them. Style it with `::part()`, and use the `--callie-color-*` properties if you want colored code. [`site/looks/bare.css`](../site/looks/bare.css) is a whole look in 11 lines.

## Match a Bartleby page

The defaults are copies of Bartleby's values, so a block already looks at home on a Bartleby page. To follow a page's own accent and theme, including changes made after it loads, add the optional stylesheet after `bartleby.css`:

```html
<link rel="stylesheet" href="bartleby.css">
<link rel="stylesheet" href="callie/bartleby.css">
```

## Match a docs site

[`site/looks/docs.css`](../site/looks/docs.css) turns a block into a dark panel with a bright round button, in 15 lines. Copy it and swap in your own values:

```css
callie-py {
  --callie-surface: #1a1e23;
  --callie-ink: #f5f7f9;
  --callie-accent-soft: #14a5dc;
  --callie-radius-control: 2rem;
}
```

Check your colors in light and dark. Small text needs a contrast ratio of 4.5 to 1, and Callie can only promise that for its own.
