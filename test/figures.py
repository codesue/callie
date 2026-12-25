"""Checks that a figure whose code picks a style or a background is drawn exactly
as Matplotlib would, whatever colors the block has.

It draws each sample twice, for a dark block and with no colors to match, and
compares every pixel. Prints one line for each pair that differs.
"""

import base64
import io
import itertools
import json
import sys
import warnings
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent.parent / "src/python"))
from runner import Runner  # noqa: E402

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

warnings.filterwarnings("ignore")
events = []
runner = Runner(lambda event: events.append(json.loads(event)))


def draw(code, **colors):
    events.clear()
    runner.start(f"import matplotlib.pyplot as plt\n{code}", "<block>", **colors)
    (figure,) = [event for event in events if event["kind"] == "figure"]
    data = base64.b64decode(figure["data"])
    return np.asarray(Image.open(io.BytesIO(data)).convert("RGBA")).astype(int)


for (name, code), (style, (before, after)) in itertools.product(
    FIGURES.items(), STYLES.items()
):
    whole = "\n".join([before, "plt.rcParams['figure.dpi'] = 60", code, after])
    ours, plain = draw(whole, ink="#ededea", paper="#302d29"), draw(whole)
    if ours.shape != plain.shape or np.abs(ours - plain).max() > 3:
        print(f"{name}, {style}")
