/**
 * Splits a packages attribute into pip requirements and wheel URLs. Spaces and
 * commas both separate, except inside a version range such as spam>=1,<2.
 */
export function parsePackages(value: string | null): string[] {
	return (value ?? "")
		.replace(/\s*(,)\s*(?=[<>=!~])/g, "$1")
		.replace(/\s*([<>=!~]=?=?)\s*/g, "$1")
		.split(/\s+|,(?![<>=!~])/)
		.filter(Boolean);
}

/** The name in a requirement: numpy for numpy>=2, rich for a rich wheel's URL. */
export function packageName(requirement: string): string {
	const file = /([^/]+)\.whl(?:[?#].*)?$/.exec(requirement);
	if (file) return (file[1] ?? "").split("-")[0] ?? requirement;
	return /^[\w.-]+/.exec(requirement)?.[0] ?? requirement;
}
