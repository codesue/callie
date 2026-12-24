// Written by scripts/generate.ts. Run npm run generate to update it.

/** The Pyodide release Callie was built and tested with. */
export const PYODIDE_VERSION = "314.0.8";

export const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";

/** What the first Run downloads: bytes once unpacked, and bytes from jsDelivr. */
export const PYODIDE_FILES: { name: string; size: number; download: number }[] = [
	{
		"name": "pyodide.mjs",
		"size": 17758,
		"download": 7220
	},
	{
		"name": "pyodide.asm.mjs",
		"size": 1250259,
		"download": 262080
	},
	{
		"name": "pyodide.asm.wasm",
		"size": 9597892,
		"download": 3439687
	},
	{
		"name": "python_stdlib.zip",
		"size": 2545550,
		"download": 2505155
	},
	{
		"name": "pyodide-lock.json",
		"size": 119077,
		"download": 24708
	}
];
