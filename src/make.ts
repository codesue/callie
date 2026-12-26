/** Creates an element with a class, a name that a page's styles can reach it by, and text. */
export function make<Tag extends keyof HTMLElementTagNameMap>(
	tag: Tag,
	className = "",
	part = "",
	text = "",
): HTMLElementTagNameMap[Tag] {
	const element = document.createElement(tag);
	if (className) element.className = className;
	if (part) element.setAttribute("part", part);
	element.textContent = text;
	return element;
}
