// Runs Python in the browser: one Pyodide, in one worker, shared by every block.

import workerSource from "worker:./pyodide-worker.ts";
import { answerMemory, giveAnswer } from "./answer.ts";
import type { FromWorker, ToWorker } from "./pyodide-worker.ts";
import { aborted, Queue } from "./queue.ts";
import type {
	RunEvent,
	RunHost,
	RunRequest,
	RunResult,
	Runtime,
} from "./types.ts";

/** How long an interrupted run gets to finish before the worker is ended anyway. */
const INTERRUPT_GRACE = 1500;

/** The signal Python turns into KeyboardInterrupt. */
const SIGINT = 2;

type OnEvent = (event: RunEvent) => void;

interface PythonWorker {
	worker: Worker;
	/** Resolves when Python has started, and rejects if it can't. */
	ready: Promise<void>;
	started: boolean;
	/** Shared memory that interrupts running code. Only cross-origin isolated pages have it. */
	interrupt: Int32Array | undefined;
	/** Shared memory that input() reads answers from. Other pages send messages. */
	memory: SharedArrayBuffer | undefined;
}

/** The browser won't run Python in this page, whatever the connection. */
class Blocked extends Error {
	readonly by: "worker" | "policy" | "browser";

	constructor(by: Blocked["by"], cause?: unknown) {
		super(
			`The browser blocked ${by === "worker" ? "the worker" : "WebAssembly"}.`,
			{
				cause,
			},
		);
		this.by = by;
	}
}

function startWorker(url: string): Worker {
	if (!("WebAssembly" in globalThis)) throw new Blocked("browser");
	try {
		// The smallest module there is, to find out whether the page allows any.
		new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
	} catch (cause) {
		throw new Blocked("policy", cause);
	}
	try {
		return new Worker(url, { type: "module", name: "callie" });
	} catch (cause) {
		throw new Blocked("worker", cause);
	}
}

/** What to tell a reader when Python can't start. */
function whyNot(error: unknown): string {
	if (!(error instanceof Blocked))
		return "Couldn't download Python. Check your connection, then press Run to try again.";
	if (error.by === "browser")
		return "Python needs WebAssembly, and this browser has it turned off. Try another browser.";
	if (error.by === "worker" && location.protocol === "file:")
		return "Python can't start in a page that's open as a file. Start a web server in the page's folder, such as python3 -m http.server, and open the page from there.";
	const rule =
		error.by === "worker"
			? "worker-src blob:"
			: "'wasm-unsafe-eval' to script-src";
	return `The browser wouldn't let this page start Python. The page's author needs to add ${rule} ${error.by === "worker" ? "to" : "in"} its content security policy.`;
}

export class PyodideRuntime implements Runtime {
	onStateLost: (() => void) | undefined;

	readonly #url: string;
	#python: PythonWorker | undefined;
	readonly #queue = new Queue();
	#nextId = 0;
	/** Whether any code has run since Python started, so there may be variables to lose. */
	#hasState = false;
	#onLoading: OnEvent | undefined;
	#onMessage: ((message: FromWorker) => void) | undefined;

	/** `url` is the folder that holds pyodide.mjs. */
	constructor(url: string) {
		const folder = url.replace(/[^/]*\.m?js$/, "").replace(/\/*$/, "/");
		this.#url = new URL(folder, document.baseURI).href;
	}

	async run(request: RunRequest, host: RunHost): Promise<RunResult> {
		const { signal } = host;
		const onEvent: OnEvent = (event) => host.onEvent(event);
		const result = await this.#queue.run(
			() => this.#runNow(request, onEvent, host),
			signal,
			() => onEvent({ kind: "queued" }),
		);
		return result ?? "stopped";
	}

	async #runNow(
		request: RunRequest,
		onEvent: OnEvent,
		{ signal, askInput }: RunHost,
	): Promise<RunResult> {
		let python: PythonWorker;
		try {
			python = this.#python ?? this.#start();
			this.#onLoading = onEvent;
			if (!python.started)
				onEvent({ kind: "loading", label: "Downloading Python" });
			await Promise.race([python.ready, aborted(signal)]);
		} catch (error) {
			this.#end();
			console.warn(`Callie couldn't load Pyodide from ${this.#url}.`, error);
			onEvent({
				kind: "unavailable",
				message: whyNot(error),
				detail: String(error),
			});
			return "failed";
		}
		if (signal.aborted) {
			this.#end();
			return "stopped";
		}

		const id = this.#nextId++;
		const hadState = this.#hasState;
		let running = false;
		/** Whether Python is waiting for an answer, or Stop was the answer. */
		let asking = false;
		const { promise: finished, resolve } = Promise.withResolvers<RunResult>();
		this.#onMessage = (message) => {
			if (message.type === "event" && message.id === id) {
				if (message.event.kind === "running") running = this.#hasState = true;
				onEvent(message.event);
			}
			if (message.type === "ask" && message.id === id) {
				asking = true;
				askInput(message.prompt, message.secret).then((text) => {
					asking = text === undefined;
					if (python.memory) giveAnswer(python.memory, text);
					else post(python.worker, { type: "answer", text });
				});
			}
			if (message.type === "done" && message.id === id)
				resolve(message.failed ? "failed" : "done");
			if (message.type === "broken") {
				console.warn("Callie's Python stopped working.", message.detail);
				onEvent({
					kind: "unavailable",
					message:
						"Python crashed, so it restarted, and variables from earlier runs are gone. Press Run to try again.",
					detail: message.detail,
				});
				this.#restart();
				resolve("failed");
			}
		};
		if (python.interrupt) Atomics.store(python.interrupt, 0, 0);
		post(python.worker, { type: "run", id, request });

		await Promise.race([finished, aborted(signal)]);
		if (!signal.aborted) return finished;

		// Stop reaches input() as its answer, even where nothing else can interrupt.
		if (running && (asking || python.interrupt)) {
			if (python.interrupt && !asking)
				Atomics.store(python.interrupt, 0, SIGINT);
			const answered = await Promise.race([
				finished.then(() => true),
				new Promise<false>((done) =>
					setTimeout(() => done(false), INTERRUPT_GRACE),
				),
			]);
			if (answered) return "stopped";
		}
		this.#restart();
		return running || hadState ? "restarted" : "stopped";
	}

	#start(): PythonWorker {
		const blob = new Blob([workerSource], { type: "text/javascript" });
		const blobUrl = URL.createObjectURL(blob);
		const worker = startWorker(blobUrl);
		const interrupt = globalThis.crossOriginIsolated
			? new Int32Array(new SharedArrayBuffer(4))
			: undefined;
		const memory = interrupt && answerMemory();
		const { promise, resolve, reject } = Promise.withResolvers<void>();
		// A restart in the background has nobody waiting for it yet.
		promise.catch(() => {});
		const python: PythonWorker = {
			worker,
			ready: promise,
			started: false,
			interrupt,
			memory,
		};
		worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
			if (data.type === "ready") {
				python.started = true;
				URL.revokeObjectURL(blobUrl);
				resolve();
			} else if (data.type === "loading") {
				const { label, next, loaded, total } = data;
				this.#onLoading?.({ kind: "loading", label, next, loaded, total });
			} else if (data.type === "broken" && !python.started) {
				reject(new Error(data.detail));
			} else {
				this.#onMessage?.(data);
			}
		};
		worker.onerror = (event) => {
			// A worker that never got to run has nothing to say about it.
			const error = event.message
				? new Error(event.message)
				: new Blocked("worker");
			const detail = error.message;
			if (python.started) this.#onMessage?.({ type: "broken", detail });
			else reject(error);
		};
		post(worker, { type: "start", url: this.#url, interrupt, memory });
		this.#python = python;
		return python;
	}

	#end(): void {
		this.#python?.worker.terminate();
		this.#python = undefined;
		this.#onLoading = undefined;
		this.#onMessage = undefined;
		this.#hasState = false;
	}

	/** Ends the worker and starts another, so the next run doesn't have to wait for it. */
	#restart(): void {
		const hadState = this.#hasState;
		this.#end();
		this.#start();
		if (hadState) this.onStateLost?.();
	}
}

function post(worker: Worker, message: ToWorker): void {
	worker.postMessage(message);
}

export function createRuntime(url: string): Runtime {
	return new PyodideRuntime(url);
}
