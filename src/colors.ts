// Reads the colors a block has right now, whatever CSS they come from, so
// figures can match them.

type Color = [red: number, green: number, blue: number, opacity: number];

/** Any CSS color as four numbers from 0 to 1. `place` settles light-dark() and currentColor. */
function resolve(place: Element, color: string): Color {
	const probe = document.createElement("span");
	// Mixing turns every kind of color into color(srgb 0.12 0.11 0.1).
	probe.style.color = `color-mix(in srgb, ${color}, ${color})`;
	place.append(probe);
	const [red = 0, green = 0, blue = 0, opacity = 1] = (
		getComputedStyle(probe).color.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []
	).map(Number);
	probe.remove();
	return [red, green, blue, opacity];
}

const hex = (color: Color) =>
	`#${color
		.slice(0, 3)
		.map((part) =>
			Math.round(Math.min(1, Math.max(0, part)) * 255)
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;

/** An element's text color, and the background a reader sees behind it. */
export function colorsOf(element: Element): { ink: string; paper: string } {
	let paper: Color | undefined;
	for (
		let at: Element | null = element;
		at && !paper;
		at =
			at.assignedSlot ??
			at.parentElement ??
			(at.getRootNode() as ShadowRoot).host ??
			null
	) {
		const color = resolve(element, getComputedStyle(at).backgroundColor);
		// A faint tint doesn't hide what's behind it.
		if (color[3] >= 0.5) paper = color;
	}
	return {
		ink: hex(resolve(element, "currentColor")),
		paper: hex(paper ?? resolve(element, "Canvas")),
	};
}

/** How bright a color such as #1f1e1c looks, from 0 to 1. */
function brightness(color: string): number {
	const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
		const part = Number.parseInt(color.slice(at, at + 2), 16) / 255;
		return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** How much one color stands out from another, from 1 to 21. */
export function contrast(one: string, other: string): number {
	const [a, b] = [brightness(one) + 0.05, brightness(other) + 0.05];
	return Math.max(a, b) / Math.min(a, b);
}

/** Whether light text is on a dark background here. */
export const isDark = ({ ink, paper }: { ink: string; paper: string }) =>
	brightness(ink) > brightness(paper);
