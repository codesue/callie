// What a block needs from the thing that runs its Python. Pyodide and Jupyter
// each implement it, and the block doesn't know which one it has.

/** The most characters a run can print. runner.py has the same number. */
export const MOST_TEXT = 200_000;

/** The most values and figures a run can show. runner.py has this too. */
export const MOST_RESULTS = 1000;

/** One run of one block. */
export interface RunRequest {
	code: string;
	/** The name tracebacks use for this code, such as <block 2>. */
	filename: string;
	/** Blocks with the same session share variables. Without one, every run starts fresh. */
	session?: string | undefined;
	/** Packages the author listed, as pip requirements or wheel URLs. */
	packages: string[];
	/** Whether to ask values for their HTML. */
	rich: boolean;
	/** The colors figures are drawn in, and for, such as #1f1e1c. */
	ink: string;
	paper: string;
}

export type RunEvent =
	/** The run is waiting for another block to finish. */
	| { kind: "queued" }
	/**
	 * Something is loading. Sizes are in bytes, as downloaded, and left out when
	 * unknown. `next` is what happens once it's all here.
	 */
	| {
			kind: "loading";
			label: string;
			next?: string | undefined;
			loaded?: number | undefined;
			total?: number | undefined;
	  }
	/** The reader's code has started. */
	| { kind: "running" }
	| { kind: "text"; stream: "stdout" | "stderr"; text: string }
	/** The run printed more than Callie shows, or without a limit, had too many results. */
	| { kind: "cut"; limit?: number }
	| { kind: "value"; text: string; html?: string }
	/**
	 * A PNG in base64, with the size to show it at. A clear one is drawn in the
	 * request's ink, with no background. Otherwise the code picked its colors.
	 */
	| {
			kind: "figure";
			data: string;
			width: number;
			height: number;
			clear: boolean;
	  }
	/** The reader's code raised an error. */
	| {
			kind: "error";
			type: string;
			message: string;
			traceback: string;
			line: number | null;
			/** The module an import couldn't find. */
			missing: string | null;
			/** Whether that module is part of Python. */
			standard: boolean;
	  }
	/** The code asked for input(), and this browser has no way to wait for an answer. */
	| { kind: "cant-ask"; message: string }
	/** Something interrupted the code. It's worth saying unless the reader did. */
	| { kind: "interrupted" }
	/** Python, a package, or the server isn't available. The code didn't run. */
	| { kind: "unavailable"; message: string; detail?: string | undefined };

/** "restarted" is stopped too, but everything earlier runs defined is gone. */
export type RunResult = "done" | "failed" | "stopped" | "restarted";

/** What the block gives a run: somewhere to report to, and ways to be asked and stopped. */
export interface RunHost {
	onEvent(event: RunEvent): void;
	signal: AbortSignal;
	/**
	 * Asks the reader for a server's token, again if it refused the last one.
	 * Undefined if they'd rather not.
	 */
	askToken(host: string, again: boolean): Promise<string | undefined>;
	/** Asks what input() asks. Undefined if the reader stops the run instead. */
	askInput(prompt: string, secret: boolean): Promise<string | undefined>;
}

export interface Runtime {
	/** Runs the code after any runs before it. Never rejects: problems arrive as events. */
	run(request: RunRequest, host: RunHost): Promise<RunResult>;
	/** Called when variables from earlier runs are gone, such as after a restart. */
	onStateLost: (() => void) | undefined;
}
