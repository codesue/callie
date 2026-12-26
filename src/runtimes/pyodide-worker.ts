// The worker that holds Python. It's bundled into callie-pyodide.js as text and
// started from a blob, because browsers block workers from another origin.

import type { PyodideAPI } from "pyodide";
import { packageName } from "../packages.ts";
import { PYODIDE_FILES } from "../pyodide.generated.ts";
import runnerSource from "../python/runner.py";
import { waitForAnswer } from "./answer.ts";
import { interruptBuffer } from "./interrupt.ts";
import { MOST_TEXT, type RunEvent, type RunRequest } from "./types.ts";

export type ToWorker =
	| {
			type: "start";
			url: string;
			interrupt?: Int32Array | undefined;
			memory?: SharedArrayBuffer | undefined;
	  }
	| { type: "run"; id: number; request: RunRequest }
	/** What the reader typed. Undefined means they pressed Stop. */
	| { type: "answer"; text: string | undefined };

export type FromWorker =
	| { type: "ready" }
	| {
			type: "loading";
			label: string;
			next: string | undefined;
			loaded: number;
			total: number;
	  }
	| { type: "broken"; detail: string; id?: number }
	| { type: "event"; id: number; event: RunEvent }
	| { type: "ask"; id: number; prompt: string; secret: boolean }
	| { type: "done"; id: number; failed: boolean };

type Start = (
	code: string,
	filename: string,
	session: string | undefined,
	rich: boolean,
	ink: string,
	paper: string,
) => PromiseLike<unknown> | undefined;

interface Runner {
	/** Called this way, Python can wait for JavaScript, in browsers that can do that. */
	start: Start & { callPromising: Start };
}

/** The parts of the worker's global scope this file uses. */
const scope = globalThis as unknown as {
	postMessage(message: FromWorker): void;
	onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
	fetch: typeof fetch;
};

let pyodide: PyodideAPI | undefined;
let runner: Runner | undefined;
let current = -1;
let failed = false;
/** How many characters C code has printed in this run. */
let printed = 0;
/** Where answers arrive on pages that can share memory with this worker. */
let memory: SharedArrayBuffer | undefined;

// ---------- Downloads ----------

/*
 * Counts bytes as they arrive. A compressed file streams its unpacked bytes, but
 * its Content-Length is the size that's really downloaded, so progress is the
 * share unpacked so far, scaled to that size.
 */
interface Download {
	loaded: number;
	total: number;
}

const downloads = new Map<string, Download>();
let label = "";
/** What happens after the download, to say once it's all here. */
let next: string | undefined;
let reported = 0;

function report(force = false): void {
	const now = performance.now();
	if (!label || (!force && now - reported < 100)) return;
	reported = now;
	let loaded = 0;
	let total = 0;
	for (const download of downloads.values()) {
		loaded += download.loaded;
		total += download.total;
	}
	scope.postMessage({ type: "loading", label, next, loaded, total });
}

function beginLoading(text: string, after?: string): void {
	downloads.clear();
	label = text;
	next = after;
}

const baseFetch = scope.fetch.bind(globalThis);

/** The size of a file once unpacked, for the Pyodide files Callie was built with. */
function unpackedSize(url: string): number | undefined {
	const name = new URL(url).pathname.split("/").pop() ?? "";
	return PYODIDE_FILES.find((file) => file.name === name)?.size;
}

async function count(url: string, response: Response): Promise<void> {
	const size = Number(response.headers.get("content-length"));
	if (!response.body || !size) return;
	const encoded = response.headers.has("content-encoding");
	const unpacked = encoded ? (unpackedSize(url) ?? size * 2.8) : size;
	const download: Download = { loaded: 0, total: size };
	downloads.set(url, download);
	let received = 0;
	const reader = response.body.getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		received += value.byteLength;
		download.loaded = Math.min(1, received / unpacked) * size;
		report();
	}
	download.loaded = size;
	report(true);
}

/** Set while Python starts, because Pyodide waits forever if one of its files fails. */
let onFailedDownload: ((error: unknown) => void) | undefined;

/** What went wrong with the latest downloads, to tell a bad connection from a bad name. */
let problem: "offline" | "missing" | undefined;

scope.fetch = async (input, init) => {
	const url = input instanceof Request ? input.url : String(input);
	try {
		const response = await baseFetch(input, init);
		if (response.status === 404) problem = "missing";
		if (!response.ok) onFailedDownload?.(`${url} answered ${response.status}`);
		else if (label && response.body)
			count(new URL(url, location.href).href, response.clone()).catch((error) =>
				onFailedDownload?.(error),
			);
		return response;
	} catch (error) {
		onFailedDownload?.(`${url} failed: ${error}`);
		problem = "offline";
		throw error;
	}
};

// Errors that WebKit makes itself, as when a request fails, have no stack. Pyodide
// takes them for ordinary objects, and then the code that awaits one waits forever.
if (!("stack" in Error.prototype))
	Object.defineProperty(Error.prototype, "stack", {
		value: "",
		writable: true,
		configurable: true,
	});

// Pyodide only logs it when its own file won't compile, and then waits forever.
const { instantiateStreaming } = WebAssembly;
WebAssembly.instantiateStreaming = async (source, imports) => {
	try {
		return await instantiateStreaming(source, imports);
	} catch (error) {
		onFailedDownload?.(error);
		throw error;
	}
};

// ---------- Starting Python ----------

/** Whether Python can wait for a promise, which browsers call JSPI. */
const canWait = "Suspending" in WebAssembly;

/** Connects input() to the page. With shared memory, `ask` returns the answer itself. */
const ASK = `
def reader(ask, shared, can_wait):
    import sys
    from pyodide.ffi import can_run_sync, run_sync

    def answer(prompt, secret):
        if shared:
            return ask(prompt, secret)
        if not can_wait:
            raise NotImplementedError(
                "input() can't ask questions in this browser. "
                "Try a newer one, or set the value in the code."
            )
        if not can_run_sync():
            raise RuntimeError("input() can't ask questions from a callback.")
        # Other code runs during the wait, and breakpoint() would step into it.
        watch, tool = sys.monitoring, sys.monitoring.DEBUGGER_ID
        events = watch.get_tool(tool) and watch.get_events(tool)
        if events:
            watch.set_events(tool, 0)
        try:
            return run_sync(ask(prompt, secret))
        finally:
            if events:
                watch.set_events(tool, events)

    return answer
`;

async function start(url: string, interrupt?: Int32Array): Promise<void> {
	beginLoading("Downloading Python", "Starting Python");
	// Known sizes give a total from the first moment, and each response corrects its own.
	for (const file of PYODIDE_FILES)
		downloads.set(new URL(file.name, url).href, {
			loaded: 0,
			total: file.download,
		});
	report(true);
	const module = (await import(`${url}pyodide.mjs`)) as {
		loadPyodide: (options: object) => Promise<PyodideAPI>;
	};
	// The two scripts load as modules, which fetch can't see.
	const landed = (name: string) => {
		const download = downloads.get(new URL(name, url).href);
		if (download) download.loaded = download.total;
		report(true);
	};
	landed("pyodide.mjs");
	pyodide = await module.loadPyodide({ indexURL: url, packageBaseUrl: url });
	landed("pyodide.asm.mjs");
	// Text printed by C code skips Python's sys.stdout and arrives here. The block
	// shows only so much, and sending more would keep the page too busy for Stop.
	const fromC = (stream: "stdout" | "stderr") => (text: string) => {
		if (printed > MOST_TEXT) return;
		printed += text.length + 1;
		send({ kind: "text", stream, text: `${text}\n` });
	};
	pyodide.setStdout({ batched: fromC("stdout") });
	pyodide.setStderr({ batched: fromC("stderr") });
	// WebKit, which Safari uses, leaves a worker running after terminate() while its
	// code is in a Python loop. With a buffer to check, Python calls JavaScript every
	// so often, and the worker ends.
	pyodide.setInterruptBuffer(
		interrupt ? interruptBuffer(interrupt) : new Int32Array(1),
	);
	const namespace = pyodide.toPy({ __name__: "callie_runner" });
	pyodide.runPython(runnerSource, {
		globals: namespace,
		filename: "callie_runner.py",
	});
	pyodide.runPython(ASK, { globals: namespace });
	const answer = namespace.get("reader")(ask, memory !== undefined, canWait);
	const emit = (json: string) => send(JSON.parse(json));
	runner = namespace.get("Runner")(emit, undefined, answer);
	scope.postMessage({ type: "ready" });
}

let onAnswer: ((text: string | undefined) => void) | undefined;
let asked: Promise<unknown> = Promise.resolve();

/** Asks the reader a question. The answer comes at once if memory is shared. */
function ask(prompt: string, secret: boolean) {
	const id = current;
	const post = () => scope.postMessage({ type: "ask", id, prompt, secret });
	if (memory) {
		post();
		return waitForAnswer(memory);
	}
	// Two tasks can both ask, so each question waits for the one before it.
	const answer = asked.then(() => {
		post();
		return new Promise<string | undefined>((resolve) => {
			onAnswer = resolve;
		});
	});
	asked = answer;
	return answer;
}

function send(event: RunEvent): void {
	if (/^(error|unavailable|cant-ask|interrupted)$/.test(event.kind))
		failed = true;
	if (current >= 0) scope.postMessage({ type: "event", id: current, event });
}

// ---------- Packages ----------

const installed = new Set<string>();

/** Installs what the author listed. Returns a plain message if something can't be. */
async function install(
	python: PyodideAPI,
	requirements: string[],
): Promise<{ message: string; detail: string } | undefined> {
	const needed = requirements.filter((item) => !installed.has(item));
	for (const requirement of needed) {
		problem = undefined;
		beginLoading(`Installing ${packageName(requirement)}`);
		report(true);
		try {
			await installOne(python, requirement);
			installed.add(requirement);
		} catch (error) {
			return explain(python, requirement, String(error));
		}
	}
	return undefined;
}

async function installOne(
	python: PyodideAPI,
	requirement: string,
): Promise<void> {
	const quiet = { messageCallback: () => {}, errorCallback: () => {} };
	const name = requirement.toLowerCase().replace(/[-_.]+/g, "-");
	if (python.lockfile.packages[name]) {
		await python.loadPackage(requirement, quiet);
		if (!python.loadedPackages[name] && !isLoaded(python, name))
			throw new Error(`Failed to fetch ${requirement}`);
		return;
	}
	await python.loadPackage("micropip", quiet);
	const micropip = python.pyimport("micropip");
	try {
		await micropip.install(requirement);
	} finally {
		micropip.destroy();
	}
}

function isLoaded(python: PyodideAPI, name: string): boolean {
	return Object.keys(python.loadedPackages).some(
		(loaded) => loaded.toLowerCase().replace(/[-_.]+/g, "-") === name,
	);
}

/** What Pyodide has under a name, whatever its capitals and dashes. */
function builtIn(python: PyodideAPI, name: string): string | undefined {
	return python.lockfile.packages[name.toLowerCase().replace(/[-_.]+/g, "-")]
		?.version;
}

function explain(
	python: PyodideAPI,
	requirement: string,
	detail: string,
): { message: string; detail: string } {
	const name = packageName(requirement);
	// The last line of a Python traceback is the error itself.
	const reason = detail.trim().split("\n").at(-1) ?? "";
	const blocker = /can't find a pure python 3 wheel for:? '?([\w.-]+)/i.exec(
		detail,
	)?.[1];
	const asked = requirement.replace(/\s+/g, "");
	const pinned = /[=<>~!]/.test(asked) && !asked.includes("://");
	const version = builtIn(python, name);
	let message = `Couldn't install ${name}. ${reason.replace(/^\w+Error: /, "")}`;
	if (problem === "offline")
		message = `Couldn't download ${name}. Check your connection, then press Run to try again.`;
	else if (pinned && version)
		message = `${asked} isn't available in the browser. The version that runs here is ${version}.`;
	else if (pinned && blocker?.toLowerCase() === name.toLowerCase())
		message = `PyPI has no version of ${name} that matches ${asked} and runs in the browser. The page's author can pick another version.`;
	else if (blocker)
		message =
			blocker.toLowerCase() === name.toLowerCase()
				? `${name} can't run in the browser. PyPI has no WebAssembly build of it. The page's author can run this block on a server.`
				: `${name} can't run in the browser. It needs ${blocker}, and PyPI has no WebAssembly build of that. The page's author can run this block on a server.`;
	else if (problem === "missing")
		message = requirement.includes("://")
			? `Couldn't find ${name} at the address this page gives. The page's author needs to fix it.`
			: `Couldn't find ${name} on PyPI. The page's author needs to check its name.`;
	return { message, detail: reason };
}

// ---------- Running ----------

async function run(id: number, request: RunRequest): Promise<void> {
	if (!pyodide || !runner) return;
	current = id;
	failed = false;
	printed = 0;
	const missing = await install(pyodide, request.packages);
	label = "";
	if (missing) {
		send({ kind: "unavailable", ...missing });
	} else {
		send({ kind: "running" });
		try {
			const { code, filename, session, rich, ink, paper } = request;
			const how = [code, filename, session, rich, ink, paper] as const;
			await (canWait && !memory
				? runner.start.callPromising(...how)
				: runner.start(...how));
		} catch (error) {
			// The runner reports Python errors itself, so this is Pyodide crashing.
			scope.postMessage({ type: "broken", detail: String(error), id });
			return;
		}
	}
	current = -1;
	scope.postMessage({ type: "done", id, failed });
}

scope.onmessage = ({ data }) => {
	if (data.type === "run") {
		run(data.id, data.request);
		return;
	}
	if (data.type === "answer") {
		onAnswer?.(data.text);
		return;
	}
	memory = data.memory;
	const failed = new Promise<never>((_, reject) => {
		onFailedDownload = reject;
	});
	Promise.race([start(data.url, data.interrupt), failed])
		.catch((error) =>
			scope.postMessage({ type: "broken", detail: String(error) }),
		)
		.finally(() => {
			onFailedDownload = undefined;
		});
};
