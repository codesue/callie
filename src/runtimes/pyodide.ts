// Runs Python in the browser: one Pyodide, in one worker, shared by every block.

import workerSource from "worker:./pyodide-worker.ts";
import type { FromWorker, ToWorker } from "./pyodide-worker.ts";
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
}

export class PyodideRuntime implements Runtime {
	onStateLost: (() => void) | undefined;

	readonly #url: string;
	#python: PythonWorker | undefined;
	#lastRun: Promise<unknown> = Promise.resolve();
	#waiting = 0;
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
		const turn = this.#lastRun;
		const { promise, resolve: finish } = Promise.withResolvers<void>();
		this.#lastRun = turn.then(() => promise);
		if (this.#waiting++ > 0) onEvent({ kind: "queued" });
		try {
			await Promise.race([turn, aborted(signal)]);
			if (signal.aborted) return "stopped";
			return await this.#runNow(request, onEvent, signal);
		} finally {
			this.#waiting--;
			finish();
		}
	}

	async #runNow(
		request: RunRequest,
		onEvent: OnEvent,
		signal: AbortSignal,
	): Promise<RunResult> {
		const python = this.#python ?? this.#start();
		this.#onLoading = onEvent;
		if (!python.started)
			onEvent({ kind: "loading", label: "Downloading Python" });
		try {
			await Promise.race([python.ready, aborted(signal)]);
		} catch (error) {
			this.#end();
			console.warn(`Callie couldn't load Pyodide from ${this.#url}.`, error);
			onEvent({
				kind: "unavailable",
				message:
					"Couldn't download Python. Check your connection, then press Run to try again.",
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
		const { promise: finished, resolve } = Promise.withResolvers<RunResult>();
		this.#onMessage = (message) => {
			if (message.type === "event" && message.id === id) {
				if (message.event.kind === "running") running = this.#hasState = true;
				onEvent(message.event);
			}
			if (message.type === "done" && message.id === id)
				resolve(message.failed ? "failed" : "done");
			if (message.type === "broken") {
				console.warn("Callie's Python stopped working.", message.detail);
				onEvent({
					kind: "unavailable",
					message:
						"Python crashed, so it restarted. Variables from earlier runs are gone.",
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

		if (python.interrupt && running) {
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
		const worker = new Worker(blobUrl, { type: "module", name: "callie" });
		const interrupt = globalThis.crossOriginIsolated
			? new Int32Array(new SharedArrayBuffer(4))
			: undefined;
		const { promise, resolve, reject } = Promise.withResolvers<void>();
		// A restart in the background has nobody waiting for it yet.
		promise.catch(() => {});
		const python: PythonWorker = {
			worker,
			ready: promise,
			started: false,
			interrupt,
		};
		worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
			if (data.type === "ready") {
				python.started = true;
				URL.revokeObjectURL(blobUrl);
				resolve();
			} else if (data.type === "loading") {
				const { label, loaded, total } = data;
				this.#onLoading?.({ kind: "loading", label, loaded, total });
			} else if (data.type === "broken" && !python.started) {
				reject(new Error(data.detail));
			} else {
				this.#onMessage?.(data);
			}
		};
		worker.onerror = (event) => {
			const detail = event.message || "The browser blocked the worker.";
			if (python.started) this.#onMessage?.({ type: "broken", detail });
			else reject(new Error(detail));
		};
		post(worker, { type: "start", url: this.#url, interrupt });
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

/** Resolves when the signal aborts. */
function aborted(signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) resolve();
		else signal.addEventListener("abort", () => resolve(), { once: true });
	});
}

export function createRuntime(url: string): Runtime {
	return new PyodideRuntime(url);
}
