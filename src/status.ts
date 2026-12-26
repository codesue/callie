// What a block says about itself: the line beside Run, how far a download is,
// and what screen readers hear.

import type { RunEvent } from "./runtimes/types.ts";
import { megabytes } from "./text.ts";

/** In milliseconds. Quicker runs would only flash the message. */
const RUNNING_AFTER = 300;

export class Status {
	/** Whether the line is about a figure's colors, which the page's theme can change. */
	aboutTheme = false;
	readonly #line: HTMLElement;
	readonly #progress: HTMLProgressElement;
	readonly #spoken: HTMLElement;
	#runningSoon: ReturnType<typeof setTimeout> | undefined;
	#lastTopic = "";

	constructor(
		line: HTMLElement,
		progress: HTMLProgressElement,
		spoken: HTMLElement,
	) {
		this.#line = line;
		this.#progress = progress;
		this.#spoken = spoken;
	}

	/** Sets the text beside Run. Null clears it. */
	say(text: string | null): void {
		clearTimeout(this.#runningSoon);
		this.aboutTheme = false;
		this.#line.classList.toggle("message", text !== null);
		this.#line.textContent = text;
	}

	sayRunningSoon(): void {
		clearTimeout(this.#runningSoon);
		this.#runningSoon = setTimeout(() => this.say("Running"), RUNNING_AFTER);
	}

	/** Tells screen readers something. The same topic isn't repeated. */
	speak(text: string, topic = ""): void {
		if (topic && topic === this.#lastTopic) return;
		this.#lastTopic = topic;
		this.#spoken.textContent = text;
	}

	loading({
		label,
		loaded = 0,
		total = 0,
		next,
	}: RunEvent & { kind: "loading" }): void {
		// Under a tenth of a megabyte, the numbers aren't worth reading.
		const sized = total > 100_000;
		const complete = sized && loaded >= total;
		const size = sized
			? `: ${megabytes(Math.min(loaded, total))} of ${megabytes(total)} MB`
			: "";
		this.say(complete && next ? next : label + size);
		this.#progress.hidden = false;
		if (sized && !complete) this.#progress.value = loaded / total;
		else this.#progress.removeAttribute("value");
		// Screen readers hear each thing once, with its full size.
		this.speak(sized ? `${label}, ${megabytes(total)} MB` : label, label);
	}

	endLoading(): void {
		this.#progress.hidden = true;
	}
}
