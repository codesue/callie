// The code in a block: a plain field with its colors behind it, and the fuller
// editor that takes its place once the reader types.

import type { Editor } from "./editor.ts";
import { renderCode } from "./highlight.ts";

export class CodeField {
	/** The author's code, which Reset goes back to. */
	readonly original: string;
	readonly #element: HTMLElement;
	readonly #source: HTMLElement;
	readonly #input: HTMLTextAreaElement;
	readonly #onEdit: () => void;
	#editor: Editor | undefined;
	#editorAsked = false;
	#composing = false;

	/** Fills in the template's code panel. `onRun` is for Shift+Enter. */
	constructor(
		element: HTMLElement,
		original: string,
		onEdit: () => void,
		onRun: () => void,
	) {
		this.#element = element;
		this.#source = element.querySelector(".source") as HTMLElement;
		this.#input = element.querySelector(".input") as HTMLTextAreaElement;
		this.#onEdit = onEdit;
		this.original = original;
		this.value = original;

		const input = this.#input;
		// The space around the code is part of the field, so one line is easy to tap.
		element.addEventListener("click", (event) => {
			if (event.target === element) (this.#editor ?? input).focus();
		});
		input.addEventListener("input", () => {
			this.#paint();
			onEdit();
			this.#loadEditor();
		});
		input.addEventListener("compositionstart", () => {
			this.#composing = true;
		});
		input.addEventListener("compositionend", () => {
			this.#composing = false;
		});
		// Capturing, so it comes before the editor's own keys.
		element.addEventListener(
			"keydown",
			(event) => {
				if (event.key !== "Enter" || event.isComposing) return;
				if (event.shiftKey) {
					event.preventDefault();
					event.stopPropagation();
					onRun();
				} else this.#onEnter(event);
			},
			true,
		);
	}

	/** The code as it is now, with the reader's edits. */
	get value(): string {
		return this.#editor?.value ?? this.#input.value;
	}

	set value(text: string) {
		if (this.#editor) this.#editor.value = text;
		else {
			this.#input.value = text;
			this.#paint();
		}
	}

	set readOnly(readOnly: boolean) {
		this.#input.readOnly = readOnly;
		this.#editor?.setReadOnly(readOnly);
	}

	/** Copies the code. If the browser won't, this selects it and returns false. */
	async copy(): Promise<boolean> {
		try {
			await navigator.clipboard.writeText(this.value);
		} catch {
			// The page isn't secure, or the browser said no. Try the older way.
			if (!this.#copyFromField()) {
				this.#selectAll();
				return false;
			}
		}
		return true;
	}

	get #root(): ShadowRoot {
		return this.#element.getRootNode() as ShadowRoot;
	}

	/** Copies from a field nobody sees, so the reader's place in the code stays put. */
	#copyFromField(): boolean {
		const root = this.#root;
		const focused = root.activeElement as HTMLElement | null;
		const field = document.createElement("textarea");
		field.readOnly = true;
		field.value = this.value;
		field.style.cssText = "position: fixed; inset: 0 auto auto 0; opacity: 0";
		root.append(field);
		field.focus({ preventScroll: true });
		field.select();
		const copied = document.execCommand("copy");
		field.remove();
		focused?.focus({ preventScroll: true });
		return copied;
	}

	#selectAll(): void {
		if (this.#editor) this.#editor.selectAll();
		else {
			this.#input.focus();
			this.#input.select();
		}
	}

	/** Colors the code behind the field, and leaves room for Copy after its first line. */
	#paint(): void {
		const { value } = this.#input;
		renderCode(this.#source, value);
		const [first = ""] = value.split("\n", 1);
		this.#source.style.setProperty("--_first", `${first.length}ch`);
	}

	/** In the plain field, a new line keeps the indentation, and goes one level in after a colon. */
	#onEnter(event: KeyboardEvent): void {
		const input = this.#input;
		if (event.target !== input || input.readOnly) return;
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const before = input.value.slice(0, input.selectionStart);
		const line = before.slice(before.lastIndexOf("\n") + 1);
		const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
		const deeper = /:\s*(?:#.*)?$/.test(line) ? "    " : "";
		// It's deprecated, but it's the only way to type text that Undo can undo.
		if (document.execCommand("insertText", false, `\n${indent}${deeper}`))
			event.preventDefault();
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
		const root = this.#root;
		const focused = root.activeElement === input;
		this.#editor = mountEditor({
			parent: this.#element,
			root,
			original: this.original,
			code: input.value,
			selection: [input.selectionStart, input.selectionEnd],
			onEdit: this.#onEdit,
		});
		this.#editor.setReadOnly(input.readOnly);
		this.#element.classList.add("editing");
		this.#source.hidden = input.hidden = true;
		if (focused) this.#editor.focus();
	}
}
