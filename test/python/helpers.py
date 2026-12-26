"""Runs code with runner.py in ordinary Python, the way a block's host does."""

import asyncio
import contextlib
import io
import json
import os
import sys
import unittest
from pathlib import Path

if sys.version_info < (3, 12):
    sys.exit("These tests need Python 3.12 or later, as sys.monitoring does.")

# A computer can have Matplotlib settings of its own, which would change figures.
os.environ["MATPLOTLIBRC"] = os.devnull

sys.path.insert(0, str(Path(__file__).parents[2] / "src/python"))
from runner import Runner  # noqa: E402

BLOCK = "<this block>"


class RunnerTest(unittest.TestCase):
    """Each test gets a runner that hasn't run anything yet."""

    def setUp(self):
        # What a host's ask() does: takes a prompt and whether it's secret.
        self.asked = []
        self.answers = []
        self.events = []
        self.start(ask=self.ask)

    def start(self, **options):
        finders = list(sys.meta_path)
        self.addCleanup(sys.meta_path.__setitem__, slice(None), finders)
        self.runner = Runner(self.emit, **options)
        self.loop = asyncio.new_event_loop()
        self.addCleanup(self.loop.close)

    def emit(self, event):
        self.events.append(json.loads(event))

    def ask(self, prompt, secret):
        self.asked.append((prompt, secret))
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    def run_code(self, code, filename=BLOCK, **options):
        """Runs some code to its end, and returns the events it sent."""
        self.events = []
        pending = self.runner.start(code, filename, **options)
        if pending is not None:
            # A task that's left behind can print once more, which goes to the host.
            with contextlib.redirect_stdout(io.StringIO()):
                self.loop.run_until_complete(pending)
        return self.events

    def kinds(self, code, **options):
        return [event["kind"] for event in self.run_code(code, **options)]

    def printed(self, code, stream="stdout", **options):
        return "".join(
            event["text"]
            for event in self.run_code(code, **options)
            if event["kind"] == "text" and event["stream"] == stream
        )

    def values(self, code, **options):
        return [
            event["text"]
            for event in self.run_code(code, **options)
            if event["kind"] == "value"
        ]

    def error(self, code, **options):
        """The one error that some code ends with."""
        events = self.run_code(code, **options)
        self.assertEqual([event["kind"] for event in events][-1:], ["error"], events)
        return events[-1]
