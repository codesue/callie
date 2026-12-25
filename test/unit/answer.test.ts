import { expect, it } from "vitest";
import {
	answerMemory,
	giveAnswer,
	LONGEST_ANSWER,
	waitForAnswer,
} from "../../src/runtimes/answer.ts";

it("an answer arrives as it was typed", () => {
	const memory = answerMemory();
	for (const text of [
		"Ganymede",
		"",
		"Ío 🪐",
		"x".repeat(LONGEST_ANSWER),
		"a",
	]) {
		giveAnswer(memory, text);
		expect(waitForAnswer(memory)).toBe(text);
	}
});

it("Stop is an answer of its own", () => {
	const memory = answerMemory();
	giveAnswer(memory);
	expect(waitForAnswer(memory)).toBeUndefined();
});
