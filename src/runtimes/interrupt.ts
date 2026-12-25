/**
 * Wraps the shared number that Stop sets to interrupt Python.
 *
 * Python reads that number and then writes 0 back, in two steps. A signal that
 * arrived between them used to be erased, so Stop did nothing. Here, writing 0
 * only clears a signal that Python has read.
 */
export function interruptBuffer(shared: Int32Array): Int32Array {
	let read = 0;
	const buffer = {
		get 0() {
			read = Atomics.load(shared, 0);
			return read;
		},
		set 0(value) {
			if (read) Atomics.store(shared, 0, value);
		},
	};
	// Pyodide only ever uses the first item.
	return buffer as unknown as Int32Array;
}
