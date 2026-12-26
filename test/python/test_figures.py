"""What runner.py does with Matplotlib's figures."""

import base64
import io
import itertools
import sys
import unittest
import warnings

# This one comes first, because it picks the settings that Matplotlib starts with.
from helpers import RunnerTest

import numpy as np
from PIL import Image
from runner import BACKEND

PLOT = "import matplotlib.pyplot as plt\n"

# The colors of a dark block.
DARK = {"ink": "#ededea", "paper": "#302d29"}


def pixels(figure):
    data = io.BytesIO(base64.b64decode(figure["data"]))
    return np.asarray(Image.open(data).convert("RGBA")).astype(int)


class FigureTest(RunnerTest):
    def setUp(self):
        super().setUp()
        # Matplotlib loads the runner's backend once, for the first test.
        if backend := sys.modules.get(BACKEND):
            backend.runner = self.runner
        self.enterContext(warnings.catch_warnings(action="ignore"))

    def figure(self, code, **options):
        """The one figure that some code draws."""
        events = self.run_code(PLOT + code, **options)
        figures = [event for event in events if event["kind"] == "figure"]
        self.assertEqual(len(figures), 1, events)
        return figures[0]


class Showing(FigureTest):
    def test_shows_open_figures_at_the_end(self):
        code = f"{PLOT}plt.plot([1, 2])\nplt.figure()\nprint('a')"
        self.assertEqual(self.kinds(code), ["text", "text", "figure", "figure"])
        # The next run doesn't show them again.
        self.assertEqual(self.kinds("1"), ["value"])

    def test_shows_one_where_the_code_says(self):
        code = f"{PLOT}plt.plot([1, 2])\nplt.show()\ndisplay(1)"
        self.assertEqual(self.kinds(code), ["figure", "value"])

    def test_shows_one_once_when_it_is_also_the_last_value(self):
        for code in (
            "fig, ax = plt.subplots()\nfig",
            "fig, ax = plt.subplots()\nplt.show()\nfig",
            "fig, ax = plt.subplots()\nplt.close()\nfig",
            "display(plt.figure())",
        ):
            with self.subTest(code):
                self.assertEqual(self.kinds(PLOT + code), ["figure"])

    def test_leaves_out_what_plotting_returns(self):
        for code in ("plt.plot([1, 2])", "plt.hist([1, 2])", "plt.title('Io')"):
            with self.subTest(code):
                self.assertEqual(self.kinds(PLOT + code), ["figure"])

    def test_leaves_out_figures_when_code_fails(self):
        self.assertEqual(self.kinds(f"{PLOT}plt.plot([1, 2])\n1 / 0"), ["error"])
        self.assertEqual(self.kinds("1"), ["value"])

    def test_draws_at_twice_the_size_it_shows(self):
        # At Matplotlib's usual 100 dots an inch, with a little room around it.
        code = "plt.figure(figsize=(3, 2)).add_axes((0, 0, 1, 1), xticks=[], yticks=[])"
        figure = self.figure(code)
        height, width, _ = pixels(figure).shape
        self.assertEqual((figure["width"], figure["height"]), (width // 2, height // 2))
        self.assertAlmostEqual(figure["width"], 320, delta=5)

    def test_stops_after_1_000(self):
        # Two results are left, so this doesn't have to draw them all.
        code = f"{PLOT}for i in range(998): display(i)\nfor i in range(4): plt.figure(figsize=(1, 1))"
        self.assertEqual(self.kinds(code)[998:], ["figure", "figure", "cut"])


class Colors(FigureTest):
    def test_draws_in_the_blocks_ink_on_a_clear_background(self):
        figure = self.figure("plt.plot([1, 2])", **DARK)
        self.assertTrue(figure["clear"])
        drawn = pixels(figure)
        self.assertEqual(drawn[0, 0, 3], 0)
        ink = (np.abs(drawn - (0xED, 0xED, 0xEA, 255)) < 4).all(axis=2)
        self.assertGreater(ink.sum(), 100)

    def test_draws_as_usual_for_a_host_without_colors(self):
        figure = self.figure("plt.plot([1, 2])")
        self.assertFalse(figure["clear"])
        self.assertEqual(tuple(pixels(figure)[0, 0]), (255, 255, 255, 255))

    def test_settings_last_as_long_as_a_session(self):
        size = "print(plt.rcParams['lines.linewidth'])"
        self.run_code(f"{PLOT}plt.rcParams['lines.linewidth'] = 9", session="a")
        self.assertEqual(self.printed(PLOT + size, session="a"), "9.0\n")
        self.assertEqual(self.printed(PLOT + size, session="b"), "1.5\n")
        self.assertEqual(self.printed(PLOT + size), "1.5\n")

    def test_a_session_follows_the_blocks_colors_until_code_picks_its_own(self):
        ink = f"{PLOT}print(plt.rcParams['text.color'])"
        dark = self.printed(ink, session="a", **DARK)
        light = self.printed(ink, session="a", ink="#000000", paper="#ffffff")
        self.assertNotEqual(dark, light)
        self.run_code(f"{PLOT}plt.rcParams['text.color'] = 'red'", session="a", **DARK)
        self.assertEqual(self.printed(ink, session="a", **DARK), "red\n")


class OwnStyle(FigureTest):
    """A figure whose code picks a background is drawn exactly as Matplotlib would,
    whatever colors the block has."""

    FIGURES = {
        "lines": "plt.plot([1, 3, 2], label='a'); plt.title('T'); plt.legend(); plt.grid()",
        "bars": "plt.bar_label(plt.bar(['a', 'b'], [1, 2], edgecolor='k')); plt.annotate('hi', (0, 1), (0.5, 1.5), arrowprops={'arrowstyle': '->'}); plt.text(0, 1, 'box', bbox={'fc': 'w'})",
        "boxes": "plt.boxplot([[1, 2, 3, 9], [2, 3, 4, 5]]); plt.suptitle('S')",
        "image": "plt.colorbar(plt.imshow([[1, 2], [3, 4]]), label='c')",
        "points": "plt.scatter([1, 2, 3], [1, 2, 3], c=[1, 2, 3]); plt.errorbar([1, 2], [1, 2], yerr=1); plt.tick_params(right=True)",
        "3d": "plt.axes(projection='3d').scatter([1, 2], [1, 2], [1, 2])",
        "polar": "plt.subplot(projection='polar').plot([0, 1, 2], [1, 2, 3])",
        "table": "plt.table([['1', '2']], colLabels=['a', 'b']); plt.axis('off')",
        "pie": "plt.pie([1, 2], labels=['a', 'b'], autopct='%d')",
        "hatches": "plt.hist([1, 2, 2, 3], hatch='/', ec='C1'); plt.minorticks_on(); plt.fill_between([0, 1], [1, 2], hatch='x')",
    }

    STYLES = {
        "ggplot": ("plt.style.use('ggplot')", ""),
        "whitegrid": ("plt.style.use('seaborn-v0_8-whitegrid')", ""),
        "a setting": ("plt.rcParams['figure.facecolor'] = '#eef'", ""),
        "axes": ("", "for ax in plt.gcf().axes: ax.set_facecolor('#eee')"),
    }

    def test_every_pixel_is_matplotlibs(self):
        for (name, code), (style, (before, after)) in itertools.product(
            self.FIGURES.items(), self.STYLES.items()
        ):
            with self.subTest(f"{name}, {style}"):
                whole = "\n".join(
                    [before, "plt.rcParams['figure.dpi'] = 60", code, after]
                )
                ours = pixels(self.figure(whole, **DARK))
                plain = pixels(self.figure(whole))
                self.assertEqual(ours.shape, plain.shape)
                self.assertLessEqual(np.abs(ours - plain).max(), 3)


if __name__ == "__main__":
    unittest.main()
