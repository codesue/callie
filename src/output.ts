// Everything a run shows under the code. Text goes into text nodes, never into
// HTML, so print("<b>hi</b>") shows exactly that.

import { colorsOf, contrast, isDark } from "./colors.ts";
import type { RunEvent } from "./runtimes/types.ts";
import { overwrite, withoutColors, writeText } from "./text.ts";

type EventOf<Kind extends RunEvent["kind"]> = Extract<RunEvent, { kind: Kind }>;

const RICH_STYLE = `
:root { color-scheme: inherit; }
body { margin: 0; overflow-wrap: anywhere; }
table { border-collapse: collapse; }
th, td { padding: 4px 12px 4px 0; text-align: end; border: 0; border-block-end: 1px solid color-mix(in srgb, currentColor 18%, transparent); }
img, svg { max-width: 100%; height: auto; }`;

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
	readonly #label = make("p", "output-label", "output-label");
	readonly #slot = document.createElement("slot");
	#spoken = "";
	/** Printed text that arrived since the last frame. */
	#waiting = "";
	#waitingStream: "stdout" | "stderr" = "stdout";
	#stream: "stdout" | "stderr" | undefined;
	#done = new Text();
	#tail = new Text();
	#line = "";
	#pending = false;
	/** Figures with a clear background, and the colors they were drawn in. */
	readonly #drawn = new Map<HTMLImageElement, ReturnType<typeof colorsOf>>();
	#sources: HTMLSourceElement[] = [];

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

	get empty(): boolean {
		this.#write();
		return this.element.childElementCount === 0;
	}

	clear(): void {
		this.element.replaceChildren();
		this.element.hidden = true;
		this.element.setAttribute("aria-label", "Output");
		this.#stream = undefined;
		this.#spoken = this.#waiting = "";
		this.#drawn.clear();
		this.#sources = [];
	}

	/** Shows the output the author saved in the page, labeled as saved. */
	showSaved(saved: Element[]): void {
		this.clear();
		if (saved.length === 0) return;
		this.#label.textContent = "Saved output";
		this.element.setAttribute("aria-label", "Saved output");
		const rest: Element[] = [];
		this.element.append(this.#label);
		for (const element of saved) {
			if (/^(PRE|SAMP|CODE)$/.test(element.tagName))
				this.element.append(
					make(
						"pre",
						"text",
						"output-text",
						element.textContent?.replace(/^\n|\s+$/g, ""),
					),
				);
			else rest.push(element);
		}
		// Figures and tables stay the author's own elements, with their alt text.
		if (rest.length > 0) {
			this.element.append(this.#slot);
			this.#slot.assign(...rest);
			for (const picture of rest.filter((item) => item.matches("picture")))
				this.#showPicture(picture);
			this.matchTheme();
		}
		this.#settle();
	}

	/** Gets ready to pick the version of a saved figure that goes with this block. */
	#showPicture(picture: Element): void {
		for (const source of picture.querySelectorAll("source")) {
			const [, theme] =
				/prefers-color-scheme:\s*(\w+)/.exec(source.media) ?? [];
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
		if (stream !== this.#waitingStream) this.#write();
		if (!this.#waiting) requestAnimationFrame(() => this.#write());
		this.#waitingStream = stream;
		this.#waiting += text;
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
			const last = this.element.lastElementChild;
			if (last?.classList.contains("printed")) last.append(span);
			else {
				const pre = make("pre", "text printed", "output-text");
				pre.append(span);
				this.element.append(pre);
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
		if (event.html !== undefined) this.#add(this.#rich(event.html));
		else this.#add(make("pre", "text value", "output-text value", event.text));
		this.#speak(event.text);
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
		});
		return frame;
	}

	/** `colors` are the ones that the run was asked to draw in. */
	figure(
		event: EventOf<"figure">,
		alt: string,
		colors: ReturnType<typeof colorsOf>,
	): void {
		const image = make("img", "figure", "figure");
		image.src = `data:image/png;base64,${event.data}`;
		image.width = event.width;
		image.height = event.height;
		image.alt = alt;
		if (event.clear) {
			this.#drawn.set(image, colors);
			image.style.setProperty("--_paper", colors.paper);
		}
		image.addEventListener("load", () => this.#settle());
		this.#add(image);
		this.#speak(`Figure: ${alt}`);
	}

	/** The error itself stands out, and the lines that led to it stay quiet. */
	error({ traceback, message }: EventOf<"error">): void {
		const end = traceback.endsWith(message) ? message.length : 0;
		const start = traceback.lastIndexOf("\n", traceback.length - end - 1) + 1;
		const pre = make("pre", "text traceback", "output-text traceback");
		pre.append(
			traceback.slice(0, start),
			make("span", "error", "error", traceback.slice(start)),
		);
		this.#add(pre);
	}

	/** A sentence from Callie, not from the code. */
	note(text: string): void {
		this.#add(make("p", "note", "note", text));
	}

	#add(element: Element): void {
		this.#write();
		// Anything printed after this starts a new piece of text.
		this.#stream = undefined;
		this.element.append(element);
		this.#settle();
	}

	#speak(text: string): void {
		if (this.#spoken.length < 300)
			this.#spoken = `${this.#spoken}${withoutColors(text)}\n`.slice(0, 300);
	}

	/** After a change: shows the panel, follows new text, and lets a keyboard scroll it. */
	#settle(): void {
		const { element } = this;
		element.hidden = false;
		if (this.#pending) return;
		this.#pending = true;
		const follow =
			element.scrollHeight - element.scrollTop - element.clientHeight < 40;
		requestAnimationFrame(() => {
			this.#pending = false;
			if (follow && element.querySelector(".printed"))
				element.scrollTop = element.scrollHeight;
			if (element.scrollHeight > element.clientHeight + 1) element.tabIndex = 0;
			else element.removeAttribute("tabindex");
		});
	}
}
