import { expect, test } from "vitest";
import { interruptBuffer } from "../../src/runtimes/interrupt.ts";

const SIGINT = 2;

/** The buffer as Python sees it, and a Stop button that writes to it. */
function setUp() {
	const shared = new Int32Array(new SharedArrayBuffer(4));
	return {
		python: interruptBuffer(shared),
		stop: () => Atomics.store(shared, 0, SIGINT),
	};
}

test("a signal that arrives between Python's read and its write isn't lost", () => {
	const { python, stop } = setUp();
	expect(python[0]).toBe(0);
	stop();
	python[0] = 0;
	expect(python[0]).toBe(SIGINT);
});

test("a signal that Python has taken is cleared", () => {
	const { python, stop } = setUp();
	stop();
	expect(python[0]).toBe(SIGINT);
	python[0] = 0;
	expect(python[0]).toBe(0);
});

test("reading a signal without clearing it leaves it there", () => {
	const { python, stop } = setUp();
	stop();
	expect(python[0]).toBe(SIGINT);
	expect(python[0]).toBe(SIGINT);
});
