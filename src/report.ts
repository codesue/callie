// What run() resolves with, for a script on the page or the callie command.

/** Something a run showed. */
export type RunOutput =
	| { kind: "text"; text: string }
	/** `src` is a PNG in a data: address. The size is the one it's drawn to show at. */
	| {
			kind: "figure";
			src: string;
			width: number;
			height: number;
			alt: string;
	  }
	| { kind: "html"; html: string };

/** Something that kept a run from going the way its author meant. */
export interface RunProblem {
	/**
	 * - `error`: the code raised one.
	 * - `cut`: it showed more than Callie does.
	 * - `interrupted`: something other than the reader stopped it.
	 * - `cant-ask`: it called input(), and this browser can't ask.
	 * - `unavailable`: Python, a package, or a server wasn't there, or went away.
	 */
	kind: "error" | "cut" | "interrupted" | "cant-ask" | "unavailable";
	/** What the block says about it, such as "ZeroDivisionError: division by zero". */
	message: string;
	/** The kind of error, such as ZeroDivisionError. Only an `error` has one. */
	type?: string;
}

export interface RunReport {
	/** `skipped` means the reader said no to a server, or the block isn't on the page. */
	result: "done" | "failed" | "stopped" | "skipped";
	outputs: RunOutput[];
	problems: RunProblem[];
}
