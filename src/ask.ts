// What a block asks the reader before it uses a server.

import { make } from "./make.ts";

/** Servers the reader has agreed to send code to. It lasts until the page closes. */
const allowed = new Set<string>();

export class ServerQuestions {
	readonly #panel: HTMLElement;
	readonly #next: HTMLElement;
	readonly #speak: (text: string) => void;

	/** Questions show in the panel. The keyboard goes from there to `next`. */
	constructor(
		panel: HTMLElement,
		next: HTMLElement,
		speak: (text: string) => void,
	) {
		this.#panel = panel;
		this.#next = next;
		this.#speak = speak;
	}

	/** Asks once a page before sending code to a server. */
	async agreesTo(host: string, signal: AbortSignal): Promise<boolean> {
		if (allowed.has(host)) return true;
		const answer = await this.#ask(
			`Running this sends the code to ${host}, outside your browser. Don't add anything private to it.`,
			`Run on ${host}`,
			signal,
		);
		if (answer === undefined) return false;
		allowed.add(host);
		return true;
	}

	/** Asks for a server's token, again if it refused the last one. */
	token(
		host: string,
		again: boolean,
		signal: AbortSignal,
	): Promise<string | undefined> {
		return this.#ask(
			`${host} ${again ? "didn't accept that token" : "needs a token"}. Callie keeps it in memory until this page closes.`,
			"Connect",
			signal,
			"Token",
		);
	}

	/** Shows a question under the controls. Undefined means no. */
	#ask(
		question: string,
		confirm: string,
		signal: AbortSignal,
		field?: string,
	): Promise<string | undefined> {
		const { promise, resolve } = Promise.withResolvers<string | undefined>();
		const form = make("form");
		const input = make("input");
		if (field) {
			const label = make("label", "", "", `${field} `);
			input.type = "password";
			input.autocomplete = "off";
			label.append(input);
			form.append(label);
		}
		const yes = make("button", "confirm", "button run confirm", confirm);
		const no = make("button", "", "button cancel", "Cancel");
		no.type = "button";
		form.append(yes, no);
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			resolve(field ? input.value.trim() : "yes");
		});
		no.addEventListener("click", () => resolve(undefined));
		signal.addEventListener("abort", () => resolve(undefined), { once: true });
		const panel = this.#panel;
		panel.setAttribute("aria-label", question);
		panel.replaceChildren(make("p", "", "", question), form);
		panel.hidden = false;
		(field ? input : yes).focus();
		this.#speak(question);
		return promise.finally(() => {
			const focused = panel.matches(":focus-within");
			panel.hidden = true;
			panel.replaceChildren();
			if (focused) this.#next.focus();
		});
	}
}
