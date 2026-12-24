import { expect, it } from "vitest";
import { buildUrl, readEvents } from "../../src/runtimes/binder.ts";

it("builds launch addresses", () => {
	const hub = "https://mybinder.org";
	expect(buildUrl(hub, "codesue/callie")).toBe(
		"https://mybinder.org/build/gh/codesue/callie/HEAD",
	);
	expect(buildUrl(`${hub}/`, "codesue/callie/release/0.1")).toBe(
		"https://mybinder.org/build/gh/codesue/callie/release/0.1",
	);
	expect(buildUrl(hub, "gl/group%2Fname/main")).toBe(
		"https://mybinder.org/build/gl/group%2Fname/main",
	);
});

it("reads events that arrive in pieces", async () => {
	const pieces = [
		':keepalive\n\ndata: {"pha',
		'se": "building"}\n\ndata: {"phase":',
		' "ready", "url": "é"}\r\n\r\n',
	].map((piece) => new TextEncoder().encode(piece));
	const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
		start(controller) {
			for (const piece of pieces) controller.enqueue(piece);
			controller.close();
		},
	});
	const events = [];
	for await (const event of readEvents(body)) events.push(event);
	expect(events).toEqual([{ phase: "building" }, { phase: "ready", url: "é" }]);
});
