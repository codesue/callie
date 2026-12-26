// Everything a run shows under the code. Text goes into text nodes, never into
// HTML, so print("<b>hi</b>") shows exactly that.

import { colorsOf, contrast, isDark } from "./colors.ts";
import { isText, savedText, themeOf } from "./format.ts";
import type { RunOutput, RunProblem } from "./report.ts";
import { LONGEST_ANSWER } from "./runtimes/answer.ts";
import { MOST_RESULTS, MOST_TEXT, type RunEvent } from "./runtimes/types.ts";
import { overwrite, withoutColors, writeText } from "./text.ts";

type EventOf<Kind extends RunEvent["kind"]> = Extract<RunEvent, { kind: Kind }>;

const RICH_STYLE = `
:root { color-scheme: inherit; }
body { margin: 0; overflow-wrap: anywhere; }
table { border-collapse: collapse; }
th, td { padding: 4px 12px 4px 0; text-align: end; border: 0; border-block-end: 1px solid color-mix(in srgb, currentColor 18%, transparent); }
img, svg { max-width: 100%; height: auto; }`;

/**
 * How many times text can go between stdout and stderr and still be told apart.
 * Each turn takes an element, and tens of thousands freeze the page.
 */
const MOST_TURNS = 2000;

/** The most results in HTML. */
const MOST_PAGES = 50;

/** Which theme each <source> in a saved <picture> is for. */
const themes = new WeakMap<HTMLSourceElement, string>();

function make<Tag extends keyof HTMLElementTagNameMap>(
	tag: Tag,
	className: string,
	part: string,
	text = "",
): HTMLElementTagNameMap[Tag] {
	const element = document.createElement(tag);
	element.className = className;
	element.setAttribute("part", part);
	element.textContent = text;
	return element;
}

export class OutputView {
	readonly element = make("div", "output", "output");
	#spoken = "";
	#news = "";
	/** Printed text that arrived since the last frame. */
	#waiting = "";
	#waitingStream: "stdout" | "stderr" = "stdout";
	#stream: "stdout" | "stderr" | undefined;
	#done = new Text();
	#tail = new Text();
	#line = "";
	#pending = false;
	/** How much this run has shown, to stop at a limit. */
	#length = 0;
	#results = 0;
	/** How many of those are HTML. */
	#pages = 0;
	#turns = 0;
	/** What the block has already said is left out. */
	readonly #cuts = new Set<string>();
	/** Whether the run is going, and the HTML results that aren't laid out yet. */
	#running = false;
	#unloaded = 0;
	/** The code ended with an error, so its last line should be in view. */
	#ended = false;
	/** What went wrong in this run, for its report. */
	problems: RunProblem[] = [];
	/** What this run showed, for its report. Printed text can still grow, so it's an element. */
	#shown: (RunOutput | HTMLElement)[] = [];
	/** Figures with a clear background, and the colors they were drawn in. */
	readonly #drawn = new Map<HTMLImageElement, ReturnType<typeof colorsOf>>();
	#sources: HTMLSourceElement[] = [];
	/** What input() is asking. It stays last. */
	#question: HTMLFormElement | null = null;

	constructor() {
		this.element.hidden = true;
		this.element.setAttribute("role", "group");
		this.element.setAttribute("aria-label", "Output");
	}

	/** What has been shown since the last clear, shortened, for screen readers. */
	get spoken(): string {
		this.#write();
		return this.#spoken;
	}

	/** What the run has shown so far, without what Callie says about it. */
	get shown(): RunOutput[] {
		this.#write();
		return this.#shown.map((item) =>
			item instanceof HTMLElement
				? { kind: "text", text: item.textContent ?? "" }
				: item,
		);
	}

	/** Whether this shows what the author saved, and not a run. */
	get saved(): boolean {
		return this.element.part.contains("saved");
	}

	get empty(): boolean {
		this.#write();
		return this.element.childElementCount === 0;
	}

	clear(): void {
		this.element.replaceChildren();
		this.element.hidden = true;
		this.element.style.minBlockSize = "";
		this.#length = this.#results = this.#turns = 0;
		this.#pages = this.#unloaded = 0;
		this.#cuts.clear();
		this.element.setAttribute("aria-label", "Output");
		this.element.part.remove("saved");
		this.#stream = undefined;
		this.#spoken = this.#news = this.#waiting = "";
		this.#drawn.clear();
		this.#sources = [];
	}

	/**
	 * Clears the panel for a run. It stays as tall as it was until the run ends,
	 * so the page below doesn't jump up and back down.
	 */
	start(): void {
		const height = this.element.offsetHeight;
		this.clear();
		this.#shown = [];
		this.#running = true;
		if (height === 0) return;
		this.element.style.minBlockSize = `${height}px`;
		this.element.hidden = false;
	}

	/** Makes the panel fit what the run showed. */
	end(): void {
		this.#running = false;
		this.#fit();
	}

	#fit(): void {
		if (this.#running || this.#unloaded > 0) return;
		this.element.style.minBlockSize = "";
		if (this.empty) this.element.hidden = true;
	}

	/** Shows the output the author saved in the page. Only screen readers hear that it's saved. */
	showSaved(saved: Element[]): void {
		this.clear();
		for (const element of saved) {
			if (isText(element.localName)) {
				const text = savedText(element.textContent ?? "");
				if (text) this.element.append(make("pre", "text", "output-text", text));
				continue;
			}
			// Figures and tables stay the author's own elements, with their alt text.
			const slot = document.createElement("slot");
			this.element.append(slot);
			slot.assign(element);
			if (element.matches("picture")) this.#showPicture(element);
		}
		// An author can leave a block without output by keeping an empty one.
		if (this.element.childElementCount === 0) return;
		this.element.setAttribute("aria-label", "Saved output");
		this.element.part.add("saved");
		this.matchTheme();
		this.#settle(false);
	}

	/** Gets ready to pick the version of a saved figure that goes with this block. */
	#showPicture(picture: Element): void {
		for (const source of picture.querySelectorAll("source")) {
			const theme = themeOf(source.media);
			if (theme) themes.set(source, theme);
			if (themes.has(source)) this.#sources.push(source);
		}
		// Styles in here reach the <picture>, but not the image in it.
		const image = picture.querySelector("img");
		if (image)
			image.style.cssText += "; max-inline-size: 100%; block-size: auto";
	}

	/**
	 * Keeps figures readable when the theme around them changes. A saved one
	 * switches to its other version. One from a run goes on the color it was
	 * drawn for, because drawing it again would run the code again. Then this
	 * returns the theme it was drawn for.
	 */
	matchTheme(): "light" | "dark" | undefined {
		if (this.#sources.length + this.#drawn.size === 0) return undefined;
		const now = colorsOf(this.element);
		for (const source of this.#sources) {
			const fits = themes.get(source) === (isDark(now) ? "dark" : "light");
			source.media = fits ? "all" : "not all";
		}
		let old: "light" | "dark" | undefined;
		for (const [image, colors] of this.#drawn) {
			const readable = contrast(colors.ink, now.paper) >= 4.5;
			image.classList.toggle("on-paper", !readable);
			if (!readable) old = isDark(colors) ? "dark" : "light";
		}
		return old;
	}

	/** Text can arrive thousands of times a second, so it shows once a frame. */
	text({ stream, text }: EventOf<"text">): void {
		// C code and servers send text that runner.py doesn't count.
		const room = MOST_TEXT - this.#length;
		if (room > 0) {
			this.#length += text.length;
			if (stream !== this.#waitingStream && this.#turns < MOST_TURNS) {
				this.#write();
				this.#turns++;
				this.#waitingStream = stream;
			}
			if (!this.#waiting) requestAnimationFrame(() => this.#write());
			this.#waiting += text.slice(0, room);
		}
		if (text.length <= room) return;
		this.#write();
		this.cut({ kind: "cut", limit: MOST_TEXT });
	}

	/** Says once that the rest is left out. */
	cut({ limit }: EventOf<"cut">): void {
		const text = limit
			? `This printed more than Callie shows, so the rest is left out after ${limit.toLocaleString("en-US")} characters.`
			: "This showed more results than Callie keeps, so the rest are left out.";
		if (this.#cuts.has(text)) return;
		this.#cuts.add(text);
		this.problems.push({ kind: "cut", message: text });
		this.note(text);
	}

	/** Counts one more value or figure. runner.py counts them too, but not a server's own. */
	#hasRoom(): boolean {
		if (++this.#results <= MOST_RESULTS) return true;
		this.cut({ kind: "cut" });
		return false;
	}

	/** Shows the text that's waiting. */
	#write(): void {
		const text = this.#waiting;
		const stream = this.#waitingStream;
		if (!text) return;
		this.#waiting = "";
		if (this.#stream !== stream) {
			this.#stream = stream;
			this.#line = "";
			this.#done = new Text();
			this.#tail = new Text();
			const span = document.createElement("span");
			span.className = stream;
			span.setAttribute("part", stream);
			span.append(this.#done, this.#tail);
			const last = this.#question
				? this.#question.previousElementSibling
				: this.element.lastElementChild;
			if (last?.classList.contains("printed")) last.append(span);
			else {
				const pre = make("pre", "text printed", "output-text");
				pre.append(span);
				this.#shown.push(pre);
				this.element.insertBefore(pre, this.#question);
			}
		}
		const { finished, line } = writeText(this.#line, text);
		this.#done.appendData(finished);
		this.#line = line;
		this.#tail.data = overwrite(line);
		this.#speak(text);
		this.#settle();
	}

	value(event: EventOf<"value">): void {
		if (!this.#hasRoom()) return;
		// Each one is a page of its own, so a loop of them would freeze this one.
		if (event.html !== undefined && ++this.#pages > MOST_PAGES) {
			this.cut({ kind: "cut" });
			return;
		}
		const { html, text } = event;
		if (html !== undefined) this.#add(this.#rich(html), { kind: "html", html });
		else
			this.#add(make("pre", "text value", "output-text value", text), {
				kind: "text",
				text,
			});
		this.#speak(text);
	}

	/** Shows HTML in a frame that can't run scripts or reach the page's styles. */
	#rich(html: string): HTMLIFrameElement {
		const frame = make("iframe", "rich", "rich");
		frame.title = "Output";
		frame.setAttribute(
			"sandbox",
			"allow-same-origin allow-popups allow-popups-to-escape-sandbox",
		);
		frame.srcdoc = `<!DOCTYPE html><base target="_blank"><style>${RICH_STYLE}</style><body>${html}`;
		this.#unloaded++;
		frame.addEventListener("load", () => {
			const page = frame.contentDocument;
			if (!page) return;
			const matchPage = () => {
				const { color, colorScheme, fontFamily, fontSize, lineHeight } =
					getComputedStyle(this.element);
				page.documentElement.style.colorScheme = colorScheme;
				Object.assign(page.body.style, {
					color,
					fontFamily,
					fontSize,
					lineHeight,
				});
			};
			matchPage();
			// layout.css gives the frame a transition too short to see, so this fires
			// when the text around it changes color or size, whatever the reason.
			frame.addEventListener("transitionend", matchPage);
			const resize = () => {
				frame.style.blockSize = `${page.documentElement.offsetHeight}px`;
				this.#settle();
			};
			new ResizeObserver(resize).observe(page.documentElement);
			resize();
			this.#unloaded--;
			this.#fit();
		});
		return frame;
	}

	/** `colors` are the ones that the run was asked to draw in. */
	figure(
		event: EventOf<"figure">,
		alt: string,
		colors: ReturnType<typeof colorsOf>,
	): void {
		if (!this.#hasRoom()) return;
		const image = make("img", "figure", "figure");
		const { width, height } = event;
		const src = `data:image/png;base64,${event.data}`;
		Object.assign(image, { src, width, height, alt });
		if (event.clear) {
			this.#drawn.set(image, colors);
			image.style.setProperty("--_paper", colors.paper);
		}
		image.addEventListener("load", () => this.#settle());
		this.#add(image, { kind: "figure", src, width, height, alt });
		this.#speak(`Figure: ${alt}`);
	}

	/** The error itself stands out, and the lines that led to it stay quiet. */
	error({ type, traceback, message }: EventOf<"error">): void {
		const end = traceback.endsWith(message) ? message.length : 0;
		const start = traceback.lastIndexOf("\n", traceback.length - end - 1) + 1;
		const last = traceback.slice(start);
		this.problems.push({ kind: "error", type, message: last });
		const pre = make("pre", "text traceback", "output-text traceback");
		pre.append(traceback.slice(0, start), make("span", "error", "error", last));
		// Its last line says what went wrong, even under a tall figure.
		this.#ended = true;
		this.#add(pre);
	}

	/** A sentence from Callie, not from the code. */
	note(text: string): void {
		this.#add(make("p", "note", "note", text));
	}

	/** Adds something under the rest. `shown` is what the run's report has for it. */
	#add(element: Element, shown?: RunOutput): void {
		this.#write();
		if (shown) this.#shown.push(shown);
		// Anything printed after this starts a new piece of text.
		this.#stream = undefined;
		this.element.insertBefore(element, this.#question);
		this.#settle();
	}

	/**
	 * Shows what input() asks, and a field for the answer. Then both turn into
	 * text, as they would in a terminal. Undefined means the reader pressed Stop.
	 * `focus` says whether the field takes the keyboard.
	 */
	async ask(
		prompt: string,
		secret: boolean,
		signal: AbortSignal,
		focus: boolean,
	): Promise<string | undefined> {
		// Only the last line goes beside the field.
		const start = prompt.lastIndexOf("\n") + 1;
		const last = prompt.slice(start);
		const print = (text: string) =>
			this.text({ kind: "text", stream: "stdout", text });
		if (start > 0) print(prompt.slice(0, start));
		this.#write();

		const form = make("form", "question", "question");
		const field = make("input", "answer", "answer");
		field.type = secret ? "password" : "text";
		field.autocomplete = "off";
		field.autocapitalize = "off";
		field.spellcheck = false;
		field.maxLength = LONGEST_ANSWER;
		const enter = make("button", "enter", "button enter", "Enter");
		form.append(make("span", "prompt", "prompt", last), field, enter);
		// A prompt can be as short as ">", so the line above it may say more.
		const before = this.element.lastElementChild?.textContent ?? "";
		const lines = `${before}\n${last}`;
		field.setAttribute(
			"aria-label",
			lines.split("\n").findLast((line) => /[\p{L}\p{N}]/u.test(line)) ??
				"Answer",
		);
		this.#question = form;
		this.element.append(form);
		this.#settle();
		if (focus) field.focus();

		const { promise, resolve } = Promise.withResolvers<string | undefined>();
		form.addEventListener("click", (event) => {
			if (event.target !== enter) field.focus();
		});
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			resolve(field.value);
		});
		signal.addEventListener("abort", () => resolve(undefined), { once: true });
		const answer = await promise;

		// The keyboard stays here, so another Enter can't press Stop or Run.
		if (form.matches(":focus-within")) this.#rest();
		form.remove();
		this.#question = null;
		print(`${last}${secret ? "" : (answer ?? "")}\n`);
		this.#write();
		this.#news = "";
		return answer;
	}

	/** Holds the keyboard until the next question, or until the reader moves on. */
	#rest(): void {
		const { element } = this;
		element.classList.add("resting");
		// With -1 here, Tab gets lost in some browsers.
		element.tabIndex = 0;
		element.focus({ preventScroll: true });
		element.addEventListener(
			"blur",
			() => {
				element.classList.remove("resting");
				this.#letScroll();
			},
			{ once: true },
		);
	}

	/** What has been shown since the last question, shortened, for screen readers. */
	get news(): string {
		this.#write();
		return this.#news;
	}

	#speak(text: string): void {
		this.#news = `${this.#news}${withoutColors(text)}\n`.slice(-300);
		if (this.#spoken.length < 300)
			this.#spoken = `${this.#spoken}${withoutColors(text)}\n`.slice(0, 300);
	}

	/** After a change: shows the panel, follows new text, and lets a keyboard scroll it. */
	#settle(printing = true): void {
		const { element } = this;
		element.hidden = false;
		if (this.#pending) return;
		this.#pending = true;
		// Measuring makes the browser lay the page out, which adds up for many blocks.
		const follow =
			printing &&
			element.scrollHeight - element.scrollTop - element.clientHeight < 40;
		requestAnimationFrame(() => {
			this.#pending = false;
			if (
				this.#ended ||
				(follow && element.querySelector(".printed, .question"))
			)
				element.scrollTop = element.scrollHeight;
			this.#ended = false;
			this.#letScroll();
		});
	}

	/** A keyboard can reach the panel only if there's something to scroll. */
	#letScroll(): void {
		const { element } = this;
		const { scrollHeight, clientHeight, scrollWidth, clientWidth } = element;
		if (scrollHeight > clientHeight + 1 || scrollWidth > clientWidth + 1)
			element.tabIndex = 0;
		else if (!element.classList.contains("resting"))
			element.removeAttribute("tabindex");
	}
}
