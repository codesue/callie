// The PyTorch build for browsers that Callie is tested with. It's an unofficial
// one, so its checksum is pinned. GitHub's downloads can't be read from other
// sites, so whoever uses this wheel has to host it.

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const TORCH_WHEEL =
	"torch-2.13.0+pyodide314.0.2.r7-cp314-cp314-pyemscripten_2026_0_wasm32.whl";
const RELEASE =
	"https://github.com/mmtftr/pyodide-pytorch/releases/download/torch-2.13.0-pyodide-314.0.2-r7/";
const SHA256 =
	"074e99919ddc271a0e955c90dac57a0aab5569db5bcf3ae0941b75e11b8a5e69";

const cached = fileURLToPath(
	new URL(`../.cache/${TORCH_WHEEL}`, import.meta.url),
);

function check(wheel: Buffer): Buffer {
	const found = createHash("sha256").update(wheel).digest("hex");
	if (found !== SHA256)
		throw new Error(`${TORCH_WHEEL} has changed. Its SHA-256 is ${found}.`);
	return wheel;
}

/** The wheel's bytes, checked, from .cache/ or a first download. */
export async function torchWheel(): Promise<Buffer> {
	try {
		return check(await readFile(cached));
	} catch {
		const response = await fetch(RELEASE + encodeURIComponent(TORCH_WHEEL));
		if (!response.ok) throw new Error(`${TORCH_WHEEL}: ${response.status}`);
		const wheel = check(Buffer.from(await response.arrayBuffer()));
		await mkdir(path.dirname(cached), { recursive: true });
		await writeFile(cached, wheel);
		return wheel;
	}
}
