// The two stylesheets, shared by every block on the page.

import { BARTLEBY } from "./bartleby.generated.ts";
import layout from "./layout.css";
import look from "./look.css";

let layoutSheet: CSSStyleSheet | undefined;
let lookSheet: CSSStyleSheet | undefined;

function sheet(css: string): CSSStyleSheet {
	const made = new CSSStyleSheet();
	made.replaceSync(css);
	return made;
}

/** Fills in each var(--bartleby-*) with the value read from bartleby.css. */
function withBartleby(css: string): string {
	return css.replace(
		/var\(--bartleby-([\w-]+)\)/g,
		(match, name: string) => BARTLEBY[name] ?? match,
	);
}

export function styleSheets(bare: boolean): CSSStyleSheet[] {
	layoutSheet ??= sheet(layout);
	if (bare) return [layoutSheet];
	lookSheet ??= sheet(withBartleby(look));
	return [layoutSheet, lookSheet];
}
