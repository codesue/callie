const WHEEL = /([^/]+)\.whl(?:[?#].*)?$/;

/**
 * Splits a packages attribute into pip requirements and wheel URLs. Spaces and
 * commas both separate, except inside a version range such as spam>=1,<2. A
 * wheel's address can be relative to the page, like any other link.
 */
export function parsePackages(value: string | null, base: string): string[] {
	return (value ?? "")
		.replace(/\s*(,)\s*(?=[<>=!~])/g, "$1")
		.replace(/\s*([<>=!~]=?=?)\s*/g, "$1")
		.split(/\s+|,(?![<>=!~])/)
		.filter(Boolean)
		.map((item) => (WHEEL.test(item) ? new URL(item, base).href : item));
}

/** The name in a requirement: numpy for numpy>=2, rich for a rich wheel's URL. */
export function packageName(requirement: string): string {
	const file = WHEEL.exec(requirement);
	if (file) return (file[1] ?? "").split("-")[0] ?? requirement;
	return /^[\w.-]+/.exec(requirement)?.[0] ?? requirement;
}
