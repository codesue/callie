// Where a block's code runs, from its own attributes or from the page's
// <meta name="callie-..."> tags.

import { PYODIDE_URL } from "./pyodide.generated.ts";
import type { Runtime } from "./runtimes/types.ts";

export type Place =
	| { kind: "pyodide"; url: string }
	| { kind: "jupyter"; url: string; host: string }
	| { kind: "binder"; url: string; repo: string; host: string };

/** An attribute on the block, or the page's <meta name="callie-NAME">. */
function setting(block: Element, name: string): string | undefined {
	const meta = document.querySelector(`meta[name="callie-${name}"]`);
	return (
		block.getAttribute(name)?.trim() ||
		meta?.getAttribute("content")?.trim() ||
		undefined
	);
}

/** Where this block runs. Undefined if its server's address isn't a web address. */
export function placeOf(block: Element): Place | undefined {
	try {
		return readPlace(block);
	} catch {
		return undefined;
	}
}

/** The server that a place is on. Undefined if it's the browser. */
export const serverOf = (place: Place | undefined): string | undefined =>
	place?.kind === "pyodide" ? undefined : place?.host;

/** A block that sets one place ignores the page's others. */
function readPlace(block: Element): Place {
	const own = ["runtime", "binder", "jupyter-url", "pyodide-src"].find((name) =>
		block.hasAttribute(name),
	);
	const read = (name: string) =>
		own && own !== name && name !== "runtime"
			? own === "runtime"
				? setting(block, name)
				: undefined
			: setting(block, name);
	const runtime = setting(block, "runtime");
	const binder = runtime !== "pyodide" ? read("binder") : undefined;
	if (binder) {
		const url = setting(block, "binder-url") ?? "https://mybinder.org";
		return { kind: "binder", url, repo: binder, host: hostOf(url) };
	}
	const jupyter = runtime !== "pyodide" ? read("jupyter-url") : undefined;
	if (jupyter) return { kind: "jupyter", url: jupyter, host: hostOf(jupyter) };
	return { kind: "pyodide", url: setting(block, "pyodide-src") ?? PYODIDE_URL };
}

function hostOf(url: string): string {
	return new URL(url, document.baseURI).host;
}

const runtimes = new Map<string, Promise<Runtime>>();

/** The runtime for a place. Blocks that run in the same place share one. */
export function runtimeFor(
	place: Place,
	onStateLost: () => void,
): Promise<Runtime> {
	const key = JSON.stringify(place);
	let runtime = runtimes.get(key);
	if (!runtime) {
		runtime = create(place).then((made) => {
			made.onStateLost = onStateLost;
			return made;
		});
		// A failed download is worth trying again next time.
		runtime.catch(() => runtimes.delete(key));
		runtimes.set(key, runtime);
	}
	return runtime;
}

async function create(place: Place): Promise<Runtime> {
	if (place.kind === "pyodide")
		return (await import("./runtimes/pyodide.ts")).createRuntime(place.url);
	return (await import("./runtimes/jupyter.ts")).createRuntime(place);
}
