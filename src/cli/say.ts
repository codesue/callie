// What the command prints. Some of it comes from files that others wrote, and
// a terminal takes orders from control characters, such as a new window title.

/** Text with only the control characters that move to the next line or tab. */
export const plain = (text: string) =>
	// biome-ignore lint/suspicious/noControlCharactersInRegex: these are what it takes out
	text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");

export function say(text: string): void {
	console.log(plain(text));
}
