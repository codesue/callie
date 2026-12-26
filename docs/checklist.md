# Ten-minute check

The tests can't use a real phone or a screen reader, and they try only a few things in Safari. Check these by hand before a release. Start at the [project page](https://codesue.github.io/callie/), or at `npm run dev`.

## iPhone, 4 minutes

- [ ] Open the page in Safari. Nothing scrolls sideways, and the code is readable without zooming.
- [ ] Press Run. The download shows how far along it is, then the output appears.
- [ ] Tap the code and change a number. The page doesn't zoom in, and the keyboard doesn't cover the line you're on.
- [ ] Press Run, then Reset. Your change goes away.
- [ ] Run the figure example, then switch the phone to dark mode. The figure stays readable, and the Run line offers to redraw it.
- [ ] Scroll to Steps and press Run both. The answers show up under the second block.

## Android phone, 2 minutes

- [ ] In Chrome, run a block, change it, and run it again.
- [ ] Type a few words with autocorrect on. Nothing you didn't type shows up.

## Safari on a Mac, 2 minutes

- [ ] Run a block that asks a question, such as `name = input("Your name? ")`.
  - Safari 27 or later: a field appears in the output. Type an answer and press Return, and the code goes on.
  - Safari 26 or earlier: the block says that this browser can't ask, and why.
- [ ] Run `while True: pass`, then press Stop. The page never freezes.

## VoiceOver, 2 minutes

Turn it on with Command+F5, then move with Control+Option and the arrow keys.

- [ ] A block says its name, then "Copy", the code, and "Run".
- [ ] Press Run. VoiceOver says that the code is running, then reads the output, once.
- [ ] A figure reads its description.
