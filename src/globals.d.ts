/** Python source, bundled as text. */
declare module "*.py" {
	const source: string;
	export default source;
}

/** A stylesheet, bundled as minified text. */
declare module "*.css" {
	const source: string;
	export default source;
}

/** A worker, bundled whole into a string of JavaScript. */
declare module "worker:*" {
	const source: string;
	export default source;
}
