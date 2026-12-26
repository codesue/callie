// <callie-py>: a Python code block you can edit and run.

import { colorsOf } from "./colors.ts";
import type { Editor } from "./editor.ts";
import { codeIn, savedIn, type View } from "./format.ts";
import { renderCode } from "./highlight.ts";
import { OutputView } from "./output.ts";
import { packageName, parsePackages } from "./packages.ts";
import type { RunProblem, RunReport } from "./report.ts";
import type { RunEvent, RunResult } from "./runtimes/types.ts";
import { type Place, placeFor, runtimeFor } from "./settings.ts";
import { styleSheets } from "./styles/sheets.ts";
import { dedent, megabytes, plural } from "./text.ts";

export type CallieState = "idle" | "queued" | "loading" | "running";

/** In CSS pixels. */
const NARROW = 480;

/** In milliseconds. Quicker runs would only flash the message. */
const RUNNING_AFTER = 300;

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

/** Blocks on the page by session name, so each can say how many others share it. */
const sessions = new Map<string, Set<CalliePy>>();

/** Sessions that changed, to describe once all the changes are in. */
const changed = new Set<string>();

/** Every block that's on the page now. */
const blocks = new Set<CalliePy>();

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

/** Servers the reader has agreed to send code to. It lasts until the page closes. */
const allowed = new Set<string>();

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
	#original = "";
	#state: CallieState = "idle";
	#session: string | undefined;
	#controller: AbortController | undefined;
	#finished: Promise<RunReport> = Promise.resolve({
		result: "skipped",
		outputs: [],
		problems: [],
	});
	/** Whether the latest run's code has started. */
	#started = false;
	/** Set on a session's first block while it runs them all. */
	#stopAll: AbortController | undefined;
	/** What Run all says beside it, when there's news. */
	#allNews = "";
	/** Whether this block has run in its session since Python last started. */
	#ran = false;
	#figures = 0;
	/** The colors that figures from the latest run are drawn in. */
	#colors = { ink: "", paper: "" };
	#editor: Editor | undefined;
	#editorAsked = false;
	#output = new OutputView();

	#block!: HTMLElement;
	#all!: HTMLButtonElement;
	#about!: HTMLElement;
	#copy!: HTMLButtonElement;
	#code!: HTMLElement;
	#source!: HTMLElement;
	#input!: HTMLTextAreaElement;
	#run!: HTMLButtonElement;
	#reset!: HTMLButtonElement;
	#status!: HTMLElement;
	#progress!: HTMLProgressElement;
	#ask!: HTMLElement;
	#spoken!: HTMLElement;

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
		blocks.add(this);
		this.#joinSession();
	}

	disconnectedCallback(): void {
		blocks.delete(this);
		this.#leaveSession();
		// Moving a block disconnects it for a moment. Only a removed block stops.
		queueMicrotask(() => {
			if (this.isConnected) return;
			this.#stopAll?.abort();
			this.stop();
		});
	}

	attributeChangedCallback(name: string): void {
		if (!this.#ready) return;
		if (name === "bare") this.#applyStyles();
		else if (name === "session" && this.isConnected) this.#joinSession();
		else {
			this.#describe();
			CalliePy.#describeSoon(this.#session);
		}
	}

	// ---------- What a page can call ----------

	/** The code as it is now, with the reader's edits. */
	get code(): string {
		if (!this.#ready) return dedent(codeIn<Node>(this, PAGE));
		return this.#editor?.value ?? this.#input.value;
	}

	set code(text: string) {
		if (!this.#ready) {
			// This is the code that Reset goes back to.
			this.textContent = text;
			return;
		}
		if (this.#editor) this.#editor.value = text;
		else {
			this.#input.value = text;
			this.#paint();
		}
		this.#setChanged(true);
	}

	get state(): CallieState {
		return this.#state;
	}

	/** The server this block runs on, such as mybinder.org. Undefined if it's the browser. */
	get host(): string | undefined {
		const place = this.#place();
		return place?.kind === "pyodide" ? undefined : place?.host;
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
		this.code = this.#original;
		this.#showSaved();
		this.#say(null);
		this.#setChanged(false);
		this.#speak("Reset to the original code.");
	}

	/** Copies the code as it is now. */
	async copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(this.code);
		} catch {
			// The page isn't secure, or the browser said no. Try the older way.
			if (!this.#copyFromField()) {
				this.#selectAll();
				this.#say("Press Ctrl+C or Command+C to copy");
				this.#speak(
					"The code is selected. Press Control C or Command C to copy.",
				);
				return;
			}
		}
		this.#copy.classList.add("copied");
		this.#speak("Copied.");
		clearTimeout(this.#copied);
		this.#copied = setTimeout(() => {
			this.#copy.classList.remove("copied");
		}, COPIED_FOR);
	}

	#copied: ReturnType<typeof setTimeout> | undefined;

	/** Copies from a field nobody sees, so the reader's place in the code stays put. */
	#copyFromField(): boolean {
		const focused = this.shadowRoot?.activeElement as HTMLElement | null;
		const field = document.createElement("textarea");
		field.readOnly = true;
		field.value = this.code;
		field.style.cssText = "position: fixed; inset: 0 auto auto 0; opacity: 0";
		this.shadowRoot?.append(field);
		field.focus({ preventScroll: true });
		field.select();
		const copied = document.execCommand("copy");
		field.remove();
		focused?.focus({ preventScroll: true });
		return copied;
	}

	// ---------- Setting up ----------

	#setUp(): void {
		this.#ready = true;
		const root = this.attachShadow({ mode: "open", slotAssignment: "manual" });
		root.innerHTML = TEMPLATE;
		const find = <Kind extends HTMLElement>(selector: string) =>
			root.querySelector(selector) as Kind;
		this.#block = find(".block");
		this.#all = find(".all");
		this.#about = find(".about");
		this.#copy = find(".copy");
		this.#code = find(".code");
		this.#source = find(".source");
		this.#input = find(".input");
		this.#run = find(".run");
		this.#reset = find(".reset");
		this.#status = find(".status");
		this.#progress = find(".progress");
		this.#ask = find(".ask");
		this.#spoken = find(".spoken");
		this.#ask.after(this.#output.element);
		this.#applyStyles();

		widths?.observe(this.#block);
		this.#original = dedent(codeIn<Node>(this, PAGE));
		this.#input.value = this.#original;
		this.#paint();
		this.#showSaved();
		this.#say(null);

		this.#run.addEventListener("click", (event) => {
			// The second click of a double-click would undo the first.
			if (event.detail > 1) return;
			if (this.#controller) this.stop();
			else this.run();
		});
		this.#all.addEventListener("click", (event) => {
			if (event.detail > 1) return;
			if (this.#stopAll) this.#stopAll.abort();
			else this.#runAll();
		});
		// layout.css gives the output a transition too short to see, so this fires
		// when its text changes color, whatever the reason.
		this.#output.element.addEventListener("transitionend", () =>
			this.#matchTheme(),
		);
		this.#reset.addEventListener("click", () => this.reset());
		this.#copy.addEventListener("click", () => this.copy());
		// The space around the code is part of the field, so one line is easy to tap.
		this.#code.addEventListener("click", (event) => {
			if (event.target !== this.#code) return;
			(this.#editor ?? this.#input).focus();
		});
		this.#input.addEventListener("input", () => {
			this.#paint();
			this.#setChanged(true);
			this.#loadEditor();
		});
		this.#input.addEventListener("compositionstart", () => {
			this.#composing = true;
		});
		this.#input.addEventListener("compositionend", () => {
			this.#composing = false;
		});
		// Capturing, so it comes before the editor's own keys.
		this.#code.addEventListener("keydown", (event) => this.#onKey(event), true);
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

	// ---------- Sessions ----------

	#joinSession(): void {
		this.#leaveSession();
		this.#session = this.getAttribute("session")?.trim() || undefined;
		if (this.#session) {
			const members = sessions.get(this.#session) ?? new Set();
			sessions.set(this.#session, members.add(this));
			CalliePy.#describeSoon(this.#session);
		} else this.#describe();
	}

	#leaveSession(): void {
		const session = this.#session;
		this.#session = undefined;
		if (session && sessions.get(session)?.delete(this))
			CalliePy.#describeSoon(session);
	}

	/** Pages add many blocks at once, so each session is described after the last one. */
	static #describeSoon(session: string | undefined): void {
		if (!session) return;
		if (changed.size === 0)
			queueMicrotask(() => {
				const names = [...changed];
				changed.clear();
				for (const name of names) CalliePy.#describeSession(name);
			});
		changed.add(session);
	}

	/** Describes a session's blocks, and looks up where each one runs only once. */
	static #describeSession(name: string): void {
		const groups = new Map<string | undefined, CalliePy[]>();
		for (const block of sessions.get(name) ?? []) {
			const place = JSON.stringify(block.#place());
			groups.set(place, [...(groups.get(place) ?? []), block]);
		}
		for (const [place, members] of groups) {
			members.sort(inPageOrder);
			for (const block of members) block.#describe(place ? members : []);
		}
	}

	/** The blocks that share this one's variables, in the order they're on the page. */
	#members(): CalliePy[] {
		const place = this.#place();
		const members = [...(sessions.get(this.#session ?? "") ?? [])].filter(
			(block) => place && CalliePy.runsIn(block, place),
		);
		return members.sort(inPageOrder);
	}

	/** The lines above the code: where it runs, and who shares its variables. */
	#describe(members = this.#members()): void {
		const facts: [string, string][] = [];
		if (this.host) facts.push(["place", `Runs on ${this.host}`]);
		// While the blocks run, the button stays where it was pressed.
		const top = members.find((block) => block.#stopAll) ?? members[0];
		const first = members.length > 1 && top === this;
		this.#describeAll(first ? members.length : 0);
		if (this.#session && !first) {
			const others = members.length - 1;
			facts.push([
				"session",
				others > 0
					? `Shares variables with ${plural(others, "other block")} (${this.#session})`
					: "Keeps its variables between runs",
			]);
		}
		this.#about.replaceChildren(
			...facts.map(([name, text]) => {
				const line = document.createElement("span");
				line.className = name;
				line.setAttribute("part", name);
				line.style.display = "block";
				line.textContent = text;
				return line;
			}),
		);
		this.#about.hidden = facts.length === 0;
		this.#block.setAttribute(
			"aria-label",
			this.getAttribute("label") ?? "Python code block",
		);
		this.#input.readOnly = this.hasAttribute("readonly");
		this.#editor?.setReadOnly(this.#input.readOnly);
	}

	/** The button above a session's first block that runs them all. */
	#describeAll(count: number): void {
		this.#all.hidden = count === 0;
		const [label, fact] = this.#all.children as unknown as HTMLElement[];
		if (!label || !fact) return;
		label.textContent = this.#stopAll ? "Stop all" : runAllLabel(count);
		fact.textContent =
			count === 0
				? ""
				: this.#allNews || `They share variables (${this.#session})`;
		this.#all.classList.toggle("stop", this.#stopAll !== undefined);
	}

	/** Puts news beside Run all. With none, it says what the blocks share. */
	#sayAll(news: string): void {
		this.#allNews = news;
		this.#describe();
	}

	#place(): Place | undefined {
		try {
			return placeFor(this);
		} catch {
			return undefined;
		}
	}

	// ---------- Running ----------

	/** Runs the session's blocks in order, until one doesn't finish. */
	async #runAll(): Promise<void> {
		const blocks = this.#members();
		this.#stopAll = new AbortController();
		const { signal } = this.#stopAll;
		let last = "";
		for (const [i, block] of blocks.entries()) {
			this.#sayAll(`Running ${i + 1} of ${blocks.length}`);
			const stop = () => block.stop();
			signal.addEventListener("abort", stop);
			const { result } = await block.run();
			signal.removeEventListener("abort", stop);
			if (result === "done" && !signal.aborted) continue;
			// Saying no to a server isn't news.
			if (result !== "skipped") last = `Stopped at block ${i + 1}`;
			break;
		}
		this.#stopAll = undefined;
		this.#sayAll(last);
		CalliePy.#describeSoon(this.#session);
		if (last) this.#speak(last);
	}

	async #runNow(signal: AbortSignal): Promise<RunReport> {
		this.#output.element.querySelector(".problem")?.remove();
		this.#output.problems = [];
		this.#started = false;
		let result: RunReport["result"] = "failed";
		const [first] = this.#members();
		if (first && !first.#stopAll) first.#sayAll("");
		try {
			const ended = await this.#runIn(this.#place(), signal);
			result = ended === "restarted" ? "stopped" : ended;
		} catch (error) {
			console.warn("Callie couldn't load the rest of itself.", error);
			this.#problem(
				"unavailable",
				"Couldn't download Callie's Python loader. Check your connection, then press Run to try again.",
			);
			this.#say(null);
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
		if (!(await this.#agreed(place, signal))) {
			this.#say(null);
			return "skipped";
		}
		this.#setState("loading");
		this.#colors = colorsOf(this.#output.element);
		const runtime = await runtimeFor(place, () => stateLost(place));
		const result = await runtime.run(
			{
				code: this.code,
				filename: this.#session
					? `<block ${this.#members().indexOf(this) + 1}>`
					: "<this block>",
				session: this.#session,
				packages: this.#packages,
				rich: this.hasAttribute("rich-output"),
				...this.#colors,
			},
			{
				signal,
				onEvent: (event) => this.#onEvent(event),
				askToken: (host, again) => this.#askToken(host, again, signal),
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
				this.#say("Waiting for another block to finish");
				break;
			case "loading":
				this.#onLoading(event);
				break;
			case "running":
				this.#ran = this.#started = true;
				this.#figures = 0;
				this.#output.start();
				this.#setState("running");
				this.#sayRunningSoon();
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
				this.#speak([`${type}${where}: ${message}`, ...hints].join("\n"));
				break;
			}
			case "interrupted":
				if (!this.#controller?.signal.aborted) {
					const message = `${this.host ?? "The code itself"} interrupted this run before it finished.`;
					this.#output.problems.push({ kind: "interrupted", message });
					this.#output.note(message);
					this.#speak(message);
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

	#sayRunningSoon(): void {
		clearTimeout(this.#runningSoon);
		this.#runningSoon = setTimeout(() => this.#say("Running"), RUNNING_AFTER);
	}

	#onLoading({ label, loaded, total }: RunEvent & { kind: "loading" }): void {
		if (this.#state !== "loading") this.#setState("loading");
		// Under a tenth of a megabyte, the numbers aren't worth reading.
		const sized = total !== undefined && total > 100_000;
		const size = sized
			? `: ${megabytes(Math.min(loaded ?? 0, total))} of ${megabytes(total)} MB`
			: "";
		const complete = sized && loaded !== undefined && loaded >= total;
		this.#say(
			complete && label === "Downloading Python"
				? "Starting Python"
				: label + size,
		);
		this.#progress.hidden = false;
		if (sized && loaded !== undefined && !complete)
			this.#progress.value = loaded / total;
		else this.#progress.removeAttribute("value");
		// Screen readers hear each thing once, with its full size.
		this.#speak(sized ? `${label}, ${megabytes(total)} MB` : label, label);
	}

	#finish(result: RunResult): void {
		if (result === "done") {
			this.#say(this.#output.empty ? "Done, with nothing to show" : null);
			this.#speak(
				this.#output.spoken
					? `Done. Output: ${this.#output.spoken}`
					: "Done, with nothing to show.",
			);
		} else if (result === "failed") this.#say(null);
		else {
			const message =
				result === "restarted" && variablesLost
					? "Stopped. Python restarted, so variables from earlier runs are gone."
					: "Stopped";
			this.#say(message);
			this.#speak(message);
		}
	}

	/**
	 * Tells a block that its session's variables are gone, unless it's the one
	 * being stopped. Returns whether it had any.
	 */
	static lostState(block: CalliePy): boolean {
		const lost = block.#ran && block.#session !== undefined;
		block.#ran = false;
		if (lost && !block.#controller)
			block.#say("Python restarted, so this block's variables are gone");
		return lost;
	}

	static runsIn(block: CalliePy, place: Place): boolean {
		return JSON.stringify(block.#place()) === JSON.stringify(place);
	}

	get #packages(): string[] {
		return parsePackages(this.getAttribute("packages"), document.baseURI);
	}

	/** Advice for errors that come from the page, not from the reader's code. */
	#hints({ type, missing, standard }: RunEvent & { kind: "error" }): string[] {
		if (missing && this.host)
			return [
				`${missing} isn't installed on ${this.host}. The page's author can add it there.`,
			];
		if (standard)
			return [
				`${missing} is part of Python, but it doesn't work in the browser.`,
			];
		if (missing) {
			// Blocks in a session share its packages too.
			const listed = [
				...new Set(
					[this, ...this.#members()].flatMap((block) =>
						block.#packages.map(packageName),
					),
				),
			];
			return [
				`${missing} isn't available here. This block can use Python's standard library${
					listed.length > 0 ? ` and ${listed.join(", ")}` : ""
				}.`,
			];
		}
		const members = this.#members();
		const earlier = members.slice(0, members.indexOf(this));
		if (type === "NameError" && earlier.some((block) => !block.#ran))
			return [
				`This block uses variables from the ones above it. To run them in order, press ${runAllLabel(members.length)} above the first one.`,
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
		if (this.code === this.#original)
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
		if (old)
			this.#say(`This figure is for a ${old} page. Run again to redraw it.`);
		else if (this.#status.textContent?.startsWith("This figure is for"))
			this.#say(null);
	}

	/** A problem that kept the code from running. Any saved output stays below it. */
	#problem(kind: RunProblem["kind"], message: string): void {
		this.#output.problems.push({ kind, message });
		this.#output.element.querySelector(".problem")?.remove();
		const note = document.createElement("p");
		note.className = "note problem";
		note.setAttribute("part", "note problem");
		note.textContent = this.#output.saved
			? `${message} The saved output is still below.`
			: message;
		this.#output.element.prepend(note);
		this.#output.element.hidden = false;
		this.#speak(note.textContent);
	}

	// ---------- Asking the reader ----------

	/** Asks once a page before sending code to a server. */
	async #agreed(place: Place, signal: AbortSignal): Promise<boolean> {
		if (place.kind === "pyodide" || allowed.has(place.host)) return true;
		const answer = await this.#askReader(
			`Running this sends the code to ${place.host}, outside your browser. Don't add anything private to it.`,
			`Run on ${place.host}`,
			signal,
		);
		if (answer === undefined) return false;
		allowed.add(place.host);
		return true;
	}

	#askToken(
		host: string,
		again: boolean,
		signal: AbortSignal,
	): Promise<string | undefined> {
		return this.#askReader(
			`${host} ${again ? "didn't accept that token" : "needs a token"}. Callie keeps it in memory until this page closes.`,
			"Connect",
			signal,
			"Token",
		);
	}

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
		this.#say(waiting);
		// The reader may be typing somewhere else by now.
		const focused = document.activeElement;
		const focus =
			!focused ||
			focused === document.body ||
			focused === this ||
			(focused instanceof CalliePy && focused.#stopAll !== undefined);
		const { news } = this.#output;
		const answer = this.#output.ask(prompt, secret, signal, focus);
		// A field that takes the keyboard says its own question.
		this.#speak([news, focus ? "" : prompt, waiting].join("\n"));
		await answer;
		this.#sayRunningSoon();
		return answer;
	}

	/** Shows a question under the controls. Undefined means no. */
	#askReader(
		question: string,
		confirm: string,
		signal: AbortSignal,
		field?: string,
	): Promise<string | undefined> {
		const { promise, resolve } = Promise.withResolvers<string | undefined>();
		const text = document.createElement("p");
		text.textContent = question;
		const form = document.createElement("form");
		const input = document.createElement("input");
		if (field) {
			const label = document.createElement("label");
			label.textContent = `${field} `;
			input.type = "password";
			input.autocomplete = "off";
			label.append(input);
			form.append(label);
		}
		const yes = document.createElement("button");
		yes.className = "confirm";
		yes.setAttribute("part", "button run confirm");
		yes.textContent = confirm;
		const no = document.createElement("button");
		no.type = "button";
		no.setAttribute("part", "button cancel");
		no.textContent = "Cancel";
		form.append(yes, no);
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			resolve(field ? input.value.trim() : "yes");
		});
		no.addEventListener("click", () => resolve(undefined));
		signal.addEventListener("abort", () => resolve(undefined), { once: true });
		this.#ask.setAttribute("aria-label", question);
		this.#ask.replaceChildren(text, form);
		this.#ask.hidden = false;
		(field ? input : yes).focus();
		this.#speak(question);
		return promise.finally(() => {
			const focused = this.#ask.contains(
				this.shadowRoot?.activeElement ?? null,
			);
			this.#ask.hidden = true;
			this.#ask.replaceChildren();
			if (focused) this.#run.focus();
		});
	}

	// ---------- Editing ----------

	/** Colors the code behind the field, and leaves room for Copy after its first line. */
	#paint(): void {
		const { value } = this.#input;
		renderCode(this.#source, value);
		const [first = ""] = value.split("\n", 1);
		this.#source.style.setProperty("--_first", `${first.length}ch`);
	}

	/** Shows Reset once there's something to put back. */
	#setChanged(changed: boolean): void {
		if (!changed && this.shadowRoot?.activeElement === this.#reset)
			this.#run.focus();
		this.#reset.hidden = !changed;
	}

	#onKey(event: KeyboardEvent): void {
		if (event.key !== "Enter" || event.isComposing) return;
		if (event.shiftKey) {
			event.preventDefault();
			event.stopPropagation();
			this.run();
		} else if (
			event.target === this.#input &&
			!this.#input.readOnly &&
			!event.altKey &&
			!event.ctrlKey &&
			!event.metaKey
		) {
			// A new line keeps the indentation, and goes one level in after a colon.
			const before = this.#input.value.slice(0, this.#input.selectionStart);
			const line = before.slice(before.lastIndexOf("\n") + 1);
			const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
			const deeper = /:\s*(?:#.*)?$/.test(line) ? "    " : "";
			// It's deprecated, but it's the only way to type text that Undo can undo.
			if (document.execCommand("insertText", false, `\n${indent}${deeper}`))
				event.preventDefault();
		}
	}

	/** Swaps the plain field for the fuller editor, the first time the reader types. */
	async #loadEditor(): Promise<void> {
		if (this.#editorAsked) return;
		this.#editorAsked = true;
		// Touch keyboards work best with the browser's own text field.
		if (matchMedia("(pointer: coarse)").matches) return;
		let mountEditor: typeof import("./editor.ts").mountEditor;
		try {
			({ mountEditor } = await import("./editor.ts"));
		} catch (error) {
			// The plain field still works, so the reader doesn't need to know.
			console.warn("Callie couldn't load its editor.", error);
			return;
		}
		const input = this.#input;
		// Swapping halfway through a composed character would lose it.
		while (this.#composing)
			await new Promise((done) =>
				input.addEventListener("compositionend", () => setTimeout(done), {
					once: true,
				}),
			);
		if (!this.shadowRoot) return;
		const focused = this.shadowRoot.activeElement === input;
		this.#editor = mountEditor({
			parent: this.#code,
			root: this.shadowRoot,
			original: this.#original,
			code: input.value,
			selection: [input.selectionStart, input.selectionEnd],
			onEdit: () => this.#setChanged(true),
		});
		this.#editor.setReadOnly(input.readOnly);
		this.#code.classList.add("editing");
		this.#source.hidden = input.hidden = true;
		if (focused) this.#editor.focus();
	}

	#composing = false;

	#selectAll(): void {
		if (this.#editor) this.#editor.selectAll();
		else {
			this.#input.focus();
			this.#input.select();
		}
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
		if (state !== "loading") this.#progress.hidden = true;
		this.dispatchEvent(
			new CustomEvent("callie-state", { detail: { state }, bubbles: true }),
		);
	}

	#runningSoon: ReturnType<typeof setTimeout> | undefined;

	/** Sets the text beside Run. Null clears it. */
	#say(text: string | null): void {
		clearTimeout(this.#runningSoon);
		this.#status.classList.toggle("message", text !== null);
		this.#status.textContent = text;
	}

	#lastTopic = "";

	/** Tells screen readers something. The same topic isn't repeated. */
	#speak(text: string, topic = ""): void {
		if (topic && topic === this.#lastTopic) return;
		this.#lastTopic = topic;
		this.#spoken.textContent = text;
	}
}

const inPageOrder = (a: Node, b: Node) =>
	a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;

const runAllLabel = (count: number) =>
	count === 2 ? "Run both" : `Run all ${count}`;

/** Whether any session had variables when Python last restarted. */
let variablesLost = false;

/** Python restarted, so every session that ran in that place lost its variables. */
function stateLost(place: Place): void {
	variablesLost =
		[...blocks].filter(
			(block) => CalliePy.runsIn(block, place) && CalliePy.lostState(block),
		).length > 0;
}
