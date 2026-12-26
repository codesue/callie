// <callie-py>: a Python code block you can edit and run.

import { ServerQuestions } from "./ask.ts";
import { CodeField } from "./code.ts";
import { colorsOf } from "./colors.ts";
import { codeIn, savedIn, type View } from "./format.ts";
import { make } from "./make.ts";
import { OutputView } from "./output.ts";
import { packageName, parsePackages } from "./packages.ts";
import type { RunProblem, RunReport } from "./report.ts";
import type { RunEvent, RunResult } from "./runtimes/types.ts";
import {
	isRunningAll,
	Member,
	runAllLabel,
	stateLost,
	variablesLost,
} from "./sessions.ts";
import { type Place, placeOf, runtimeFor, serverOf } from "./settings.ts";
import { Status } from "./status.ts";
import { styleSheets } from "./styles/sheets.ts";
import { dedent } from "./text.ts";

export type CallieState = "idle" | "queued" | "loading" | "running";

/** In CSS pixels. */
const NARROW = 480;

/** In milliseconds. How long Copy shows a check. */
const COPIED_FOR = 2000;

const TEMPLATE = `
<button class="all" part="button run-all" type="button" hidden><span></span> <span class="fact" part="session"></span></button>
<div class="block" part="block" role="group">
<div class="top">
<p class="about" part="about" hidden></p>
<button class="copy" part="button copy" type="button" title="Copy">
<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<path class="sheets" d="M7.25 5.5h5A1.75 1.75 0 0 1 14 7.25v5A1.75 1.75 0 0 1 12.25 14h-5a1.75 1.75 0 0 1-1.75-1.75v-5A1.75 1.75 0 0 1 7.25 5.5ZM3.5 10.5h-.25A1.25 1.25 0 0 1 2 9.25v-6A1.25 1.25 0 0 1 3.25 2h6a1.25 1.25 0 0 1 1.25 1.25v.25"/>
<path class="check" d="m3 8.5 3.25 3.25L13 4.75"/>
</svg>
</button>
<div class="code" part="code">
<pre class="source under" part="source" aria-hidden="true"></pre>
<textarea class="input" part="input" aria-label="Python code" aria-describedby="hint" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" rows="1"></textarea>
</div>
</div>
<div class="toolbar" part="toolbar">
<button class="run" part="button run" type="button" aria-keyshortcuts="Shift+Enter">Run</button>
<span class="status" part="status"></span>
<button class="reset" part="button reset" type="button" hidden>Reset</button>
<progress class="progress" part="progress" aria-label="Download" hidden></progress>
</div>
<div class="ask" part="ask" role="group" hidden></div>
<div class="spoken" role="status"></div>
<div class="spoken" id="hint">Press Shift+Enter to run.</div>
</div>`;

/** Marks blocks too narrow for a message beside the buttons, wherever they sit. */
const widths =
	typeof ResizeObserver === "undefined"
		? undefined
		: new ResizeObserver((entries) => {
				for (const { target, contentRect } of entries) {
					target.classList.toggle("narrow", contentRect.width < NARROW);
					// A hidden block can't tell when its colors change, so it looks now.
					CalliePy.shown(target);
				}
			});

/** How to look at what's in a block. */
const PAGE: View<Node> = {
	children: (node) =>
		[...node.childNodes].filter((child) => !(child instanceof Comment)),
	tag: (node) => (node instanceof Element ? node.localName : ""),
	slot: (node) => (node instanceof Element ? node.slot : ""),
	text: (node) => node.textContent ?? "",
};

// Frameworks import components on servers, which have no HTMLElement.
const Base = (globalThis.HTMLElement ??
	class {}) as unknown as typeof HTMLElement;

export class CalliePy extends Base {
	static readonly observedAttributes = [
		"bare",
		"label",
		"session",
		"readonly",
		"runtime",
		"binder",
		"binder-url",
		"jupyter-url",
	];

	#ready = false;
	#state: CallieState = "idle";
	#controller: AbortController | undefined;
	#finished: Promise<RunReport> = Promise.resolve({
		result: "skipped",
		outputs: [],
		problems: [],
	});
	/** Whether the latest run's code has started. */
	#started = false;
	#figures = 0;
	/** The colors that figures from the latest run are drawn in. */
	#colors = { ink: "", paper: "" };
	#copied: ReturnType<typeof setTimeout> | undefined;

	readonly #output = new OutputView();
	#code!: CodeField;
	#member!: Member;
	#questions!: ServerQuestions;
	#status!: Status;

	#block!: HTMLElement;
	#about!: HTMLElement;
	#copy!: HTMLButtonElement;
	#run!: HTMLButtonElement;
	#reset!: HTMLButtonElement;

	connectedCallback(): void {
		// While the page is still loading, the code inside may not have arrived yet.
		if (!this.#ready && document.readyState === "loading") {
			document.addEventListener(
				"DOMContentLoaded",
				() => this.isConnected && this.connectedCallback(),
				{ once: true },
			);
			return;
		}
		if (!this.#ready) this.#setUp();
		this.#member.join();
	}

	disconnectedCallback(): void {
		if (!this.#ready) return;
		this.#member.leave();
		// Moving a block disconnects it for a moment. Only a removed block stops.
		queueMicrotask(() => {
			if (this.isConnected) return;
			this.#member.stopAll();
			this.stop();
		});
	}

	attributeChangedCallback(name: string): void {
		if (!this.#ready) return;
		if (name === "bare") this.#applyStyles();
		else if (name === "session" && this.isConnected) this.#member.join();
		else this.#member.update();
	}

	// ---------- What a page can call ----------

	/** The code as it is now, with the reader's edits. */
	get code(): string {
		if (!this.#ready) return dedent(codeIn<Node>(this, PAGE));
		return this.#code.value;
	}

	set code(text: string) {
		if (!this.#ready) {
			// This is the code that Reset goes back to.
			this.textContent = text;
			return;
		}
		this.#code.value = text;
		this.#setChanged(true);
	}

	get state(): CallieState {
		return this.#state;
	}

	/** The server this block runs on, such as mybinder.org. Undefined if it's the browser. */
	get host(): string | undefined {
		return serverOf(placeOf(this));
	}

	/** Runs the code. Resolves with what happened when it finishes, stops, or can't start. */
	run(): Promise<RunReport> {
		if (!this.#ready || this.#controller) return this.#finished;
		this.#setChanged(true);
		this.#controller = new AbortController();
		this.#finished = this.#runNow(this.#controller.signal);
		return this.#finished;
	}

	/** Stops the code, whatever it's doing. */
	async stop(): Promise<void> {
		this.#controller?.abort();
		await this.#finished;
	}

	/** Puts back the author's code and saved output. */
	async reset(): Promise<void> {
		await this.stop();
		this.code = this.#code.original;
		this.#showSaved();
		this.#status.say(null);
		this.#setChanged(false);
		this.#status.speak("Reset to the original code.");
	}

	/** Copies the code as it is now. */
	async copy(): Promise<void> {
		if (!(await this.#code.copy())) {
			this.#status.say("Press Ctrl+C or Command+C to copy");
			this.#status.speak(
				"The code is selected. Press Control C or Command C to copy.",
			);
			return;
		}
		this.#copy.classList.add("copied");
		this.#status.speak("Copied.");
		clearTimeout(this.#copied);
		this.#copied = setTimeout(() => {
			this.#copy.classList.remove("copied");
		}, COPIED_FOR);
	}

	// ---------- Setting up ----------

	#setUp(): void {
		this.#ready = true;
		const root = this.attachShadow({ mode: "open", slotAssignment: "manual" });
		root.innerHTML = TEMPLATE;
		const find = <Kind extends HTMLElement>(selector: string) =>
			root.querySelector(selector) as Kind;
		this.#block = find(".block");
		this.#about = find(".about");
		this.#copy = find(".copy");
		this.#run = find(".run");
		this.#reset = find(".reset");
		this.#status = new Status(
			find(".status"),
			find(".progress"),
			find(".spoken"),
		);
		const speak = (text: string) => this.#status.speak(text);
		const ask = find(".ask");
		this.#questions = new ServerQuestions(ask, this.#run, speak);
		ask.after(this.#output.element);
		this.#code = new CodeField(
			find(".code"),
			dedent(codeIn<Node>(this, PAGE)),
			() => this.#setChanged(true),
			() => this.run(),
		);
		this.#member = new Member(this, find(".all"), {
			describe: (shares) => this.#describe(shares),
			lose: () => {
				if (!this.#controller)
					this.#status.say(
						"Python restarted, so this block's variables are gone",
					);
			},
			speak,
		});
		this.#applyStyles();

		widths?.observe(this.#block);
		this.#showSaved();
		this.#status.say(null);

		this.#run.addEventListener("click", (event) => {
			// The second click of a double-click would undo the first.
			if (event.detail > 1) return;
			if (this.#controller) this.stop();
			else this.run();
		});
		// layout.css gives the output a transition too short to see, so this fires
		// when its text changes color, whatever the reason.
		this.#output.element.addEventListener("transitionend", () =>
			this.#matchTheme(),
		);
		this.#reset.addEventListener("click", () => this.reset());
		this.#copy.addEventListener("click", () => this.copy());
	}

	#applyStyles(): void {
		if (this.shadowRoot)
			this.shadowRoot.adoptedStyleSheets = [
				// The editor adds its own sheets here, so they stay.
				...styleSheets(this.hasAttribute("bare")),
				...this.shadowRoot.adoptedStyleSheets.filter(
					(sheet) => !styleSheets(false).includes(sheet),
				),
			];
	}

	/** The author's saved output, unless they'd rather start without it. */
	#saved(): Element[] {
		if (this.hasAttribute("hide-output")) return [];
		return savedIn<Node>(this, PAGE) as Element[];
	}

	#showSaved(): void {
		this.#figures = 0;
		this.#output.showSaved(this.#saved());
	}

	/** The lines above the code: where it runs, and who shares its variables. */
	#describe(shares: string | undefined): void {
		const { host } = this;
		const facts = [
			["place", host && `Runs on ${host}`],
			["session", shares],
		].filter(([, text]) => text);
		this.#about.replaceChildren(
			...facts.map(([name = "", text = ""]) => {
				const line = make("span", name, name, text);
				line.style.display = "block";
				return line;
			}),
		);
		this.#about.hidden = facts.length === 0;
		this.#block.setAttribute(
			"aria-label",
			this.getAttribute("label") ?? "Python code block",
		);
		this.#code.readOnly = this.hasAttribute("readonly");
	}

	// ---------- Running ----------

	async #runNow(signal: AbortSignal): Promise<RunReport> {
		this.#output.element.querySelector(".problem")?.remove();
		this.#output.problems = [];
		this.#started = false;
		let result: RunReport["result"] = "failed";
		this.#member.clearNews();
		try {
			const ended = await this.#runIn(this.#member.place, signal);
			result = ended === "restarted" ? "stopped" : ended;
		} catch (error) {
			console.warn("Callie couldn't load the rest of itself.", error);
			this.#problem(
				"unavailable",
				"Couldn't download Callie's Python loader. Check your connection, then press Run to try again.",
			);
			this.#status.say(null);
		} finally {
			this.#controller = undefined;
			this.#output.end();
			this.#setState("idle");
			// The theme may have changed while the code ran.
			this.#matchTheme();
		}
		const { shown, problems } = this.#output;
		return { result, outputs: this.#started ? shown : [], problems };
	}

	async #runIn(
		place: Place | undefined,
		signal: AbortSignal,
	): Promise<RunResult | "skipped"> {
		if (!place) {
			this.#problem(
				"unavailable",
				"This block's server address isn't a web address. The page's author needs to fix it.",
			);
			return "failed";
		}
		const waiting = this.#member.wait(signal);
		if (waiting) {
			this.#setState("queued");
			this.#status.say("Waiting for the other blocks to finish");
			await waiting;
			this.#status.say(null);
			if (signal.aborted) {
				this.#finish("stopped");
				return "stopped";
			}
		}
		const host = serverOf(place);
		if (host && !(await this.#questions.agreesTo(host, signal))) {
			this.#status.say(null);
			return "skipped";
		}
		this.#setState("loading");
		this.#colors = colorsOf(this.#output.element);
		const runtime = await runtimeFor(place, () => stateLost(place));
		const result = await runtime.run(
			{
				code: this.code,
				filename: this.#member.filename,
				session: this.#member.name,
				packages: packagesOf(this),
				rich: this.hasAttribute("rich-output"),
				...this.#colors,
			},
			{
				signal,
				onEvent: (event) => this.#onEvent(event),
				askToken: (host, again) => this.#questions.token(host, again, signal),
				askInput: (prompt, secret) => this.#askInput(prompt, secret, signal),
			},
		);
		this.#finish(result);
		return result;
	}

	#onEvent(event: RunEvent): void {
		switch (event.kind) {
			case "queued":
				this.#setState("queued");
				this.#status.say("Waiting for another block to finish");
				break;
			case "loading":
				this.#setState("loading");
				this.#status.loading(event);
				break;
			case "running":
				this.#member.ran = this.#started = true;
				this.#figures = 0;
				this.#output.start();
				this.#setState("running");
				this.#status.sayRunningSoon();
				break;
			case "text":
				this.#output.text(event);
				break;
			case "cut":
				this.#output.cut(event);
				break;
			case "value":
				this.#output.value(event);
				break;
			case "figure":
				this.#output.figure(event, this.#figureAlt(), this.#colors);
				break;
			case "error": {
				this.#output.error(event);
				const { type, message, line } = event;
				const hints = this.#hints(event);
				for (const hint of hints) this.#output.note(hint);
				const where = line ? ` on line ${line}` : "";
				this.#status.speak(
					[`${type}${where}: ${message}`, ...hints].join("\n"),
				);
				break;
			}
			case "interrupted":
				if (!this.#controller?.signal.aborted) {
					const message = `${this.host ?? "The code itself"} interrupted this run before it finished.`;
					this.#output.problems.push({ kind: "interrupted", message });
					this.#output.note(message);
					this.#status.speak(message);
				}
				break;
			case "cant-ask":
				// The author's output shows what would have come next.
				if (this.#saved().length > 0) this.#showSaved();
				this.#problem(event.kind, event.message);
				break;
			case "unavailable":
				this.#problem(event.kind, event.message);
				break;
		}
	}

	#finish(result: RunResult): void {
		if (result === "done") {
			this.#status.say(
				this.#output.empty ? "Done, with nothing to show" : null,
			);
			this.#status.speak(
				this.#output.spoken
					? `Done. Output: ${this.#output.spoken}`
					: "Done, with nothing to show.",
			);
		} else if (result === "failed") this.#status.say(null);
		else {
			const message =
				result === "restarted" && variablesLost
					? "Stopped. Python restarted, so variables from earlier runs are gone."
					: "Stopped";
			this.#status.say(message);
			this.#status.speak(message);
		}
	}

	/** Advice for errors that come from the page, not from the reader's code. */
	#hints({ type, missing, standard }: RunEvent & { kind: "error" }): string[] {
		const { host } = this;
		if (missing && host)
			return [
				`${missing} isn't installed on ${host}. The page's author can add it there.`,
			];
		if (standard)
			return [
				`${missing} is part of Python, but it doesn't work in the browser.`,
			];
		if (missing) {
			// Blocks in a session share its packages too.
			const listed = [
				...new Set(
					[this, ...this.#member.group.map(({ block }) => block)]
						.flatMap(packagesOf)
						.map(packageName),
				),
			];
			return [
				`${missing} isn't available here. This block can use Python's standard library${
					listed.length > 0 ? ` and ${listed.join(", ")}` : ""
				}.`,
			];
		}
		const { group } = this.#member;
		const earlier = group.slice(0, group.indexOf(this.#member));
		if (type === "NameError" && earlier.some(({ ran }) => !ran))
			return [
				`This block uses variables from the ones above it. To run them in order, press ${runAllLabel(group.length)} above the first one.`,
			];
		return [];
	}

	/**
	 * The author's description of a figure, from figure-alt or the saved image.
	 * It may not fit code the reader has changed, so then it says so.
	 */
	#figureAlt(): string {
		const written = (this.getAttribute("figure-alt") ?? "")
			.split("|")
			.map((text) => text.trim());
		const images = this.querySelectorAll<HTMLImageElement>(
			'img[slot="output"], [slot="output"] img',
		);
		const alt = written[this.#figures] || images[this.#figures]?.alt || "";
		this.#figures++;
		if (this.code === this.#code.original)
			return alt || `Figure ${this.#figures}, with no description`;
		return alt
			? `Figure ${this.#figures}, from edited code. The original showed: ${alt}`
			: `Figure ${this.#figures}, from edited code`;
	}

	static shown(part: Element): void {
		((part.getRootNode() as ShadowRoot).host as CalliePy).#matchTheme();
	}

	/** Keeps figures readable in a new theme, and offers to redraw them. */
	#matchTheme(): void {
		const old = this.#output.matchTheme();
		if (this.#controller) return;
		if (old) {
			this.#status.say(
				`This figure is for a ${old} page. Run again to redraw it.`,
			);
			this.#status.aboutTheme = true;
		} else if (this.#status.aboutTheme) this.#status.say(null);
	}

	/** A problem that kept the code from running. Any saved output stays below it. */
	#problem(kind: RunProblem["kind"], message: string): void {
		this.#output.problems.push({ kind, message });
		this.#output.element.querySelector(".problem")?.remove();
		const text = this.#output.saved
			? `${message} The saved output is still below.`
			: message;
		const note = make("p", "note problem", "note problem", text);
		this.#output.element.prepend(note);
		this.#output.element.hidden = false;
		this.#status.speak(text);
	}

	// ---------- Asking the reader ----------

	/** Asks what input() asks, in the output. */
	async #askInput(
		prompt: string,
		secret: boolean,
		signal: AbortSignal,
	): Promise<string | undefined> {
		if (signal.aborted) return undefined;
		const { host } = this;
		const waiting = host
			? `Waiting for your answer, which goes to ${host}`
			: "Waiting for your answer";
		this.#status.say(waiting);
		// The reader may be typing somewhere else by now.
		const focused = document.activeElement;
		const focus =
			!focused ||
			focused === document.body ||
			focused === this ||
			isRunningAll(focused);
		const { news } = this.#output;
		const answer = this.#output.ask(prompt, secret, signal, focus);
		// A field that takes the keyboard says its own question.
		this.#status.speak([news, focus ? "" : prompt, waiting].join("\n"));
		await answer;
		this.#status.sayRunningSoon();
		return answer;
	}

	/** Shows Reset once there's something to put back. */
	#setChanged(changed: boolean): void {
		if (!changed && this.shadowRoot?.activeElement === this.#reset)
			this.#run.focus();
		this.#reset.hidden = !changed;
	}

	// ---------- Telling the reader what's happening ----------

	#setState(state: CallieState): void {
		if (state === this.#state) return;
		this.#state = state;
		const busy = state !== "idle";
		this.#run.textContent = busy ? "Stop" : "Run";
		this.#run.classList.toggle("stop", busy);
		this.#run.setAttribute("part", busy ? "button stop" : "button run");
		if (busy) this.#run.removeAttribute("aria-keyshortcuts");
		else this.#run.setAttribute("aria-keyshortcuts", "Shift+Enter");
		if (state !== "loading") this.#status.endLoading();
		this.dispatchEvent(
			new CustomEvent("callie-state", { detail: { state }, bubbles: true }),
		);
	}
}

const packagesOf = (block: Element) =>
	parsePackages(block.getAttribute("packages"), document.baseURI);
