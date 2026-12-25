"""Runs a reader's code and reports what it prints, returns, draws, or raises.

The same file runs inside Pyodide and inside a Jupyter kernel, so a block
behaves the same way in both. The host passes `emit`, a function that takes
one JSON string for each event. It can also pass `streams`, files by the names
"stdout" and "stderr", if it has a better way to send text. If Python has no
input() of its own there, the host passes `ask`. That takes a prompt and whether
the answer is a secret, and returns the answer, or None after Stop. It raises
NotImplementedError if there's no way to ask.
"""

import ast
import asyncio
import base64
import builtins
import contextvars
import getpass
import importlib.abc
import importlib.util
import inspect
import io
import itertools
import json
import linecache
import os
import sys
import traceback
import types

# The most a run sends. More would slow the page down until Stop can't be pressed.
MAX_OUTPUT = 200_000
MAX_RESULTS = 1_000
MAX_REPR = 50_000

BACKEND = "callie_matplotlib"
BACKEND_SOURCE = """
from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas

def show(*args, **kwargs):
    runner.show_figures()
"""


class _BackendFinder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    """Lets Matplotlib import our backend, which sends figures to the page.

    It also gives Matplotlib the block's colors the moment it's imported, before
    the code can pick its own.
    """

    def __init__(self, runner):
        self.runner = runner
        self.looking = False

    def find_spec(self, name, path=None, target=None):
        if name == BACKEND:
            return importlib.util.spec_from_loader(name, self)
        if name != "matplotlib" or self.looking:
            return None
        self.looking = True
        try:
            spec = importlib.util.find_spec(name)
        finally:
            self.looking = False
        if spec is not None and spec.loader is not None:
            load = spec.loader.exec_module

            def load_and_color(module):
                load(module)
                self.runner.start_colors()

            spec.loader.exec_module = load_and_color
        return spec

    def exec_module(self, module):
        module.runner = self.runner
        exec(BACKEND_SOURCE, module.__dict__)


class _Colors:
    """Matplotlib settings that draw in a block's ink, on a clear background.

    Each color is a little different from any that code would write, so the
    figure can go back to Matplotlib's own if the code picks a background.
    """

    # White that's fully clear. The code's own "none" is clear black.
    CLEAR = (1.0, 1.0, 1.0, 0.0)

    def __init__(self, ink, paper):
        self.ink = _rgb(ink)
        self.paper = _rgb(paper)
        # These are as faint on this paper as Matplotlib's own are on white.
        grid, frame = self._faint(0.31), self._faint(0.2)
        gray = 176 / 255
        self.originals = {self.ink: (0,) * 3, grid: (gray,) * 3, frame: (0.8,) * 3}
        self.settings = {
            "figure.facecolor": self.CLEAR,
            "axes.facecolor": self.CLEAR,
            "legend.facecolor": self.paper,
            "legend.edgecolor": frame,
            "grid.color": grid,
        }
        for name in (
            "text.color axes.edgecolor axes.labelcolor xtick.color ytick.color "
            "patch.edgecolor boxplot.boxprops.color boxplot.capprops.color "
            "boxplot.whiskerprops.color boxplot.flierprops.color "
            "boxplot.flierprops.markeredgecolor"
        ).split():
            self.settings[name] = self.ink
        for axis, share in (("x", 0.05), ("y", 0.1), ("z", 0.075)):
            pane = self._faint(share)
            self.settings[f"axes3d.{axis}axis.panecolor"] = (*pane, 0.5)
            self.originals[pane] = (1 - share,) * 3

    def _faint(self, share):
        return tuple(
            round(ink * share + paper * (1 - share), 4)
            for ink, paper in zip(self.ink, self.paper)
        )


def _rgb(color):
    """#1f1e1c as three numbers from 0 to 1."""
    return tuple(round(int(color[i : i + 2], 16) / 255, 4) for i in (1, 3, 5))


def _contrast(one, other):
    """How much two colors stand out from each other, from 1 to 21."""

    def light(color):
        red, green, blue = (
            part / 12.92 if part <= 0.04045 else ((part + 0.055) / 1.055) ** 2.4
            for part in color[:3]
        )
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05

    dark, bright = sorted((light(one), light(other)))
    return bright / dark


# The module whose code is running. An asyncio task keeps the one it started in.
_module = contextvars.ContextVar("callie_module", default=None)


class _Stream(io.TextIOBase):
    """Sends text the moment it's written, because code that hangs next can't send it later."""

    encoding = "utf-8"

    def __init__(self, runner, name):
        self.runner = runner
        self.name = name

    def writable(self):
        return True

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError(f"write() argument must be str, not {type(text).__name__}")
        if text:
            self.runner.send_text(self.name, text)
        return len(text)

    def flush(self):
        self.runner.flush_text()


class Runner:
    def __init__(self, emit, streams=None, ask=None):
        self._emit = emit
        self._streams = streams or {}
        self._ask = ask
        self._sessions = {}
        self._sources = {}
        self._files = set()
        self._written = 0
        self._results = self._result_text = 0
        self._current = None
        self._shown = []
        self._session = None
        self._rich = False
        # What ends a run that can't get an answer, and the tool that repeats it.
        self._ending = None
        self._watching = None
        self._colors = None
        # Each session's Matplotlib settings, with the colors they started from.
        self._settings = {}
        sys.meta_path.insert(0, _BackendFinder(self))
        os.environ["MPLBACKEND"] = f"module://{BACKEND}"

    # What the host calls.

    def start(self, source, filename, session=None, rich=False, ink=None, paper=None):
        """Runs `source`. Returns a coroutine to await only if the code uses top-level await.

        Figures are drawn in `ink`, to go on `paper`. Both are colors such as #1f1e1c.
        """
        self._written = 0
        self._results = self._result_text = 0
        self._shown = []
        self._session = session
        self._rich = rich
        self._colors = _Colors(ink, paper) if ink and paper else None
        self._files.add(filename)
        # Tracebacks read source lines from here. No mtime means it's never checked against a file.
        lines = [line + "\n" for line in source.split("\n")]
        # Every session has a <block 1>, so put back the lines of all of this session's blocks.
        sources = {} if session is None else self._sources.setdefault(session, {})
        sources[filename] = (len(source), None, lines, filename)
        linecache.cache.update(sources)
        module = self._module(session)
        try:
            parts = self._compile(source, filename)
        except (SyntaxError, ValueError, RecursionError, MemoryError) as error:
            self._report(error)
            return None
        if any(part.co_flags & inspect.CO_COROUTINE for part in parts if part):
            return self._run_async(parts, module, rich)
        self._run(parts, module, rich)
        return None

    def send(self, kind, **details):
        self._emit(json.dumps({"kind": kind, **details}))

    def send_text(self, name, text):
        if self._written >= MAX_OUTPUT:
            return
        # A task from an earlier run is still going, and this isn't its block.
        if _module.get() not in (None, self._current):
            return
        text = text[: MAX_OUTPUT - self._written]
        self._written += len(text)
        if name in self._streams:
            self._streams[name].write(text)
        else:
            self.send("text", stream=name, text=text)
        if self._written >= MAX_OUTPUT:
            self.flush_text()
            self.send("cut", limit=MAX_OUTPUT)

    def _has_room(self, text=""):
        """Whether the page can take one more value or figure. If not, says so once."""
        full = self._results > MAX_RESULTS or self._result_text > MAX_OUTPUT
        if full:
            return False
        self._results += 1
        self._result_text += len(text)
        if self._results <= MAX_RESULTS and self._result_text <= MAX_OUTPUT:
            return True
        self.send("cut")
        return False

    def flush_text(self):
        for stream in self._streams.values():
            stream.flush()

    # Running.

    def _module(self, session):
        if session is not None and session in self._sessions:
            return self._sessions[session]
        # A real module, so dataclasses, pickle, and type hints can find __main__.
        module = types.ModuleType("__main__")
        module.__dict__["__builtins__"] = builtins
        if session is not None:
            self._sessions[session] = module
        return module

    def _compile(self, source, filename):
        """The statements, and the last expression on its own if its value should show."""
        tree = _AwaitRuns().visit(ast.parse(source, filename))
        flags = ast.PyCF_ALLOW_TOP_LEVEL_AWAIT
        value = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last = tree.body[-1]
            if not _ends_with_semicolon(source, last):
                tree.body.pop()
                expression = ast.Expression(last.value)
                value = compile(expression, filename, "eval", flags, True)
        return compile(tree, filename, "exec", flags, True), value

    def _run(self, parts, module, rich):
        undo = self._enter(module)
        try:
            body, last = parts
            exec(body, module.__dict__)
            if last:
                self._show_value(eval(last, module.__dict__), rich)
            self._insist()
            self.show_figures()
        except BaseException as error:
            self._report(error)
        finally:
            undo()

    async def _run_async(self, parts, module, rich):
        undo = self._enter(module)
        try:
            body, last = parts
            pending = eval(body, module.__dict__)
            if inspect.iscoroutine(pending):
                await pending
            if last:
                value = eval(last, module.__dict__)
                if last.co_flags & inspect.CO_COROUTINE:
                    value = await value
                self._show_value(value, rich)
            self._insist()
            self.show_figures()
        except BaseException as error:
            self._report(error)
        finally:
            undo()

    def _enter(self, module):
        before = (
            sys.stdout,
            sys.stderr,
            sys.modules.get("__main__"),
            builtins.input,
            getpass.getpass,
            asyncio.run,
            getattr(builtins, "display", None),
        )
        sys.stdout = _Stream(self, "stdout")
        sys.stderr = _Stream(self, "stderr")
        sys.modules["__main__"] = module
        if self._ask:
            builtins.input = self._input
            getpass.getpass = self._getpass
        asyncio.run = _explain_run(asyncio.run)
        builtins.display = self._display
        self._current = module
        _module.set(module)
        self._close_figures()
        if "matplotlib" in sys.modules:
            self.start_colors()

        def undo():
            self._relent()
            self.flush_text()
            self._close_figures()
            self._keep_settings()
            if module not in self._sessions.values():
                _cancel_tasks(module)
            _module.set(None)
            sys.stdout, sys.stderr, main, *others = before
            builtins.input, getpass.getpass, asyncio.run, builtins.display = others
            if builtins.display is None:
                del builtins.display
            if main is not None:
                sys.modules["__main__"] = main

        return undo

    def _end_with(self, error):
        """Raises an error again on every line, so a bare except can't go on without an answer."""
        self._ending = error
        watch = getattr(sys, "monitoring", None)
        if watch is None or self._watching is not None:
            return
        self._watching = next((n for n in (3, 4) if not watch.get_tool(n)), None)
        if self._watching is None:
            return

        def line(code, number):
            if code.co_filename not in self._files:
                return watch.DISABLE
            raise error

        watch.use_tool_id(self._watching, "callie")
        watch.register_callback(self._watching, watch.events.LINE, line)
        watch.set_events(self._watching, watch.events.LINE)

    def _insist(self):
        if self._ending:
            raise self._ending

    def _relent(self):
        self._ending = None
        if self._watching is not None:
            sys.monitoring.set_events(self._watching, 0)
            sys.monitoring.free_tool_id(self._watching)
            self._watching = None

    def _input(self, prompt="", /):
        return self._answer(prompt)

    def _getpass(self, prompt="Password: ", stream=None, **options):
        return self._answer(prompt, secret=True)

    def _answer(self, prompt, secret=False):
        # A task from an earlier run has no block to ask in.
        if _module.get() not in (None, self._current):
            raise RuntimeError("input() only works until its block finishes.")
        self.flush_text()
        try:
            answer = self._ask(str(prompt)[-MAX_REPR:], secret)
        except NotImplementedError as error:
            self._end_with(_CantAsk(str(error)))
            raise self._ending from None
        if answer is None:
            raise KeyboardInterrupt
        return answer

    # Coloring figures.

    def start_colors(self):
        """Sets Matplotlib up for this run: as its session left it, or fresh."""
        matplotlib = sys.modules["matplotlib"]
        if not hasattr(matplotlib, "rc_file_defaults"):
            return
        matplotlib.rc_file_defaults()
        settings, before = self._settings.get(self._session, ({}, None))
        settings = dict(settings)
        if self._colors:
            for name, color in self._colors.settings.items():
                # Whatever the code set itself stays.
                if not before or settings.get(name) == before.settings[name]:
                    settings[name] = color
        for name, value in settings.items():
            # A server can have an older Matplotlib, without some of these.
            if name in matplotlib.rcParams:
                matplotlib.rcParams[name] = value

    def _keep_settings(self):
        matplotlib = sys.modules.get("matplotlib")
        if self._session is None or not hasattr(matplotlib, "rcParams"):
            return
        # The backend isn't a setting of the reader's, and reading it can load one.
        names = [name for name in matplotlib.rcParams if name != "backend"]
        settings = {name: matplotlib.rcParams[name] for name in names}
        self._settings[self._session] = settings, self._colors

    def _color(self, figure):
        """Makes the last changes to a figure's colors. Returns whether its background is clear."""
        colors = self._colors
        if colors is None:
            return False
        if figure.get_facecolor() == colors.CLEAR and all(
            axes.get_facecolor() in (colors.CLEAR, (0, 0, 0, 0)) for axes in figure.axes
        ):
            self._color_boxes(figure)
            return True
        self._uncolor(figure)
        return False

    def _color_boxes(self, figure):
        """Keeps text readable in a box whose color the code picked, such as white."""
        ink, white, black = self._colors.ink, (1, 1, 1), (0, 0, 0)
        for text in figure.findobj(lambda artist: hasattr(artist, "get_bbox_patch")):
            box = text.get_bbox_patch()
            if box and box.get_facecolor()[3] > 0.5 and _is(text.get_color(), ink):
                face = box.get_facecolor()
                if _contrast(ink, face) < 4.5:
                    text.set_color(max(white, black, key=lambda c: _contrast(c, face)))
        # Matplotlib draws every table black on white, whatever the settings say.
        for cell in figure.findobj(lambda artist: hasattr(artist, "auto_set_font_size")):
            if hasattr(cell, "get_text") and _is(cell.get_facecolor(), white):
                cell.set_facecolor("none")
                if _is(cell.get_edgecolor(), black):
                    cell.set_edgecolor(ink)

    def _uncolor(self, figure):
        """Draws the way Matplotlib would, because the code picked a background."""
        matplotlib = sys.modules["matplotlib"]
        # Axis ticks are made when they're first drawn, so make them all now.
        figure.draw_without_rendering()

        def original(color):
            for ours, other in self._colors.originals.items():
                if _is(color, ours):
                    return (*other, *color[3:])
            return None

        parts = figure.findobj()
        for part in list(parts):
            # Matplotlib leaves these out of what it finds.
            for name in ("arrow_patch", "_bbox_patch", "_text", "pane", "line"):
                more = getattr(part, name, None)
                parts += [more] if hasattr(more, "findobj") else []
            grid = getattr(part, "_axinfo", {}).get("grid", {})
            grid["color"] = original(grid.get("color", ())) or grid.get("color")
        for part in parts:
            for name in (
                "color edgecolor facecolor markeredgecolor hatchcolor".split()
            ):
                get = getattr(part, f"get_{name}", None)
                if get is None or not hasattr(part, f"set_{name}"):
                    continue
                color = get()
                if getattr(color, "ndim", 1) == 2:
                    color = color[0] if len(color) == 1 else ()
                if original(color):
                    getattr(part, f"set_{name}")(original(color))
        # Hatching looks this up as it's drawn.
        if _is(matplotlib.rcParams["patch.edgecolor"], self._colors.ink):
            matplotlib.rcParams["patch.edgecolor"] = "black"
        for part in (figure, *figure.axes):
            if part.get_facecolor() == _Colors.CLEAR:
                part.set_facecolor("white")
        # A legend takes the axes' color, from the settings.
        inside = matplotlib.rcParams["axes.facecolor"]
        inside = "white" if inside == _Colors.CLEAR else inside
        for legend in figure.findobj(lambda artist: hasattr(artist, "get_frame")):
            if _is(legend.get_frame().get_facecolor(), self._colors.paper):
                legend.get_frame().set_facecolor(inside)

    # Showing values and figures.

    def _display(self, *values, **options):
        """Shows values before the code ends, like the function Jupyter has."""
        for value in values:
            self._show_value(value, self._rich)

    def _show_value(self, value, rich):
        if value is None:
            return
        self.flush_text()
        figures = self._open_figures()
        if _is_figure(value):
            # An open figure is about to show anyway, in its turn.
            if not any(value is figure for figure in figures + self._shown):
                self._send_figure(value)
            return
        # plt.plot() and friends return handles that say nothing next to the figure itself.
        if figures and _is_plot_handle(value):
            return
        details = {}
        if rich and callable(getattr(value, "_repr_html_", None)):
            html = value._repr_html_()
            if isinstance(html, str):
                details["html"] = html
        text = _clip(repr(value))
        if self._has_room(text):
            self.send("value", text=text, **details)

    def _open_figures(self):
        pyplot = sys.modules.get("matplotlib.pyplot")
        if pyplot is None or not hasattr(pyplot, "get_fignums"):
            return []
        return [pyplot.figure(number) for number in pyplot.get_fignums()]

    def show_figures(self):
        """Sends every open figure to the page and closes it."""
        self.flush_text()
        for figure in self._open_figures():
            self._send_figure(figure)
        self._close_figures()

    def _close_figures(self):
        pyplot = sys.modules.get("matplotlib.pyplot")
        if pyplot is not None and hasattr(pyplot, "close"):
            pyplot.close("all")

    def _send_figure(self, figure):
        if not self._has_room():
            return
        self._shown.append(figure)
        settings = sys.modules["matplotlib"].rcParams
        edge = settings["patch.edgecolor"]
        clear = self._color(figure)
        data = io.BytesIO()
        # Twice the figure's own resolution, so it's sharp on dense screens.
        figure.savefig(data, format="png", dpi=figure.dpi * 2, bbox_inches="tight")
        settings["patch.edgecolor"] = edge
        png = data.getvalue()
        self.send(
            "figure",
            data=base64.b64encode(png).decode(),
            width=int.from_bytes(png[16:20], "big") // 2,
            height=int.from_bytes(png[20:24], "big") // 2,
            clear=clear,
        )

    # Reporting errors.

    def _report(self, error):
        self.flush_text()
        self._close_figures()
        if isinstance(error, SystemExit):
            # As in a terminal, a message goes to stderr, and a number is only a status.
            if error.code is not None and not isinstance(error.code, int):
                self.send_text("stderr", f"{error.code}\n")
            return
        if isinstance(error, (KeyboardInterrupt, GeneratorExit)) or (
            type(error).__name__ == "CancelledError"
        ):
            self.send("interrupted")
            return
        if isinstance(error, _CantAsk):
            self.send("cant-ask", message=str(error))
            return
        missing = None
        if isinstance(error, ModuleNotFoundError) and error.name:
            # Pyodide adds install instructions meant for its own console.
            missing = error.name.partition(".")[0]
            if "\n" in str(error):
                error.msg = f"No module named {error.name!r}"
        try:
            message = str(error)
        except Exception:
            message = ""
        details = traceback.TracebackException.from_exception(error)
        self._trim(details)
        frames = details.stack
        line = frames[-1].lineno if frames else getattr(error, "lineno", None)
        text = "".join(details.format()).rstrip("\n")
        if len(message) > MAX_REPR:
            text = text.replace(message, _clip(message))
        self.send(
            "error",
            type=type(error).__name__,
            message=_clip(message),
            traceback=text[-MAX_OUTPUT:],
            line=line if isinstance(line, int) else None,
            missing=missing,
            standard=missing in sys.stdlib_module_names,
        )

    def _trim(self, details):
        """Keeps only the lines of a traceback that are in the reader's code."""
        details.stack = traceback.StackSummary.from_list(
            [frame for frame in details.stack if frame.filename in self._files]
        )
        for name in ("__cause__", "__context__"):
            earlier = getattr(details, name)
            if earlier is None:
                continue
            self._trim(earlier)
            # An earlier error that never touched the reader's code is a library's own business.
            if not earlier.stack:
                setattr(details, name, None)
        for inner in details.exceptions or ():
            self._trim(inner)


class _CantAsk(BaseException):
    """Ends a run, because code that asks for an answer rarely goes on without one."""


class _AwaitRuns(ast.NodeTransformer):
    """Turns asyncio.run(main()) into await main(), since an event loop is already running.

    That's only possible outside of functions, which is where scripts have it.
    """

    def visit_Call(self, node):
        self.generic_visit(node)
        function = node.func
        if (
            isinstance(function, ast.Attribute)
            and function.attr == "run"
            and isinstance(function.value, ast.Name)
            and function.value.id == "asyncio"
            and len(node.args) == 1
            and not isinstance(node.args[0], ast.Starred)
        ):
            return ast.copy_location(ast.Await(node.args[0]), node)
        return node

    def _leave(self, node):
        return node

    visit_FunctionDef = visit_AsyncFunctionDef = visit_ClassDef = visit_Lambda = _leave
    visit_ListComp = visit_SetComp = visit_DictComp = visit_GeneratorExp = _leave


def _explain_run(run):
    def explain(main, **options):
        # Another thread can still have a loop of its own.
        if asyncio._get_running_loop() is None:
            return run(main, **options)
        if inspect.iscoroutine(main):
            main.close()
        raise RuntimeError(
            "asyncio.run() doesn't work inside a function here. Use await instead."
        )

    return explain


def _cancel_tasks(module):
    """Ends the tasks a run left behind, when no later run can reach them."""
    try:
        tasks = asyncio.all_tasks() - {asyncio.current_task()}
    except RuntimeError:
        return
    for task in tasks:
        # Python 3.12 is the first that can say. Before that, they only go quiet.
        context = task.get_context() if hasattr(task, "get_context") else {}
        if context.get(_module) is module:
            task.cancel()


def _clip(text):
    return text if len(text) <= MAX_REPR else text[:MAX_REPR] + "..."


def _ends_with_semicolon(source, statement):
    lines = source.split("\n")[statement.end_lineno - 1 :]
    first = lines[0].encode()[statement.end_col_offset :].decode()
    return first.lstrip().startswith(";")


def _is(color, other):
    """Whether two colors are the same, whatever their opacity."""
    if color is None or isinstance(color, str) or len(color) < 3:
        return False
    return all(abs(a - b) < 0.0002 for a, b in zip(color, other[:3]))


def _is_figure(value):
    module = sys.modules.get("matplotlib.figure")
    return module is not None and isinstance(value, module.Figure)


def _is_plot_handle(value):
    if isinstance(value, (list, tuple)) or type(value).__name__ == "ndarray":
        items = itertools.islice(getattr(value, "flat", value), 20)
        return any(_is_plot_handle(item) for item in items)
    return type(value).__module__.startswith("matplotlib.")
