// The fuller editor. It downloads when a reader first types in a block.

import {
	defaultKeymap,
	history,
	historyKeymap,
	indentLess,
	indentMore,
} from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import {
	bracketMatching,
	HighlightStyle,
	indentUnit,
	syntaxHighlighting,
} from "@codemirror/language";
import { Compartment, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export interface Editor {
	value: string;
	setReadOnly(readOnly: boolean): void;
	focus(): void;
	selectAll(): void;
}

export interface EditorOptions {
	parent: HTMLElement;
	root: ShadowRoot;
	/** The author's code, so Undo can go back to it. */
	original: string;
	/** The code as it is now, and what's selected in it. */
	code: string;
	selection: [from: number, to: number];
	/** Called after each change to the code. */
	onEdit: () => void;
}

/** The same classes as highlight.ts, so both take the same colors. */
const highlight = HighlightStyle.define([
	{ tag: tags.comment, class: "token-comment" },
	{
		tag: [
			tags.keyword,
			tags.operatorKeyword,
			tags.bool,
			tags.null,
			tags.controlKeyword,
			tags.definitionKeyword,
			tags.moduleKeyword,
		],
		class: "token-keyword",
	},
	{ tag: [tags.string, tags.special(tags.string)], class: "token-string" },
	{ tag: tags.number, class: "token-number" },
	{
		tag: [
			tags.function(tags.definition(tags.variableName)),
			tags.definition(tags.className),
		],
		class: "token-function",
	},
]);

const selected =
	"var(--callie-selection, color-mix(in srgb, var(--_accent, Highlight) 30%, transparent))";

const theme = EditorView.theme({
	"&": { background: "none", color: "inherit", minInlineSize: "0" },
	"&.cm-focused": { outline: "none" },
	".cm-scroller": { font: "inherit", lineHeight: "inherit" },
	".cm-content": { padding: "0", caretColor: "currentColor" },
	".cm-line": { padding: "0" },
	".cm-cursor": { borderInlineStartColor: "currentColor" },
	"&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
		{ background: selected },
	"&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket": {
		background: "none",
		outline: "1px solid currentColor",
	},
});

export function mountEditor(options: EditorOptions): Editor {
	const readOnly = new Compartment();
	const state = EditorState.create({
		doc: options.original,
		extensions: [
			readOnly.of(EditorState.readOnly.of(false)),
			history(),
			drawSelection(),
			bracketMatching(),
			indentUnit.of("    "),
			EditorState.tabSize.of(4),
			python(),
			syntaxHighlighting(highlight),
			theme,
			EditorView.updateListener.of((update) => {
				if (update.docChanged) options.onEdit();
			}),
			EditorView.contentAttributes.of({
				"aria-label": "Python code",
				"aria-describedby": "hint",
				autocapitalize: "off",
				autocorrect: "off",
				spellcheck: "false",
			}),
			// Tab isn't here on purpose: it always moves on to the next control.
			keymap.of([
				{ key: "Mod-]", run: indentMore },
				{ key: "Mod-[", run: indentLess },
				...defaultKeymap,
				...historyKeymap,
			]),
		],
	});
	const view = new EditorView({
		state,
		root: options.root,
		parent: options.parent,
	});
	// What the reader typed so far is one change, so one Undo brings back the original.
	const [anchor, head] = options.selection;
	view.dispatch({
		changes: difference(options.original, options.code),
		selection: { anchor, head },
	});
	return {
		get value() {
			return view.state.doc.toString();
		},
		set value(code: string) {
			view.dispatch({ changes: difference(this.value, code) });
		},
		setReadOnly(value) {
			view.dispatch({
				effects: readOnly.reconfigure(EditorState.readOnly.of(value)),
			});
		},
		focus: () => view.focus(),
		selectAll() {
			view.focus();
			view.dispatch({
				selection: { anchor: 0, head: view.state.doc.length },
			});
		},
	};
}

/** The smallest single change that turns one text into the other. */
function difference(
	before: string,
	after: string,
): { from: number; to: number; insert: string } {
	const shorter = Math.min(before.length, after.length);
	let start = 0;
	while (start < shorter && before[start] === after[start]) start++;
	let end = 0;
	while (
		end < shorter - start &&
		before[before.length - 1 - end] === after[after.length - 1 - end]
	)
		end++;
	return {
		from: start,
		to: before.length - end,
		insert: after.slice(start, after.length - end),
	};
}
