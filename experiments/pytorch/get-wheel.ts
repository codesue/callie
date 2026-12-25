// Downloads the PyTorch build that this experiment uses, and checks it. It's an
// unofficial one, so its checksum is pinned. GitHub's downloads can't be read
// from other sites, so whoever uses the wheel has to host it.

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const WHEEL =
	"torch-2.13.0+pyodide314.0.2.r7-cp314-cp314-pyemscripten_2026_0_wasm32.whl";
const RELEASE =
	"https://github.com/mmtftr/pyodide-pytorch/releases/download/torch-2.13.0-pyodide-314.0.2-r7/";
const SHA256 =
	"074e99919ddc271a0e955c90dac57a0aab5569db5bcf3ae0941b75e11b8a5e69";

const file = new URL(encodeURIComponent(WHEEL), import.meta.url);

function check(wheel: Buffer): Buffer {
	const found = createHash("sha256").update(wheel).digest("hex");
	if (found !== SHA256)
		throw new Error(`${WHEEL} has changed. Its SHA-256 is ${found}.`);
	return wheel;
}

try {
	check(await readFile(file));
	console.log("The wheel is already here.");
} catch {
	const response = await fetch(RELEASE + encodeURIComponent(WHEEL));
	if (!response.ok) throw new Error(`${WHEEL}: ${response.status}`);
	await writeFile(file, check(Buffer.from(await response.arrayBuffer())));
	console.log(`Downloaded ${WHEEL}.`);
}
