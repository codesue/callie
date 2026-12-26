# Decisions

Choices made while building Callie, with what else was possible. Each is meant to be easy to undo.

## Set by Suzen before the build

- No license until Callie is done. The package says `UNLICENSED` until then.
- One quiet panel: code, then controls, then output below a hairline.
- Two quiet tones for code: comments in muted ink, keywords and strings in the accent.
- Plum by default. It was teal at first. Suzen asked for another one from the descriptions on Bartleby's page, and plum is for things you read, write, or make.
- A server block says where it runs, and asks once a page before sending any code.

## Made during the build

Suzen was away for these.

### How blocks behave

- **A block without a `session` starts fresh on every run.** So a second run can't pass only because of what the first left behind. The other way is to keep a block's variables until Reset.
- **Reset puts back the code and saved output, and leaves a session's variables alone.** Clearing them would surprise the other blocks that share them. The other way is a second button to clear variables.
- **No autorun.** Python is a 6 MB download, so it waits for a reader. A page can call `run()` itself.
- **Stopping restarts Python on most pages.** Interrupting it without a restart needs cross-origin isolation, which GitHub Pages and most static hosts can't turn on. Callie uses the interrupt when it can, and gives it 1.5 seconds.
- **Stop mentions lost variables only when a session had some.** A block without a session never keeps any, so the message made readers wonder what was gone.
- **Callie wraps the number that interrupts Python.** Pyodide reads it and then writes 0 back, so a signal in between was erased. In a test, 72 of 1,926 were lost, and with the wrapper none of 18,419 were. A longer wait didn't help, because the signal was already gone.
- **Python always has an interrupt buffer to check, even when nothing can write to it.** Without one, WebKit kept running loops after Stop, each using a processor, until Python took over 20 seconds to start again. With one, Python calls JavaScript often enough for the worker to end. A loop of 3 million steps takes about 250 ms either way in Chromium. The alternative was to tell Safari readers to reload the page.
- **Every error in Callie's worker has a `stack`, even an empty one.** WebKit's own errors have none, as when a request fails. Pyodide then never passed them to Python, so the block ran until someone pressed Stop. Adding one in Callie's `fetch` would miss a failed `import()`, and a download that breaks off partway.
- **Output stops at 200,000 characters, and at 1,000 values and figures.** More would slow the page down, and the block says what's left out. Only 50 results can be HTML, because each one is a page of its own. Python counts first, so a loop that never ends can't fill the page's memory. The page counts again, for a server and for C code.
- **A block stays as tall as it was until its new output is in.** Otherwise the page below jumps up when a run starts, and down again when it ends.
- **HTML results are off unless the author adds `rich-output`,** and then they show in a frame that can't run scripts. The other way is to show them in the page, which would let code change it.
- **After a reader edits the code, a new figure's description says so.** The author's words may not fit it anymore.
- **`asyncio.run(main())` runs as `await main()`.** An event loop is already running, so the real one fails, but it's how most async examples start. It only works outside of functions. The other way is to need `await` everywhere, and explain that.
- **A task that outlives its run is canceled, unless its block has a `session`.** Its text would show up in whichever block runs next.
- **Text shows the moment it's printed.** Callie used to hold some back during fast loops, and then a loop that hung never showed the rest. The page now does the holding, once a frame.
- **Rich output has the block's font, but not a web font.** A frame can't use the page's web fonts, so it takes the next font in the list.
- **The whole line between the code and its output is Run.** Suzen picked it from sketches of four places for the buttons, after turning down a round one. It's a big target on a phone, and it fills with color as Python downloads. `bare` keeps a plain row.
- **The word Run is darker than the accent, and messages on the line are in full ink.** On its tint, a plain teal accent has a contrast of 4.1 to 1, and small text needs 4.5. The other way is a paler tint, which is hard to see.
- **On touch screens, everything you press is at least 44 pixels tall, even in a `bare` block.** The space around the code counts as part of the field, so a block with one line is easy to tap.
- **Copy is in the top corner, and Reset is on the Run line.** They used to sit side by side, and it was too easy to press the wrong one. A corner is where most code blocks have Copy. A long first line scrolls clear of it.
- **Reset shows up after the first run or edit.** Until then there's nothing to put back, so the line is all Run. The other way is to always show it, as p5.js's reference does.
- **Copy is an icon.** Suzen found the word too big next to a title or a comment. Screen readers and tooltips still say Copy. The other way is smaller text.
- **Copy answers in the button.** The icon turns into a check for 2 seconds. The message used to be on the Run line, which is now on the other side of the code.
- **"Running" shows after 0.3 seconds.** On a phone a message has its own line, so quicker runs made the output jump.
- **Shift+Enter isn't written beside Run.** Suzen found it distracting. The shortcut works, screen readers announce it, and the README names it.
- **The guides put code straight in the tag, with no `<pre><code>`.** Suzen didn't love writing those by hand. They still work, and Markdown writes them for you. The cost is that plain code runs together on one line until Callie loads, and the README says how to avoid that.
- **Code can start right after its tag, with the rest indented to match the HTML.** Callie removes that indentation when Python would reject it. `def f():` with one indented line under it could mean either thing, so it stays as it is.
- **Saved output has no caption.** It used to say "Saved output" above it, and Suzen found that distracting. Screen readers still hear it. If a run fails, the block says that the saved output is below.
- **With `hide-output`, a block starts with only its code.** Suzen thought of it, so readers can guess before they press Run. The other way is a word that turns saving on. But a block has no output until someone runs `callie save`, and running that is asking for one. An error in one of these doesn't stop a build, because readers might be there to fix it.
- **Saved output is a child with `slot="output"`.** It's ordinary HTML, so it shows without JavaScript. The other way is an attribute, which wouldn't.

### Run all

- **Run all is a box of its own, above a session's first block.** Readers meet it before the blocks it runs. It was that block's top line until Suzen suggested moving it out, because there it looked like it belonged to one block.
- **The box is as wide as a block, in the same color as Run.** I compared two others. One was as wide as its words, and looked like a stray label. One had no color, and didn't look like a button.
- **Run all doesn't float in a corner of the page.** Pages have other things there, and a reader wouldn't know which blocks it runs.
- **With two blocks, it says "Run both".** "Run all 2" reads like a typo.
- **The run stops at the first block that doesn't finish, and says which one.** That block may be off the screen, so the line says "Stopped at block 2". Scrolling to it would move the reader's place.
- **Variables from earlier runs stay.** The other way is to restart Python first, as "Restart and run all" does in a notebook. That takes a few seconds, and clears every other session on the page.

### Questions from input()

- **Python waits through JSPI, which needs no headers.** JSPI lets WebAssembly wait for a promise. Suzen agreed to it, knowing that older browsers, such as Safari 26, show a sentence instead. The other ways are the two headers, which GitHub Pages can't send, and a service worker that adds them. That worker would take over every request on the author's site.
- **On isolated pages, shared memory carries the answer, even where JSPI works.** That page already runs Python the older way, and Stop depends on it.
- **The question looks like a line in a terminal.** I compared three versions: this one, a boxed field with a tinted button, and a field on a line of its own. This one takes the least room, and the answer stays where it was typed.
- **The field takes the keyboard, unless the reader is in another field on the page.** After the answer, focus goes to the output. If it went back to Run, a second Enter would run the code again.
- **A browser that can't ask shows the saved output again.** The other way is an error with a traceback, but the reader's code isn't wrong. The run ends there, even in code that catches every error. Otherwise, a loop that asks until it gets a number would never end.
- **An answer is 10,000 characters at most.** Shared memory has a fixed size, so the field stops there in every browser.

### Figures

- **Figures are drawn in the block's ink, on a clear background.** Callie changes Matplotlib's settings before the code runs, so the code can still change them. The other way is to invert the picture afterward, which would change the data's colors too.
- **Once the code picks a background, the figure is Matplotlib's own.** Mixing the two put light text on a white figure. A test draws 40 figures both ways and compares every pixel.
- **The colors of the data stay Matplotlib's, even on dark.** So a figure's blue is the blue its author saw. The other way is a brighter set for dark pages.
- **After a theme change, a figure stays on the color it was drawn for, and the Run line offers to redraw it.** Drawing both versions in every run would switch by itself, but Python would have to draw each figure twice.
- **Matplotlib's settings last as long as a session does.** One block's `plt.style.use` used to change every later figure on the page.
- **Light and dark versions of a saved figure go in a `<picture>`.** It's the web's own way, so it works without JavaScript. Callie then picks by the block's colors, because a page's theme switch doesn't change what `<picture>` sees.

### Markdown and Astro

- **The plugin is for remark, not rehype.** Rehype plugins run after Astro colors the code, and by then the words after `python` are gone. The other way is to have authors turn that coloring off.
- **Astro has an integration of its own.** Since version 7, Astro reads Markdown with Sätteri, which doesn't run remark plugins. The integration adds the right plugin for either one. The other way is to have authors install `@astrojs/markdown-remark`.
- **The word is `run`, after `python`.** Editors and GitHub still color the code as Python. The other way is a new language name, such as `callie`, which they wouldn't.
- **Saved output is a code block marked `output` right under it.** `callie save` writes it, and it reads well on GitHub. The other way is a `<pre slot="output">`.
- **A misspelled attribute stops the build.** Otherwise `pakages=numpy` would break only when a reader presses Run.
- **Saved figures get the site's `base` in Astro.** A project on GitHub Pages lives in `/NAME/`, and Astro adds that to nothing in Markdown. The other way is to have authors write it in each address.
- **Astro pages load Callie only if they have a block.** Every page gets a line that checks. The other way is to have authors import it on each page.

#### What Bartleby would need

Bartleby's page builder can't use this plugin, because it reads Markdown with markdown-it. The same thing works there with a small rule of its own. A trial version in a scratch copy of Bartleby 0.3.1 took 26 lines, and handled lists, saved output, and figures. Nothing in Bartleby itself changed. To do it for real:

1. Callie adds `@codesue/callie/markdown-it`, with that rule. It can share `src/fence.ts`.
2. Bartleby adds a setting that names a markdown-it plugin, and passes it to `.use()` in `site.ts`. That's the only change to how it builds pages.
3. A project turns it on, and adds Callie's script to `site/head.html`. Its site script copies `dist/` into `_site/callie/`, as this repo's does.

The other way needs no change to Bartleby. A project runs its own script before `bartleby build` that writes the tags into a copy of the page. It's more to keep working.

### Saving output

- **`callie save` opens the page in a real browser and runs its blocks there.** So the output is what a reader would get, from the same Python and in the page's own colors. The other way is to run the code with the Python on your computer, which has other versions.
- **It's a command, not a part of the plugin.** To run blocks in every build, an author puts it in front of their own build command. If the plugin did it, every build would need a browser, even one that changes a typo.
- **Playwright isn't installed with Callie.** Most people who add Callie to a page won't use the command, and Playwright is big. The command says how to get it.
- **The command stays inside your project.** It writes figures only under the folder you're in, the file's own folder, or the ones you name with `--root` and `--figures`. Its server doesn't send hidden files, such as `.env`, because the code in a page can read whatever it serves.
- **What's saved is ordinary HTML or Markdown in the author's file.** It can be read, changed, and compared like the rest of the post. The other way is a separate file of outputs, which the page would need JavaScript to show.
- **A block with an error isn't saved, and the command fails.** An error in a post is more often a mistake than the point. To show one on purpose, write it by hand and add `data-keep`.
- **Blocks that use a server don't run.** That would send code somewhere without asking, which a block never does.
- **Figures are drawn in light and dark, and one file does for both if they're the same.** Text comes from the light run.
- **`--check` compares text exactly and figures by eye.** Up to 0.05% of a figure's pixels can differ, because Python can round differently after an update.
- **The docs say `npx @codesue/callie`, not `npx callie`.** Without Callie installed, `npx` looks on npm for a package with that name. There, `callie` is someone else's date picker.
- **In MDX, saved text goes in a string inside braces.** MDX reads text between tags as Markdown, so a line that started with a dash broke the page.
- **What runs in Node is in `tools/`, not `dist/`.** People copy `dist/` to their sites, and readers shouldn't get a copy of the command.

### Notebooks

- **`callie import` writes `python run` code blocks, and HTML if you name an `.html` file.** Suzen picked Markdown first, because it's what blogs are written in. `--tags` is for sites without the plugin.
- **The outputs come from the notebook, and nothing runs.** So importing is quick and needs no browser. `callie save` runs the code afterward.
- **HTML that can run code is left out, and the command says what it was.** Notes in a notebook can hold a script, and so can an SVG. Jupyter cleans the HTML in notes before it shows them, and most sites don't. Sites also read Markdown in different ways, so what's code to one can be HTML to another. The import cleans it for each mix of tables, footnotes, links, formulas, and settings. The other way is to keep it and warn.
- **Every cell shares one session, because that's how the notebook ran.** Its name comes from the file's.
- **The import lists only packages that come with Pyodide, or that the notebook installs itself.** Any other name could be a file next to the notebook, or a stranger's package on PyPI with the same name. The command says what's missing instead.
- **A package that comes with Pyodide loses its version.** Pyodide has one version of each, so a pinned one wouldn't install.
- **Code that only Jupyter can run becomes an ordinary code block.** The other way is a Run button that always fails.
- **`display()` works in every block.** Notebooks use it all the time, and otherwise each of those cells would need a rewrite.
- **An import never replaces a file, and has no option to.** You may have edited the last one.
- **Formulas in an HTML page become MathML.** Browsers draw it without a script or a style sheet. In Markdown, formulas stay as they were, for your site to handle.

### How it's built

- **The worker is inside `callie-pyodide.js` and starts from a `blob:` address.** Browsers don't start workers from another origin, so a separate file would break loading from a CDN. The cost is that a content security policy needs `worker-src blob:`.
- **A plain text field comes first, and CodeMirror loads when someone starts editing.** It's 125 KB gzipped, so readers who only press Run never download it. On touch screens the plain field stays, because it works better with phone keyboards.
- **Setting `--callie-accent` changes the tint of the Run line too.** It used to take two properties. `--callie-accent-soft` still sets the tint by itself.
- **Highlighting before that is a small tokenizer in `src/highlight.ts`.** It knows comments, strings, numbers, keywords, and names after `def` and `class`, and not much else. A real parser would use up the 15 KB.
- **Settings for the whole page are `<meta name="callie-...">` tags.** A script that sets them would have to run before Callie, and `<meta>` doesn't.
- **Callie speaks Jupyter's protocol itself.** The official client is much bigger than all of Callie. The cost is keeping up when the protocol changes.
- **The default look has copies of Bartleby's values, not a link to its file.** So a block looks right on any page. A test fails when Bartleby's values change, and `npm run generate` updates them.
- **A server's token goes in the address of its WebSocket.** Browsers can't add a header to one, and Jupyter has no other way. So the token can show up in the reader's own console if that connection fails, and in the server's log.
- **The docs load Callie from the CDN at an exact version.** `@0.1` would bring fixes by itself, but it could also change a page that nobody touched. `test:packed` fails if a release's README has the wrong one.
- **The package has only the types that people can import.** A test uses each one in a new TypeScript project.
- **Pyodide loads from jsDelivr at an exact version.** Updating it is a release of Callie, so a page never changes on its own.

### PyTorch

- **PyTorch runs on a server. In the browser, it's an experiment in `experiments/pytorch/` that doesn't ship.** Suzen decided this before 0.1.0. The browser build is one person's unofficial work, and it stops working when Callie moves to Pyodide 315. We can add it later, but taking it away would break pages. It used to be in the guide and the project page's demo.
- **There's no separate package for the experiment.** Callie never contained PyTorch, so a package wouldn't make anything smaller.
- **CI doesn't run the experiment's test.** A build that Callie doesn't ship shouldn't hold up a release. The cost is that nobody hears when it breaks.
- **The numbers in the write-up come from `timing.py`.** The first ones came from code that nobody saved, so nobody could check them.
- **Callie doesn't have a `torch` shortcut.** Authors list a wheel's address, which makes the version and the host plain to see. The other way is to know the word `torch` and host the wheel for everyone.

### The project page

- **The page opens with why running code matters, and speaks to "you".** Suzen found the last opening boring, and it called the reader "they". The next one said "we", until Suzen asked for "you".
- **No whimsy.** Suzen would rather get things right and make them intuitive. So the page has no jokes, and numbers you can drag are off the list.
- **After the demo, each feature gets a section that looks different.** The page once had eight blocks in a row, and Suzen said that was too much. Then it had only a demo, and that was too little. So there's a Markdown file beside its post, two blocks that share variables, and a list of commands.
- **The demo starts without output.** Pressing Run shows something new that way. Suzen picked it over a saved output, which showed the same thing twice. The blocks below keep theirs.
- **The number to change in the demo is `nights`.** The orbits are facts, so a reader who changes one only makes it wrong. How long to watch is up to them. The other way is an example with made-up numbers.
- **The steps don't show how they're written.** The page had two short tags there, and then a link to its source. Suzen found both awkward. The README shows how to share variables.
- **The size of each download is beside the demo's tabs.** It was in the text above, which tried to say too much. A photo stands in for 6 MB, because few people know how much that is.
- **The demo shows the HTML for what you pick, and a test runs it on an empty page.** It has to look and run the same there.
- **That HTML is always in view, with no Copy button.** The demo is for trying Callie, so seeing the block and its HTML together matters more than copying. Its edges line up with the controls and the block. A tab was a close second.
- **The demo and the Markdown example are in `scripts/widgets/`, as on Bartleby's page.** In `site/index.md`, markdownlint reads their Python comments as headings.

### The guides

- **Each guide has one job.** The writing guide covered Markdown and the command, so now each has a guide of its own. How to install Callie is only in the README, and the guides link to it.
- **The docs install Callie from npm, even before it's there.** Suzen asked for that, so the release doesn't have to change them. Until then, the npm command and the CDN's address don't work.
- **A test checks the docs' sizes, versions, and links.** So none of them can go out of date without anyone noticing.

### Working on the project

- **Straight to main, with no pull request.** Suzen offered this partway through. Notes that would have gone in the pull request are in a separate document.
- **Firefox and WebKit are tested only in CI.** The machine Callie was built on had only Chromium.
- **Safari gets a short test of its own, on a Mac.** Playwright can't open Safari, so `scripts/test-safari.ts` uses the driver that comes with it. WebKit still runs the whole suite, because the short one covers only what Safari is most likely to break.
- **CI runs one browser test at a time.** Starting Python keeps a core busy, and with three at once some tests ran out of time.
- **The Pages workflow is Bartleby's, but it runs `npm run site`.** The page needs Callie's own files next to it.
