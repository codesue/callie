// Blocks a tool call that would open a GitHub issue. AGENTS.md has the rule.
import { readFileSync } from "node:fs";

const { tool_name: tool, tool_input: input } = JSON.parse(
	readFileSync(0, "utf8"),
);

/** Whether a shell command creates an issue. Reading and commenting are fine. */
function opensIssue(command) {
	if (/\bgh\s+issue\s+(create|new)\b/.test(command)) return true;
	if (/\bcreateIssue\b/.test(command)) return true;
	// Issues are created at the list's own URL. Anything after it is one issue.
	if (!/\brepos\/[^\s/]+\/[^\s/]+\/issues(?=["'\s]|$)/.test(command))
		return false;
	if (/(-X|--method|--request)[\s=]*["']?POST\b/i.test(command)) return true;
	if (/(-X|--method|--request)[\s=]*["']?GET\b/i.test(command)) return false;
	// Without a method, gh and curl send a POST when they're given fields.
	return /\bgh\s+api\b/.test(command)
		? /\s(-f|-F|--field|--raw-field|--input)\b/.test(command)
		: /\s(-d|--data[a-z-]*|--json)\b/.test(command);
}

const blocked =
	tool === "Bash"
		? opensIssue(input.command ?? "")
		: tool.endsWith("create_issue") ||
			(tool.endsWith("issue_write") && input.method === "create");

if (blocked) {
	console.error(
		"Blocked: never open issues, because they'd be under the maintainer's name. Write up what you found in the conversation instead.",
	);
	process.exit(2);
}
