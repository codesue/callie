import { describe, expect, it } from "vitest";
import { tokenize } from "../../src/highlight.ts";
import { packageName, parsePackages } from "../../src/packages.ts";
import { dedent, megabytes, overwrite, writeText } from "../../src/text.ts";

describe("dedent", () => {
	it("removes shared indentation and the blank lines around the code", () => {
		expect(dedent("\n    def f():\n        return 1\n\n    f()\n  ")).toBe(
			"def f():\n    return 1\n\nf()",
		);
	});

	it("keeps code that starts at the margin", () => {
		expect(dedent("if x:\n    y")).toBe("if x:\n    y");
	});

	it("handles code that starts right after its tag in tidy HTML", () => {
		expect(dedent("import numpy as np\n    np.arange(3)\n  ")).toBe(
			"import numpy as np\nnp.arange(3)",
		);
		expect(dedent("# Two moons\n\n      moons = 2\n      moons")).toBe(
			"# Two moons\n\nmoons = 2\nmoons",
		);
		expect(
			dedent("for i in x:  # each\n        print(i)\n    print('done')"),
		).toBe("for i in x:  # each\n    print(i)\nprint('done')");
		expect(dedent("moons = {\n        'Io': 1,\n    }\n    moons")).toBe(
			"moons = {\n    'Io': 1,\n}\nmoons",
		);
	});

	it("leaves code alone when the indentation is Python's own", () => {
		for (const code of [
			"def f():\n    return 1",
			"def f():  # one\n    return 1",
			"moons = {\n    'Io': 1,\n    'Europa': 2}",
			"print(1,\n      2)",
			"total = 1 + \\\n    2",
			'text = """Io\n    Europa"""',
			"text = '''\n    Io\n    '''",
			"if x:\n    y\nelse:\n    z",
		])
			expect(dedent(code)).toBe(code);
	});

	it("handles code that's empty or only spaces", () => {
		expect(dedent("")).toBe("");
		expect(dedent("  \n  ")).toBe("");
	});
});

describe("writeText", () => {
	it("redraws a line after a carriage return", () => {
		const { finished, line } = writeText("", "10%\r20%");
		expect(finished).toBe("");
		expect(overwrite(line)).toBe("20%");
		expect(writeText(line, "\rdone\n")).toEqual({
			finished: "done\n",
			line: "",
		});
	});

	it("keeps what a shorter line doesn't cover, as a terminal does", () => {
		expect(overwrite("abcdef\rxy")).toBe("xycdef");
	});

	it("drops color codes", () => {
		expect(writeText("", "\u001b[31mred\u001b[0m\n").finished).toBe("red\n");
	});
});

describe("tokenize", () => {
	const kinds = (code: string) => tokenize(code).filter(([, kind]) => kind);

	it("finds comments, strings, keywords, numbers, and names", () => {
		expect(kinds('def f(x):  # a "note"\n    return f"{x}" + 1.5e3')).toEqual([
			["def", "keyword"],
			["f", "function"],
			['# a "note"', "comment"],
			["return", "keyword"],
			['f"{x}"', "string"],
			["1.5e3", "number"],
		]);
	});

	it("keeps triple-quoted strings together, even unfinished", () => {
		expect(kinds('x = """a\n# b\n"""')).toEqual([['"""a\n# b\n"""', "string"]]);
		expect(kinds("'''open\nend")).toEqual([["'''open\nend", "string"]]);
	});

	it("ends an unfinished string at its line", () => {
		expect(kinds("a = 'open\nreturn")).toEqual([
			["'open", "string"],
			["return", "keyword"],
		]);
	});

	it("doesn't color parts of names", () => {
		expect(kinds("informal = x1 + r")).toEqual([]);
	});

	it("loses nothing", () => {
		const code = "class A:\n\tx = b'\\'' # é\n\n0x1F_f, 1_000.5j; é = 'ü'";
		expect(
			tokenize(code)
				.map(([text]) => text)
				.join(""),
		).toBe(code);
	});

	it("stays fast on long unfinished strings", () => {
		const started = performance.now();
		tokenize(`x = """${"\\a\"'".repeat(20_000)}`);
		expect(performance.now() - started).toBeLessThan(500);
	});
});

describe("parsePackages", () => {
	const PAGE = "https://example.com/guide/";
	it("splits on spaces and commas", () => {
		expect(parsePackages("numpy, pandas\n  matplotlib", PAGE)).toEqual([
			"numpy",
			"pandas",
			"matplotlib",
		]);
		expect(parsePackages(null, PAGE)).toEqual([]);
	});

	it("keeps version ranges whole", () => {
		expect(parsePackages("rich>=13, <15 numpy == 2.0", PAGE)).toEqual([
			"rich>=13,<15",
			"numpy==2.0",
		]);
	});

	it("keeps URLs whole", () => {
		const url = "https://example.com/a/moons-1.0-py3-none-any.whl";
		expect(parsePackages(`numpy ${url}`, PAGE)).toEqual(["numpy", url]);
		expect(packageName(url)).toBe("moons");
	});

	it("resolves a wheel's address against the page's", () => {
		expect(parsePackages("../wheels/moons-1.0-py3-none-any.whl", PAGE)).toEqual(
			["https://example.com/wheels/moons-1.0-py3-none-any.whl"],
		);
	});

	it("names a requirement", () => {
		expect(packageName("scikit-learn>=1.5")).toBe("scikit-learn");
		expect(packageName("rich[jupyter]~=13.0")).toBe("rich");
	});
});

it("shows sizes in megabytes", () => {
	expect(megabytes(6_238_850)).toBe("6.2");
});
