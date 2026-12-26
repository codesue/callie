// Uses Callie in the real Safari on a Mac, the way a reader would. With --iphone, it
// uses Safari on a simulated iPhone, which comes with Xcode. Playwright can't open
// Safari, so this talks to safaridriver, which comes with it. Before the first time,
// run: sudo safaridriver --enable

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SITE = "http://localhost:4173";
const DRIVER = "http://localhost:4445";
const onPhone = process.argv.includes("--iphone");

/** In milliseconds. The first run on a page starts Python, which is slow on CI. */
const PATIENCE = 60_000;

/** The keys that WebDriver has numbers for. */
const KEY = {
	tab: "\uE004",
	return: "\uE006",
	shift: "\uE008",
	end: "\uE010",
};

const ISOLATED = {
	"cross-origin-opener-policy": "same-origin",
	"cross-origin-embedder-policy": "require-corp",
};

/** The policy in docs/runtimes.md, for a site with its own copy of Pyodide. */
const POLICY = {
	"content-security-policy":
		"script-src 'self' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'self'; img-src 'self' data:",
};

// ---------- The browser ----------

let session = "";

async function ask(
	method: string,
	address: string,
	body?: unknown,
): Promise<unknown> {
	const response = await fetch(DRIVER + address, {
		signal: AbortSignal.timeout(100_000),
		method,
		...(body ? { body: JSON.stringify(body) } : {}),
	});
	const { value } = (await response.json()) as {
		value: { error?: string; message?: string } | null;
	};
	if (!response.ok) throw new Error(`${value?.error}: ${value?.message}`);
	return value;
}

/** Runs JavaScript in the page. `all` is the page's blocks, and `at(i)` is what's in one. */
function look<T>(script: string): Promise<T> {
	return ask("POST", `${session}/execute/sync`, {
		script: `const all = document.querySelectorAll("callie-py");
const at = (index, part) => all[index].shadowRoot.querySelector(part);
return ${script};`,
		args: [],
	}) as Promise<T>;
}

/** Looks until it sees what it should, and says what it saw if that never happens. */
async function expect(script: string, wanted: string | boolean): Promise<void> {
	const end = Date.now() + PATIENCE;
	let seen: unknown;
	do {
		seen = await look(script);
		if (seen === wanted) return;
		await wait(100);
	} while (Date.now() < end);
	throw new Error(
		`${script}\n  expected ${JSON.stringify(wanted)}\n  found    ${JSON.stringify(seen)}`,
	);
}

/** Every word of a block's output, with any space between them. */
const output = (index = 0) =>
	`at(${index}, ".output").innerText.trim().replace(/\\s+/g, " ")`;
const status = (index = 0) => `at(${index}, ".status").innerText.trim()`;

/** Presses part of a block, with the mouse or a finger. */
async function press(part: string, index = 0): Promise<void> {
	const origin = await look(
		`(at(${index}, "${part}").scrollIntoView({ block: "nearest" }), at(${index}, "${part}"))`,
	);
	await ask("POST", `${session}/actions`, {
		actions: [
			{
				type: "pointer",
				id: "pointer",
				parameters: { pointerType: onPhone ? "touch" : "mouse" },
				actions: [
					{ type: "pointerMove", origin, x: 0, y: 0 },
					{ type: "pointerDown", button: 0 },
					{ type: "pointerUp", button: 0 },
				],
			},
		],
	});
	// On an iPhone, the finger stays down until this.
	await ask("DELETE", `${session}/actions`);
}

/** Presses these keys one after another. An array is keys pressed together. */
async function keys(...presses: (string | string[])[]): Promise<void> {
	const actions = presses.flatMap((press) => {
		const together = typeof press === "string" ? [press] : press;
		return [
			...together.map((value) => ({ type: "keyDown", value })),
			...together.toReversed().map((value) => ({ type: "keyUp", value })),
		];
	});
	await ask("POST", `${session}/actions`, {
		actions: [{ type: "key", id: "keyboard", actions }],
	});
}

/**
 * Types in the field that has the keyboard. The driver's keys don't type on an iPhone,
 * so there the text goes in the way its own keyboard puts it.
 */
async function type(text: string): Promise<void> {
	if (onPhone)
		await look(`document.execCommand("insertText", false, "${text}")`);
	else await keys(...text);
}

/** Answers the question that a block asks. */
async function answer(text: string, index = 0): Promise<void> {
	await expect(`!!at(${index}, ".answer:focus")`, true);
	await type(text);
	if (onPhone) await press(".enter", index);
	else await keys(KEY.return);
}

/** Opens a page with these blocks, each one a list of attributes and some code. */
async function open(
	blocks: [attributes: string, code: string][],
	headers: Record<string, string> = {},
): Promise<void> {
	const escaped = (code: string) =>
		code.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
	const html = `<!DOCTYPE html>
<html lang="en"><meta charset="utf-8"><title>Test page</title>
<meta name="viewport" content="width=device-width">
<meta name="callie-pyodide-src" content="${SITE}/pyodide/">
<script type="module" src="/dist/callie.js"></script>
${blocks.map(([attributes, code]) => `<callie-py ${attributes}><pre><code>${escaped(code)}</code></pre></callie-py>`).join("\n")}
<input id="after" aria-label="After the blocks">
</html>`;
	const kept = await fetch(`${SITE}/pages/`, {
		method: "POST",
		body: JSON.stringify({ html, headers }),
	});
	await ask("POST", `${session}/url`, { url: SITE + (await kept.text()) });
	await expect("all.length > 0 && !!all[0].shadowRoot", true);
}

// ---------- What a reader does ----------

const tests: Record<string, () => Promise<void>> = {
	"TRIAL: too wide is seen": async () => {
		await open([["", "1"]]);
		const all3 = "[document.scrollingElement.scrollWidth, innerWidth, screen.width, visualViewport.scale]";
		console.log("  before", await look(all3));
		await look(`(document.body.insertAdjacentHTML("afterbegin", '<div style="width:900px">wide</div>'), 1)`);
		await wait(500);
		console.log("  scale after", await look(all3));
	},
	"runs code, then runs it again after an edit": async () => {
		await open([["", "6 * 7"]]);
		await press(".run");
		await expect(output(), "42");
		await press(".code");
		if (onPhone) {
			await expect('!!at(0, ".input:focus")', true);
			await type("0");
			await press(".run");
			await expect(output(), "420");
			await press(".reset");
			await expect("all[0].code", "6 * 7");
			return;
		}
		await keys(KEY.end, "0", [KEY.shift, KEY.return]);
		await expect(output(), "420");
		// Tab moves on, and never types a tab. Safari skips buttons unless a setting
		// says not to, so it goes to Run or to the field after the block.
		await keys(KEY.tab);
		await expect(
			'!!all[0].shadowRoot.activeElement?.closest(".cm-editor")',
			false,
		);
		await expect("all[0].code", "6 * 70");
	},

	"fits the screen": async () => {
		await open([["", `print("${"Io ".repeat(60)}")`]]);
		await press(".run");
		await expect(`${output()}.startsWith("Io Io")`, true);
		await expect(
			"document.scrollingElement.scrollWidth <= Math.min(innerWidth, screen.width)",
			true,
		);
	},

	"copies the code": async () => {
		await open([["", "6 * 7"]]);
		await press(".copy");
		await expect(`at(0, ".spoken[role=status]").textContent`, "Copied.");
	},

	"stops a loop, again and again": async () => {
		await open([
			["", "while True: pass"],
			["", "print('fine')"],
		]);
		for (let time = 0; time < 3; time++) {
			await press(".run");
			await expect("all[0].state", "running");
			await wait(500);
			await press(".run");
			await expect(status(), "Stopped");
			await press(".run", 1);
			await expect(output(1), "fine");
			await press(".reset", 1);
		}
	},

	"hears about a request that fails": async () => {
		await open([
			[
				"",
				`from js import fetch
from pyodide.code import run_js
try:
    await fetch("http://localhost:1/")
except Exception as error:
    print(type(error).__name__)
try:
    await run_js("import('http://localhost:1/moons.js')")
except Exception as error:
    print(type(error).__name__)`,
			],
			[
				'packages="http://localhost:1/moons-1.0-py3-none-any.whl"',
				"import moons",
			],
		]);
		await press(".run");
		await expect(output(), "JsException JsException");
		await press(".run", 1);
		await expect(
			output(1),
			"Couldn't download moons. Check your connection, then press Run to try again.",
		);
	},

	"shows a figure and an HTML table under the documented policy": async () => {
		await open(
			[
				[
					'packages="matplotlib"',
					"import matplotlib.pyplot as plt\nplt.plot([1, 2]);",
				],
				[
					"rich-output",
					"class Table:\n    def _repr_html_(self): return '<table><tr><td>Io</td></tr></table>'\nTable()",
				],
			],
			POLICY,
		);
		await press(".run");
		await expect('at(0, ".output img")?.naturalWidth > 0', true);
		await press(".run", 1);
		await expect(
			'at(1, ".output iframe")?.contentDocument.body.innerText.trim() ?? ""',
			"Io",
		);
	},

	"asks a question, or says why it can't": async () => {
		await open([["", 'name = input("Your name? ")\nprint("Hi,", name)']]);
		const canWait = await look<boolean>('"Suspending" in WebAssembly');
		await press(".run");
		if (!canWait) {
			await expect(
				output(),
				"input() can't ask questions in this browser. Try a newer one, or set the value in the code.",
			);
			return;
		}
		await answer("Io");
		await expect(output(), "Your name? Io Hi, Io");
	},

	"asks, stops, and keeps variables on an isolated page": async () => {
		await open(
			[
				['session="moons"', 'name = input("Your name? ")'],
				['session="moons"', "while True: pass"],
				['session="moons"', "name"],
			],
			ISOLATED,
		);
		await expect("crossOriginIsolated", true);
		await press(".run");
		await answer("Io");
		await expect("all[0].state", "idle");
		await press(".run", 1);
		await expect("all[1].state", "running");
		await wait(500);
		await press(".run", 1);
		await expect("all[1].state", "idle");
		await press(".run", 2);
		await expect(output(2), "'Io'");
	},
};

// ---------- Running them ----------

const started: ChildProcess[] = [];

/** Starts a server and waits until it answers. */
async function start(
	command: string,
	args: string[],
	address: string,
): Promise<void> {
	const child = spawn(command, args, { cwd: root, stdio: "inherit" });
	started.push(child);
	let problem: Error | undefined;
	child.on("error", (error) => {
		problem = error;
	});
	for (let tries = 0; tries < 100; tries++) {
		if (problem) throw problem;
		if (await fetch(address).catch(() => undefined)) return;
		await wait(100);
	}
	throw new Error(`${command} didn't start.`);
}

/** Starts the newest simulated iPhone here, opens Safari on it, and returns its ID. */
function startPhone(): string {
	const run = (command: string, ...args: string[]) =>
		execFileSync(command, args, { encoding: "utf8" });
	const simctl = (...args: string[]) => run("xcrun", "simctl", ...args);
	const { devices } = JSON.parse(
		simctl("list", "devices", "available", "--json"),
	) as { devices: Record<string, { name: string; udid: string }[]> };
	console.log(run("sh", "-c", "sysctl hw.memsize hw.ncpu; xcode-select -p; sw_vers -productVersion"));
	const phone = Object.keys(devices)
		.filter((system) => system.includes(process.env.IOS ?? ""))
		.filter((system) => system.includes("iOS"))
		.sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
		.flatMap((system) => devices[system] ?? [])
		.findLast(({ name }) => /^iPhone \d+$/.test(name));
	if (!phone) throw new Error("Xcode has no iPhone to simulate.");
	// The driver gives up if it has to wait for either of these.
	simctl("bootstatus", phone.udid, "-b");
	// Xcode 27 has DeviceHub in place of the Simulator app.
	const xcode = run("xcode-select", "-p").trim();
	const app = [
		`${xcode}/Applications/Simulator.app`,
		`${xcode}/../Applications/DeviceHub.app`,
	].find(existsSync);
	console.log("booted", new Date().toISOString().slice(11, 19));
	if (app && process.env.OPEN) run("open", app, "--args", "-CurrentDeviceUDID", phone.udid);
	// Safari's tips for a new phone would get the first few taps.
	const tips = ["com.apple.TipKit.HideAllTips", "-bool", "YES"];
	const safari = "com.apple.mobilesafari";
	simctl("spawn", phone.udid, "defaults", "write", safari, ...tips);
	simctl("launch", phone.udid, safari);
	console.log("phone is up", phone.name, app, execFileSync("uptime", { encoding: "utf8" }).trim());
	return phone.udid;
}

/** Opens Safari, and says which one it is. */
async function connect(phone: string | undefined): Promise<string> {
	const wanted = phone && {
		platformName: "iOS",
		"safari:useSimulator": true,
		...(process.env.ASK === "udid" ? { "safari:deviceUDID": phone } : { "safari:deviceType": "iPhone" }),
	};
	const { sessionId, capabilities } = (await ask("POST", "/session", {
		capabilities: { alwaysMatch: { browserName: "safari", ...wanted } },
	})) as { sessionId: string; capabilities: Record<string, string> };
	session = `/session/${sessionId}`;
	const on = phone ? ` on ${capabilities["safari:deviceName"]}` : "";
	return `Safari ${capabilities.browserVersion}${on}`;
}

let failures = 0;
try {
	await start(
		"node",
		[path.join(root, "scripts/serve.ts")],
		`${SITE}/dist/callie.js`,
	);
	await start("safaridriver", ["-p", "4445"], `${DRIVER}/status`);
	const phone = onPhone ? startPhone() : undefined;
	// A phone that has only just started can take a few tries.
	for (let tries = 1; !session; tries++) {
		try {
			console.log(await connect(phone));
		} catch (error) {
			console.log("TRIAL try", tries, new Date().toISOString().slice(11, 19), String(error).slice(0, 250), execFileSync("sh", ["-c", "uptime; sysctl vm.swapusage; memory_pressure | tail -1"], { encoding: "utf8" }).replaceAll("\n", " "));
			if (!phone || tries === 8) throw error;
			await wait(10_000);
		}
	}
	for (const [name, test] of Object.entries(tests)) {
		const from = Date.now();
		try {
			await test();
			console.log(`✓ ${name} (${((Date.now() - from) / 1000).toFixed(1)}s)`);
		} catch (error) {
			failures++;
			console.error(`✘ ${name}\n  ${error}`);
		}
	}
} finally {
	if (session) await ask("DELETE", session).catch(() => {});
	for (const child of started) child.kill();
}
if (failures) {
	console.error(`${failures} of ${Object.keys(tests).length} failed.`);
	process.exitCode = 1;
}
