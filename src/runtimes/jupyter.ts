// Runs Python on a Jupyter server: one an author names, or one Binder starts.
// It speaks Jupyter's REST API and kernel messages directly, because the
// official client is many times larger than this file.

import runnerSource from "../python/runner.py";
import type { Place } from "../settings.ts";
import { launch, ServerProblem } from "./binder.ts";
import { aborted, Queue } from "./queue.ts";
import type {
	RunEvent,
	RunHost,
	RunRequest,
	RunResult,
	Runtime,
} from "./types.ts";

type OnEvent = (event: RunEvent) => void;
type AskInput = RunHost["askInput"];
type ServerPlace = Exclude<Place, { kind: "pyodide" }>;

/** How long an interrupted run gets to finish before the kernel is restarted. */
const INTERRUPT_GRACE = 3000;

/** How long a server gets to answer a request. */
const ANSWER_LIMIT = 30_000;

/** How often to check that a busy kernel is still there. */
const CHECK_EVERY = 10_000;

/** Carries the runner's events through Jupyter's own display messages. */
const MIME = "application/vnd.callie+json";

const SETUP = `
def _callie_setup(source):
    import sys
    from IPython.display import publish_display_data
    space = {"__name__": "callie_runner"}
    exec(compile(source, "callie_runner.py", "exec"), space)
    # The kernel sends text in batches from a thread, so text shows while code is busy.
    return space["Runner"](
        lambda event: publish_display_data({"${MIME}": event}),
        {"stdout": sys.stdout, "stderr": sys.stderr},
    )
`;

interface Message {
	channel: string;
	header: { msg_type: string; msg_id: string };
	parent_header: { msg_id?: string };
	content: {
		execution_state?: string;
		name?: string;
		text?: string;
		data?: Record<string, string>;
		status?: string;
		evalue?: string;
		user_expressions?: Record<string, { data?: Record<string, string> }>;
		prompt?: string;
		password?: boolean;
	};
}

interface Execution {
	onMessage(message: Message): void;
	onLost(): void;
}

/** Quotes text for Python. JSON's strings are Python strings too. */
const quote = (text: string) => JSON.stringify(text);

/** An open connection to one kernel. */
class Kernel {
	readonly id: string;
	readonly #socket: WebSocket;
	readonly #session = crypto.randomUUID();
	readonly #running = new Map<string, Execution>();

	constructor(id: string, socket: WebSocket) {
		this.id = id;
		this.#socket = socket;
		socket.onmessage = ({ data }) => {
			// Binary frames carry buffers, which only widgets use.
			if (typeof data !== "string") return;
			const message = JSON.parse(data) as Message;
			this.#running.get(message.parent_header.msg_id ?? "")?.onMessage(message);
			const state = message.content.execution_state;
			if (state === "restarting" || state === "dead") this.#lose();
		};
		socket.onclose = () => this.#lose();
	}

	get open(): boolean {
		return this.#socket.readyState === WebSocket.OPEN;
	}

	#lose(): void {
		for (const execution of this.#running.values()) execution.onLost();
		this.#running.clear();
	}

	close(): void {
		this.#lose();
		this.#socket.onclose = null;
		this.#socket.close();
	}

	/**
	 * Runs code in the kernel. Resolves with whether `ask` was true afterward,
	 * and rejects if the kernel stops first.
	 */
	execute(
		code: string,
		onEvent: OnEvent,
		ask = "False",
		askInput?: AskInput,
	): Promise<boolean> {
		const id = crypto.randomUUID();
		const { promise, resolve, reject } = Promise.withResolvers<boolean>();
		let answer: boolean | undefined;
		let idle = false;
		this.#running.set(id, {
			onLost: () => reject(new Error("The kernel stopped.")),
			onMessage: ({ header, content }) => {
				const { data = {} } = content;
				const secret = content.password ?? false;
				// Jupyter's getpass() leaves out the prompt that Python's has.
				const prompt = content.prompt || (secret ? "Password: " : "");
				if (header.msg_type === "input_request")
					askInput?.(prompt, secret).then((value) => {
						// After Stop, the interrupt ends the wait.
						if (value !== undefined && this.open)
							this.#send("stdin", "input_reply", { value }, header);
					});
				else if (header.msg_type === "display_data" && data[MIME])
					onEvent(JSON.parse(data[MIME]));
				// What the code prints, and text from subprocesses.
				else if (header.msg_type === "stream" && content.text)
					onEvent({
						kind: "text",
						stream: content.name === "stderr" ? "stderr" : "stdout",
						text: content.text,
					});
				else if (header.msg_type === "display_data" && data["text/plain"])
					onEvent({ kind: "value", text: data["text/plain"] });
				else if (header.msg_type === "status")
					idle ||= content.execution_state === "idle";
				else if (header.msg_type === "execute_reply") {
					if (content.status === "error")
						console.warn("Callie's kernel said:", content.evalue);
					const asked = content.user_expressions?.ask?.data?.["text/plain"];
					answer = asked === "True";
				}
				// The reply and the last output travel separately, so wait for both.
				if (idle && answer !== undefined) {
					this.#running.delete(id);
					resolve(answer);
				}
			},
		});
		const content = {
			code,
			silent: false,
			store_history: false,
			user_expressions: { ask },
			allow_stdin: askInput !== undefined,
			stop_on_error: false,
		};
		this.#send("shell", "execute_request", content, {}, id);
		return promise;
	}

	#send(
		channel: string,
		type: string,
		content: object,
		parent: object,
		id: string = crypto.randomUUID(),
	): void {
		const header = {
			msg_id: id,
			msg_type: type,
			username: "",
			session: this.#session,
			date: new Date().toISOString(),
			version: "5.3",
		};
		this.#socket.send(
			JSON.stringify({
				channel,
				header,
				parent_header: parent,
				metadata: {},
				content,
				buffers: [],
			}),
		);
	}
}

export class JupyterRuntime implements Runtime {
	onStateLost: (() => void) | undefined;

	readonly #place: ServerPlace;
	readonly #queue = new Queue();
	#url = "";
	#token = "";
	#kernel: Kernel | undefined;
	#hasState = false;

	constructor(place: ServerPlace) {
		this.#place = place;
		// A kernel nobody can reach again would only use up the server's memory.
		addEventListener("pagehide", () => {
			if (this.#kernel) this.#delete(this.#kernel.id);
		});
	}

	async run(request: RunRequest, host: RunHost): Promise<RunResult> {
		const result = await this.#queue.run(
			() => this.#runNow(request, host),
			host.signal,
			() => host.onEvent({ kind: "queued" }),
		);
		return result ?? "stopped";
	}

	async #runNow(request: RunRequest, host: RunHost): Promise<RunResult> {
		const { signal } = host;
		let failed = false;
		const onEvent: OnEvent = (event) => {
			if (event.kind === "error" || event.kind === "unavailable") failed = true;
			host.onEvent(event);
		};
		let kernel: Kernel | undefined;
		try {
			// After Stop, connecting cleans up after itself without anyone waiting.
			kernel = await Promise.race([
				this.#connect(host),
				aborted(signal).then(() => undefined),
			]);
		} catch (error) {
			if (signal.aborted) return "stopped";
			console.warn(`Callie couldn't use ${this.#place.host}.`, error);
			const message =
				error instanceof ServerProblem
					? error.message
					: `Couldn't reach ${this.#place.host}. Check your connection, then press Run to try again.`;
			onEvent({ kind: "unavailable", message, detail: String(error) });
			return "failed";
		}
		if (signal.aborted || !kernel) return "stopped";

		onEvent({ kind: "running" });
		this.#hasState = true;
		const { id } = kernel;
		// Jupyter doesn't close the connection when it shuts a kernel down.
		const check = setInterval(() => this.#checkOn(id), CHECK_EVERY);
		const running = this.#execute(kernel, request, onEvent, host.askInput);
		const finished = running.catch(() => {
			if (signal.aborted) return;
			this.#lose();
			onEvent({
				kind: "unavailable",
				message: `${this.#place.host} stopped this page's Python. It may have been idle too long, or run out of memory. Press Run to start again.`,
			});
		});
		await Promise.race([finished, aborted(signal)]);
		clearInterval(check);
		if (!signal.aborted) return failed ? "failed" : "done";
		return this.#stop(id, finished);
	}

	async #execute(
		kernel: Kernel,
		{ code, filename, session, rich, ink, paper }: RunRequest,
		onEvent: OnEvent,
		askInput: AskInput,
	): Promise<void> {
		const args = [
			quote(code),
			quote(filename),
			session === undefined ? "None" : quote(session),
			rich ? "True" : "False",
			quote(ink),
			quote(paper),
		];
		// Two steps, because Jupyter can only interrupt a loop in code that doesn't await.
		const waiting = await kernel.execute(
			`_callie_pending = _callie.start(${args.join(", ")})`,
			onEvent,
			"_callie_pending is not None",
			askInput,
		);
		if (waiting)
			await kernel.execute("await _callie_pending", onEvent, "False", askInput);
	}

	async #stop(id: string, finished: Promise<void>): Promise<RunResult> {
		const wait = new Promise<false>((done) =>
			setTimeout(() => done(false), INTERRUPT_GRACE),
		);
		const interrupted = this.#request("POST", `api/kernels/${id}/interrupt`)
			.then(() => finished)
			.then(
				() => true,
				// The server is gone, and the running code with it.
				() => false,
			);
		if (await Promise.race([interrupted, wait])) return "stopped";
		this.#lose();
		return "restarted";
	}

	/** Ends the kernel, and tells every block that its variables are gone. */
	#lose(): void {
		if (this.#kernel) {
			this.#delete(this.#kernel.id);
			this.#kernel.close();
		}
		this.#kernel = undefined;
		if (this.#hasState) this.onStateLost?.();
		this.#hasState = false;
	}

	// ---------- Connecting ----------

	/** Closes a kernel that the server no longer has. A server out of reach may be back. */
	async #checkOn(id: string): Promise<void> {
		try {
			await this.#request("GET", `api/kernels/${id}`);
		} catch {
			await this.#request("GET", "api").then(
				() => this.#kernel?.id === id && this.#kernel.close(),
				() => {},
			);
		}
	}

	#delete(id: string): void {
		fetch(this.#address(`api/kernels/${id}`), {
			...this.#options("DELETE"),
			// Lets this finish after the page is gone.
			keepalive: true,
		}).catch(() => {});
	}

	/** Stopping doesn't cancel this, so each step that takes time checks the signal after. */
	async #connect(host: RunHost): Promise<Kernel> {
		const { signal } = host;
		host.onEvent({
			kind: "loading",
			label: `Connecting to ${this.#place.host}`,
		});
		if (this.#kernel) {
			// Servers shut down kernels that sit idle, and don't close the connection.
			const kernel = this.#kernel;
			try {
				await this.#request("GET", `api/kernels/${kernel.id}`);
				if (kernel.open) return kernel;
				// The connection dropped, but the kernel still has its variables.
				const again = await this.#openKernel(kernel.id);
				if (signal.aborted) again.close();
				signal.throwIfAborted();
				this.#kernel = again;
				return again;
			} catch (error) {
				if (signal.aborted) throw error;
				this.#lose();
				// Binder's servers go away for good. The next one has a new address.
				if (this.#place.kind === "binder") this.#url = "";
			}
		}
		if (!this.#url) await this.#findServer(host);
		const id = await this.#startKernel(host);
		try {
			signal.throwIfAborted();
			const kernel = await this.#openKernel(id);
			await this.#prepare(kernel, signal);
			this.#kernel = kernel;
			return kernel;
		} catch (error) {
			this.#delete(id);
			throw error;
		}
	}

	async #findServer({ onEvent, signal }: RunHost): Promise<void> {
		if (this.#place.kind === "binder") {
			const { url, repo } = this.#place;
			const server = await launch(url, repo, (e) => onEvent(e), signal);
			this.#url = server.url;
			this.#token = server.token;
			return;
		}
		const url = new URL(this.#place.url, document.baseURI);
		if (url.searchParams.has("token") || url.password)
			throw new ServerProblem(
				"This page's server address has a secret in it, so Callie won't use it. The page's author needs to take it out.",
			);
		url.search = url.hash = "";
		this.#url = url.href.replace(/\/*$/, "/");
	}

	/** Resolves with the new kernel's id. */
	async #startKernel(host: RunHost): Promise<string> {
		// Jupyter leaves the header that lets a page read an answer off its
		// refusals, so a missing token looks like a server that isn't there. This
		// address needs no token, so it tells the two apart.
		await fetch(this.#address("api"), {
			signal: AbortSignal.any([host.signal, AbortSignal.timeout(ANSWER_LIMIT)]),
		});
		for (;;) {
			const response = await fetch(this.#address("api/kernels"), {
				...this.#options("POST"),
				body: "{}",
				// Not the reader's signal: a kernel that starts anyway has to be deleted.
				signal: AbortSignal.timeout(ANSWER_LIMIT),
			}).catch((error: unknown) => {
				if (error instanceof TypeError) return undefined;
				throw error;
			});
			if (response?.ok) {
				const { id } = (await response.json()) as { id: string };
				return id;
			}
			const refused =
				!response || response.status === 401 || response.status === 403;
			if (!refused)
				throw new ServerProblem(
					`${this.#place.host} couldn't start Python. It answered with error ${response.status}. Press Run to try again. If that doesn't help, the page's author needs to fix it.`,
				);
			const token = await host.askToken(this.#place.host, Boolean(this.#token));
			if (!token)
				throw new ServerProblem(
					`${this.#place.host} needs a token to run code. To enter one, press Run again.`,
				);
			this.#token = token;
		}
	}

	#openKernel(id: string): Promise<Kernel> {
		const url = new URL(this.#address(`api/kernels/${id}/channels`));
		url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
		// Browsers can't add headers to a socket, so Jupyter takes the token here.
		if (this.#token) url.searchParams.set("token", this.#token);
		const socket = new WebSocket(url);
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => socket.close(), ANSWER_LIMIT);
			socket.onopen = () => {
				clearTimeout(timer);
				resolve(new Kernel(id, socket));
			};
			socket.onclose = () => {
				clearTimeout(timer);
				reject(new Error("The connection to the kernel closed."));
			};
		});
	}

	/** Puts the runner in the kernel. */
	async #prepare(kernel: Kernel, signal: AbortSignal): Promise<void> {
		const { promise: late, reject } = Promise.withResolvers<never>();
		const timer = setTimeout(
			() =>
				reject(
					new ServerProblem(
						`${this.#place.host} isn't answering. Press Run to try again.`,
					),
				),
			ANSWER_LIMIT,
		);
		const ready = kernel.execute(
			`${SETUP}\n_callie = _callie_setup(${quote(runnerSource)})`,
			() => {},
		);
		try {
			await Promise.race([ready, late, aborted(signal)]);
			signal.throwIfAborted();
		} catch (error) {
			kernel.close();
			throw error;
		} finally {
			clearTimeout(timer);
		}
	}

	#address(path: string): string {
		return new URL(path, this.#url).href;
	}

	#options(method: string): RequestInit {
		const headers: Record<string, string> = {};
		if (this.#token) headers.authorization = `token ${this.#token}`;
		// On its own origin, Jupyter signs readers in with cookies and checks this one.
		const xsrf = /(?:^|; )_xsrf=([^;]+)/.exec(document.cookie)?.[1];
		if (xsrf && new URL(this.#url).origin === location.origin)
			headers["x-xsrftoken"] = xsrf;
		return { method, headers, credentials: "same-origin" };
	}

	async #request(method: string, path: string): Promise<Response> {
		const response = await fetch(this.#address(path), {
			...this.#options(method),
			signal: AbortSignal.timeout(ANSWER_LIMIT),
		});
		if (!response.ok) throw new Error(`${path} answered ${response.status}`);
		return response;
	}
}

export function createRuntime(place: ServerPlace): Runtime {
	return new JupyterRuntime(place);
}
