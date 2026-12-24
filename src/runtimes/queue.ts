// One Python runs one block at a time, so runs take turns.

/** Resolves when the signal aborts. */
export function aborted(signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) resolve();
		else signal.addEventListener("abort", () => resolve(), { once: true });
	});
}

export class Queue {
	#last: Promise<unknown> = Promise.resolve();
	#waiting = 0;

	/** Runs `task` after the ones before it. Undefined if it's stopped while it waits. */
	async run<Result>(
		task: () => Promise<Result>,
		signal: AbortSignal,
		onWait: () => void,
	): Promise<Result | undefined> {
		const turn = this.#last;
		const { promise, resolve: finish } = Promise.withResolvers<void>();
		this.#last = turn.then(() => promise);
		if (this.#waiting++ > 0) onWait();
		try {
			await Promise.race([turn, aborted(signal)]);
			return signal.aborted ? undefined : await task();
		} finally {
			this.#waiting--;
			finish();
		}
	}
}
