"""What runner.py reports, for code that prints, returns, asks, and fails."""

import asyncio
import builtins
import getpass
import io
import sys
import unittest

from helpers import BLOCK, RunnerTest


class Values(RunnerTest):
    def test_shows_the_value_of_the_last_line(self):
        self.assertEqual(self.values("x = 6\nx * 7"), ["42"])
        self.assertEqual(self.values("1\n2"), ["2"])

    def test_shows_nothing_when_there_is_nothing_to_show(self):
        for code in ("", "# only a comment", "x = 1", "None", "1;", "1 ; # x"):
            with self.subTest(code):
                self.assertEqual(self.kinds(code), [])

    def test_a_semicolon_counts_only_after_the_value(self):
        self.assertEqual(self.values("'é;'"), ["'é;'"])
        self.assertEqual(self.values("'é';"), [])
        self.assertEqual(self.values("1  # not this;"), ["1"])

    def test_keeps_what_shows_in_order(self):
        code = "print('a')\ndisplay('b', 3)\nprint('c')\n4"
        shown = "".join(event["text"] for event in self.run_code(code))
        self.assertEqual(shown, "a\n'b'3c\n4")

    def test_asks_for_html_only_when_the_block_wants_it(self):
        code = "class Table:\n    _repr_html_ = lambda self: '<b>1</b>'\n    __repr__ = lambda self: 'one'\n"
        (plain,) = self.run_code(f"{code}Table()")
        self.assertEqual(plain, {"kind": "value", "text": "one"})
        (rich,) = self.run_code(f"{code}Table()", rich=True)
        self.assertEqual(rich["html"], "<b>1</b>")
        (none,) = self.run_code(
            f"{code}Table._repr_html_ = lambda self: None\nTable()", rich=True
        )
        self.assertNotIn("html", none)

    def test_shortens_a_value_that_is_far_too_long(self):
        (text,) = self.values("'x' * 1_000_000")
        self.assertEqual(len(text), 50_003)
        self.assertTrue(text.endswith("x..."))


class Printing(RunnerTest):
    def test_tells_the_two_streams_apart(self):
        code = "import sys\nprint('out')\nprint('err', file=sys.stderr)"
        self.assertEqual(self.printed(code), "out\n")
        self.assertEqual(self.printed(code, "stderr"), "err\n")

    def test_sends_text_the_moment_it_is_written(self):
        # Code that hangs next can't send it later.
        sent = []
        builtins.look = lambda: sent.extend(self.events)
        self.addCleanup(delattr, builtins, "look")
        self.run_code("print('a', end='')\nlook()")
        self.assertEqual([event["text"] for event in sent], ["a"])

    def test_refuses_to_write_what_is_not_text(self):
        error = self.error("import sys\nsys.stdout.write(1)")
        self.assertEqual(error["message"], "write() argument must be str, not int")

    def test_uses_the_streams_of_a_host_that_has_its_own(self):
        streams = {"stdout": io.StringIO(), "stderr": io.StringIO()}
        self.start(streams=streams)
        self.assertEqual(self.kinds("print('a')\n1"), ["value"])
        self.assertEqual(streams["stdout"].getvalue(), "a\n")


class Limits(RunnerTest):
    def test_stops_sending_text_after_200_000_characters(self):
        events = self.run_code("for _ in range(500): print('x' * 999)")
        sent = sum(len(event.get("text", "")) for event in events)
        self.assertEqual(sent, 200_000)
        self.assertEqual(events[-1], {"kind": "cut", "limit": 200_000})
        # The next run starts from nothing.
        self.assertEqual(self.printed("print('again')"), "again\n")

    def test_stops_sending_values_after_1_000(self):
        kinds = self.kinds("for i in range(3000): display(i)")
        self.assertEqual(kinds, ["value"] * 1000 + ["cut"])

    def test_counts_the_text_of_values_too(self):
        kinds = self.kinds("for i in range(100): display('x' * 40_000)")
        self.assertEqual(kinds, ["value"] * 4 + ["cut"])

    def test_shortens_an_error_that_is_far_too_long(self):
        error = self.error("raise ValueError('x' * 1_000_000)")
        self.assertLess(len(error["message"]), 51_000)
        self.assertLess(len(error["traceback"]), 51_000)


class Errors(RunnerTest):
    def test_says_what_went_wrong_and_where(self):
        error = self.error("def f():\n    return 1 / 0\n\nf()")
        self.assertEqual(error["type"], "ZeroDivisionError")
        self.assertEqual(error["message"], "division by zero")
        self.assertEqual(error["line"], 2)
        self.assertIsNone(error["missing"])
        self.assertIn("return 1 / 0", error["traceback"])

    def test_leaves_out_lines_that_are_not_the_readers(self):
        error = self.error("import json\njson.loads('{')")
        files = [line for line in error["traceback"].split("\n") if "File " in line]
        self.assertEqual(files, [f'  File "{BLOCK}", line 2, in <module>'])

    def test_says_where_code_does_not_parse(self):
        error = self.error("x = 1\nx = = 2")
        self.assertEqual((error["type"], error["line"]), ("SyntaxError", 2))
        self.assertIn("x = = 2", error["traceback"])

    def test_shows_what_ran_before_the_error(self):
        self.assertEqual(self.kinds("print('a')\ndisplay(1)\n1 / 0")[-2:], ["value", "error"])

    def test_keeps_an_earlier_error_only_if_it_is_the_readers(self):
        own = self.error("try:\n    1 / 0\nexcept ZeroDivisionError as e:\n    raise ValueError('b') from e")
        self.assertIn("ZeroDivisionError", own["traceback"])
        library = {}
        source = "def find():\n    try: {}['Io']\n    except KeyError: raise ValueError('b')"
        exec(compile(source, "library.py", "exec"), library)
        builtins.find = library["find"]
        self.addCleanup(delattr, builtins, "find")
        theirs = self.error("find()")
        self.assertIn("ValueError: b", theirs["traceback"])
        self.assertNotIn("KeyError", theirs["traceback"])

    def test_shows_each_error_in_a_group(self):
        error = self.error("raise ExceptionGroup('two', [ValueError('a'), TypeError('b')])")
        self.assertIn("ValueError: a", error["traceback"])
        self.assertIn("TypeError: b", error["traceback"])

    def test_survives_an_error_that_can_not_say_what_it_is(self):
        code = "class Odd(Exception):\n    def __str__(self): raise RuntimeError\nraise Odd"
        self.assertEqual(self.error(code)["message"], "")

    def test_names_the_module_that_is_missing(self):
        error = self.error("import moons_of_jupiter.io")
        self.assertEqual(error["missing"], "moons_of_jupiter")
        self.assertFalse(error["standard"])
        standard = self.error("raise ModuleNotFoundError('No', name='tkinter')")
        self.assertTrue(standard["standard"])

    def test_leaves_out_how_pyodide_says_to_install_a_module(self):
        code = "raise ModuleNotFoundError('The module is not installed.\\nCall micropip', name='rich')"
        self.assertEqual(self.error(code)["message"], "No module named 'rich'")

    def test_ends_quietly_when_code_exits(self):
        self.assertEqual(self.printed("import sys\nsys.exit('bad input')", "stderr"), "bad input\n")
        self.assertEqual(self.kinds("raise SystemExit(3)"), [])
        self.assertEqual(self.kinds("raise SystemExit"), [])

    def test_says_when_code_was_interrupted(self):
        self.assertEqual(self.kinds("raise KeyboardInterrupt"), ["interrupted"])

    def test_shows_the_lines_of_the_right_session(self):
        self.run_code("def f():\n    raise ValueError('mine')", "<block 1>", session="a")
        self.run_code("x = 1\ny = 2  # not mine", "<block 1>", session="b")
        error = self.error("f()", filename="<block 2>", session="a")
        self.assertIn("raise ValueError('mine')", error["traceback"])
        self.assertNotIn("not mine", error["traceback"])


class Sessions(RunnerTest):
    def test_starts_fresh_without_a_session(self):
        self.run_code("moon = 'Io'")
        self.assertEqual(self.error("moon")["type"], "NameError")

    def test_shares_variables_within_one(self):
        self.run_code("moon = 'Io'", session="a")
        self.assertEqual(self.values("moon", session="a"), ["'Io'"])
        self.assertEqual(self.error("moon", session="b")["type"], "NameError")

    def test_keeps_what_a_run_defined_before_its_error(self):
        self.error("moon = 'Io'\n1 / 0", session="a")
        self.assertEqual(self.values("moon", session="a"), ["'Io'"])

    def test_code_is_the_main_module(self):
        code = "import pickle\nclass Moon: pass\ntype(pickle.loads(pickle.dumps(Moon()))) is Moon"
        self.assertEqual(self.values(code), ["True"])
        self.assertEqual(self.values("__name__"), ["'__main__'"])

    def test_puts_everything_back_after_a_run(self):
        def now():
            return (
                *(sys.stdout, sys.stderr, sys.modules["__main__"]),
                *(builtins.input, getpass.getpass, asyncio.run),
                hasattr(builtins, "display"),
            )

        before = now()
        for code in ("1", "1 / 0", "await __import__('asyncio').sleep(0)", "raise SystemExit"):
            with self.subTest(code):
                self.run_code(code)
                self.assertEqual(now(), before)


class Waiting(RunnerTest):
    MAIN = "import asyncio\nasync def main():\n    await asyncio.sleep(0)\n    return 'done'\n"

    def test_awaits_outside_of_functions(self):
        self.assertEqual(self.values(f"{self.MAIN}await main()"), ["'done'"])
        self.assertEqual(self.printed(f"{self.MAIN}print(await main())"), "done\n")

    def test_runs_asyncio_run_where_scripts_have_it(self):
        self.assertEqual(self.values(f"{self.MAIN}asyncio.run(main())"), ["'done'"])
        guarded = f"{self.MAIN}if __name__ == '__main__':\n    print(asyncio.run(main()))"
        self.assertEqual(self.printed(guarded), "done\n")

    def test_says_what_to_write_instead_inside_a_function(self):
        code = f"{self.MAIN}def go():\n    asyncio.run(main())\nawait asyncio.sleep(0)\ngo()"
        self.assertEqual(
            self.error(code)["message"],
            "asyncio.run() doesn't work inside a function here. Use await instead.",
        )

    TICK = "import asyncio\nasync def tick():\n    for i in range(9):\n        print('tick', i)\n        await asyncio.sleep(0)\ntask = asyncio.create_task(tick())\nawait asyncio.sleep(0)"
    WAIT = "import asyncio\nfor _ in range(20): await asyncio.sleep(0)\nprint('mine')"

    def test_ends_a_task_that_outlives_its_block(self):
        builtins.left = []
        self.addCleanup(delattr, builtins, "left")
        self.assertIn("tick 0", self.printed(f"{self.TICK}\nleft.append(task)"))
        self.assertEqual(self.printed(self.WAIT), "mine\n")
        self.assertTrue(builtins.left[0].cancelled())

    def test_a_session_keeps_its_tasks_but_not_in_another_block(self):
        self.run_code(self.TICK, session="a")
        self.assertEqual(self.printed(self.WAIT), "mine\n")
        self.assertEqual(self.printed("await task", session="a"), "")
        self.run_code(self.TICK, session="a")
        self.assertIn("tick 8", self.printed("await task", session="a"))


class Questions(RunnerTest):
    def test_asks_and_goes_on_with_the_answer(self):
        self.answers = ["Io", "secret"]
        code = "import getpass\nprint(input('Moon? '), getpass.getpass())"
        self.assertEqual(self.printed(code), "Io secret\n")
        self.assertEqual(self.asked, [("Moon? ", False), ("Password: ", True)])

    def test_stop_ends_the_run(self):
        self.answers = [None]
        self.assertEqual(self.kinds("input()\nprint('no')"), ["interrupted"])

    # Each of these catches every error, or never stops asking.
    STUBBORN = {
        "a loop with a bare except": "while True:\n    try:\n        n = int(input())\n        break\n    except:\n        print('Not a number')",
        "one inside another": "while True:\n    try:\n        try:\n            input()\n        except BaseException:\n            pass\n    except: pass",
        "a function": "def ask():\n    try:\n        return input()\n    except BaseException:\n        return 'Io'\nprint(ask())",
        "a coroutine": "import asyncio\nasync def ask():\n    while True:\n        try: input()\n        except: await asyncio.sleep(0)\nawait ask()",
        "suppress": "import contextlib\nwith contextlib.suppress(BaseException):\n    input()",
    }

    def test_ends_the_run_where_nobody_can_be_asked(self):
        for name, code in self.STUBBORN.items():
            with self.subTest(name):
                self.answers = [NotImplementedError("Can't ask here.")]
                last = self.run_code(code, session="a")[-1]
                self.assertEqual(last, {"kind": "cant-ask", "message": "Can't ask here."})
                # The next run isn't held to it.
                fine = "try:\n    1 / 0\nexcept:\n    print('fine')"
                self.assertEqual(self.printed(fine, session="a"), "fine\n")

    def test_leaves_input_alone_for_a_host_that_has_its_own(self):
        self.start()
        own = builtins.input
        self.addCleanup(setattr, builtins, "input", own)
        builtins.input = lambda prompt="": "from the host"
        self.assertEqual(self.values("input()"), ["'from the host'"])


if __name__ == "__main__":
    unittest.main()
