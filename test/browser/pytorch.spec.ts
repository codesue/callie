import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { TORCH_WHEEL } from "../../scripts/torch-wheel.ts";
import { block, expect, open, parts, test } from "./helpers.ts";

const { CALLIE_PYTHON = "python3" } = process.env;
const script = new URL("../regression.py", import.meta.url);
const code = readFileSync(script, "utf8");
const numbers = (text: string) => text.trim().split(/\s+/).map(Number);

/** What regular CPU PyTorch learns, in a Python of its own. */
const expected = numbers(
	execFileSync(CALLIE_PYTHON, [script.pathname], { encoding: "utf8" }),
);

function expectToMatch(output: string): void {
	const found = numbers(output);
	expect(found).toHaveLength(expected.length);
	for (const [index, value] of found.entries())
		expect(value).toBeCloseTo(expected[index] ?? Number.NaN, 5);
}

test("PyTorch in the browser learns what regular PyTorch learns", async ({
	page,
}) => {
	test.setTimeout(180_000);
	await open(page, block(code, `packages="/wheels/${TORCH_WHEEL}"`));
	const { run, stop, output, error } = parts(page);
	await run.click();
	await expect(stop).toBeVisible();
	await expect(run).toBeVisible({ timeout: 150_000 });
	await expect(error).toHaveCount(0);
	expectToMatch(await output.innerText());
});

test("PyTorch on a server learns what regular PyTorch learns", async ({
	page,
}) => {
	const server = "http://localhost:8890";
	await open(page, block(code, `jupyter-url="${server}"`));
	const { run, output, error, host } = parts(page);
	await run.click();
	await host.getByRole("button", { name: "Run on localhost:8890" }).click();
	await host.getByRole("textbox", { name: "Token" }).fill("callie-test-token");
	await host.getByRole("button", { name: "Connect" }).click();
	await expect(run).toBeVisible();
	await expect(error).toHaveCount(0);
	expectToMatch(await output.innerText());
});
