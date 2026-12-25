// Hands an answer from the page to a worker that stands still until it comes.
// That takes memory they share, which only cross-origin isolated pages have.

/** In UTF-16 code units. A field takes no more than this. */
export const LONGEST_ANSWER = 10_000;

/** Two numbers, whether there's an answer and how long it is, and then its text. */
export function answerMemory(): SharedArrayBuffer {
	return new SharedArrayBuffer(8 + 2 * LONGEST_ANSWER);
}

/** Undefined means the reader pressed Stop. */
export function giveAnswer(memory: SharedArrayBuffer, text?: string): void {
	const state = new Int32Array(memory, 0, 2);
	const letters = new Uint16Array(memory, 8);
	for (let i = 0; i < (text?.length ?? 0); i++)
		letters[i] = text?.charCodeAt(i) ?? 0;
	state[1] = text?.length ?? -1;
	Atomics.store(state, 0, 1);
	Atomics.notify(state, 0);
}

/** Stops the thread it's called on until there's an answer. */
export function waitForAnswer(memory: SharedArrayBuffer): string | undefined {
	const state = new Int32Array(memory, 0, 2);
	Atomics.wait(state, 0, 0);
	Atomics.store(state, 0, 0);
	const length = state[1] ?? -1;
	if (length < 0) return undefined;
	return String.fromCharCode(...new Uint16Array(memory, 8, length));
}
