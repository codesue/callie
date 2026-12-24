// The script a page loads. Everything else downloads when it's first needed.

import { CalliePy } from "./element.ts";

export type { CallieState } from "./element.ts";
export { CalliePy };

if (typeof customElements !== "undefined" && !customElements.get("callie-py"))
	customElements.define("callie-py", CalliePy);

declare global {
	interface HTMLElementTagNameMap {
		"callie-py": CalliePy;
	}
	interface HTMLElementEventMap {
		"callie-state": CustomEvent<{
			state: import("./element.ts").CallieState;
		}>;
	}
}
