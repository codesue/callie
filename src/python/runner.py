"""Runs a reader's code and reports what it prints, returns, draws, or raises.

The same file runs inside Pyodide and inside a Jupyter kernel, so a block
behaves the same way in both. The host passes `emit`, a function that takes
one JSON string for each event. It can also pass `streams`, files by the names
"stdout" and "stderr", if it has a better way to send text.
"""

import ast
import asyncio
import base64
import builtins
import contextvars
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

MAX_OUTPUT = 200_000
MAX_REPR = 50_000

BACKEND = "callie_matplotlib"
BACKEND_SOURCE = """
from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas

def show(*args, **kwargs):
    runner.show_figures()
"""


class _BackendFinder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    """Lets Matplotlib import our backend, which sends figures to the page."""

    def __init__(self, runner):
        self.runner = runner

    def find_spec(self, name, path=None, target=None):
        if name == BACKEND:
            return importlib.util.spec_from_loader(name, self)
        return None

    def exec_module(self, module):
        module.runner = self.runner
        exec(BACKEND_SOURCE, module.__dict__)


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
    def __init__(self, emit, streams=None):
        self._emit = emit
        self._streams = streams or {}
        self._sessions = {}
        self._sources = {}
        self._files = set()
        self._written = 0
        self._current = None
        self._shown = []
        sys.meta_path.insert(0, _BackendFinder(self))
        os.environ["MPLBACKEND"] = f"module://{BACKEND}"

    # What the host calls.

    def start(self, source, filename, session=None, rich=False):
        """Runs `source`. Returns a coroutine to await only if the code uses top-level await."""
        self._written = 0
        self._shown = []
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
            asyncio.run,
        )
        sys.stdout = _Stream(self, "stdout")
        sys.stderr = _Stream(self, "stderr")
        sys.modules["__main__"] = module
        builtins.input = _no_input
        asyncio.run = _explain_run(asyncio.run)
        self._current = module
        _module.set(module)
        self._close_figures()

        def undo():
            self.flush_text()
            self._close_figures()
            if module not in self._sessions.values():
                _cancel_tasks(module)
            _module.set(None)
            sys.stdout, sys.stderr, main, builtins.input, asyncio.run = before
            if main is not None:
                sys.modules["__main__"] = main

        return undo

    # Showing values and figures.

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
        text = repr(value)
        if len(text) > MAX_REPR:
            text = text[:MAX_REPR] + "..."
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
        self._shown.append(figure)
        data = io.BytesIO()
        # Twice the figure's own resolution, so it's sharp on dense screens.
        figure.savefig(data, format="png", dpi=figure.dpi * 2, bbox_inches="tight")
        png = data.getvalue()
        self.send(
            "figure",
            data=base64.b64encode(png).decode(),
            width=int.from_bytes(png[16:20], "big") // 2,
            height=int.from_bytes(png[20:24], "big") // 2,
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
        self.send(
            "error",
            type=type(error).__name__,
            message=message,
            traceback="".join(details.format()).rstrip("\n"),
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


def _ends_with_semicolon(source, statement):
    lines = source.split("\n")[statement.end_lineno - 1 :]
    first = lines[0].encode()[statement.end_col_offset :].decode()
    return first.lstrip().startswith(";")


def _is_figure(value):
    module = sys.modules.get("matplotlib.figure")
    return module is not None and isinstance(value, module.Figure)


def _is_plot_handle(value):
    if isinstance(value, (list, tuple)) or type(value).__name__ == "ndarray":
        items = itertools.islice(getattr(value, "flat", value), 20)
        return any(_is_plot_handle(item) for item in items)
    return type(value).__module__.startswith("matplotlib.")


def _no_input(prompt=""):
    raise RuntimeError(
        "input() can't ask questions here. Set the value in the code instead."
    )
