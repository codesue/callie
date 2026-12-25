/** Something the person running the command can fix. It prints without a stack trace. */
export class Problem extends Error {
	/** What to do about it. */
	readonly next: string;

	constructor(what: string, next: string) {
		super(what);
		this.next = next;
	}
}
