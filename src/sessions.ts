// Which blocks share their variables, and the button that runs them all.

import type { RunReport } from "./report.ts";
import { type Place, placeOf } from "./settings.ts";
import { plural } from "./text.ts";

/** What a session does with a block. */
interface Block extends HTMLElement {
	readonly state: string;
	run(): Promise<RunReport>;
	stop(): Promise<void>;
}

/** What a block shows when its session changes. */
interface Hooks {
	/** Says what the block shares, if there's something to say. */
	describe(shares: string | undefined): void;
	/** The block had variables, and now they're gone. */
	lose(): void;
	speak(text: string): void;
}

/** Every block that's on the page now. */
const all = new Set<Member>();

/** Blocks on the page by session name, so each can say how many others share it. */
const sessions = new Map<string, Set<Member>>();

/** Sessions that changed, to describe once all the changes are in. */
const changed = new Set<string>();

/** A block, as its session sees it. */
export class Member {
	readonly block: Block;
	/** The session's name. Without one, every run starts fresh. */
	name: string | undefined;
	/** Whether the block has run in its session since Python last started. */
	ran = false;
	readonly #button: HTMLButtonElement;
	readonly #hooks: Hooks;
	/** Set on a session's first block while it runs them all. */
	#stopAll: AbortController | undefined;
	/** The block that Run all is at. */
	#turn: Member | undefined;
	/** Blocks that wait for Run all, and how to let each one go. */
	readonly #waiting = new Map<Member, () => void>();
	/** What Run all says beside it, when there's news. */
	#news = "";

	constructor(block: Block, button: HTMLButtonElement, hooks: Hooks) {
		this.block = block;
		this.#button = button;
		this.#hooks = hooks;
		button.addEventListener("click", (event) => {
			// The second click of a double-click would undo the first.
			if (event.detail > 1) return;
			if (this.#stopAll) this.stopAll();
			else this.#runAll();
		});
	}

	/** Joins the session that the block names, if any, and leaves the one it was in. */
	join(): void {
		this.leave();
		all.add(this);
		this.name = this.block.getAttribute("session")?.trim() || undefined;
		if (this.name) {
			const members = sessions.get(this.name) ?? new Set();
			sessions.set(this.name, members.add(this));
			describeSoon(this.name);
		} else this.describe();
	}

	leave(): void {
		all.delete(this);
		const { name } = this;
		this.name = undefined;
		if (name && sessions.get(name)?.delete(this)) describeSoon(name);
	}

	get place(): Place | undefined {
		return placeOf(this.block);
	}

	/** The blocks that share this one's variables, in the order they're on the page. */
	get group(): Member[] {
		const { place } = this;
		return [...(sessions.get(this.name ?? "") ?? [])]
			.filter((member) => place && member.runsIn(place))
			.sort(inPageOrder);
	}

	runsIn(place: Place): boolean {
		return JSON.stringify(this.place) === JSON.stringify(place);
	}

	/** What tracebacks call this block's code. */
	get filename(): string {
		return this.name
			? `<block ${this.group.indexOf(this) + 1}>`
			: "<this block>";
	}

	/** After something about the block changes, describes it and the others. */
	update(): void {
		this.describe();
		if (this.name) describeSoon(this.name);
	}

	describe(group = this.group): void {
		// While the blocks run, the button stays where it was pressed.
		const top = group.find((member) => member.#stopAll) ?? group[0];
		const first = group.length > 1 && top === this;
		this.#describeButton(first ? group.length : 0);
		const others = group.length - 1;
		const shares =
			others > 0
				? `Shares variables with ${plural(others, "other block")} (${this.name})`
				: "Keeps its variables between runs";
		this.#hooks.describe(this.name && !first ? shares : undefined);
	}

	/** The button above a session's first block that runs them all. */
	#describeButton(count: number): void {
		this.#button.hidden = count === 0;
		const [label, fact] = this.#button.children as unknown as HTMLElement[];
		if (!label || !fact) return;
		label.textContent = this.#stopAll ? "Stop all" : runAllLabel(count);
		fact.textContent =
			count === 0 ? "" : this.#news || `They share variables (${this.name})`;
		this.#button.classList.toggle("stop", this.#stopAll !== undefined);
	}

	/** Puts news beside Run all. With none, it says what the blocks share. */
	#say(news: string): void {
		this.#news = news;
		this.describe();
	}

	/** Takes back what Run all said last, because a block is running again. */
	clearNews(): void {
		const [first] = this.group;
		if (first && !first.#stopAll) first.#say("");
	}

	get runningAll(): boolean {
		return this.#stopAll !== undefined;
	}

	/** Stops Run all, and every block in the session that's waiting to run. */
	stopAll(): void {
		this.#stopAll?.abort();
		for (const { block } of this.group)
			if (block.state === "queued") block.stop();
	}

	/**
	 * Waits until Run all is over, or gets to this block. A run in between would
	 * change variables that the blocks after it use. Undefined if there's no wait.
	 */
	wait(signal: AbortSignal): Promise<void> | undefined {
		const runner = this.group.find((member) => member.#stopAll);
		if (!runner || runner.#turn === this) return undefined;
		return new Promise((go) => {
			runner.#waiting.set(this, go);
			signal.addEventListener("abort", () => go(), { once: true });
		});
	}

	/** Runs the session's blocks in order, until one doesn't finish. */
	async #runAll(): Promise<void> {
		const { group } = this;
		this.#stopAll = new AbortController();
		const { signal } = this.#stopAll;
		let last = "";
		for (const [i, member] of group.entries()) {
			const { block } = member;
			this.#turn = member;
			this.#waiting.get(member)?.();
			this.#say(`Running ${i + 1} of ${group.length}`);
			const stop = () => block.stop();
			signal.addEventListener("abort", stop);
			const { result } = await block.run();
			signal.removeEventListener("abort", stop);
			if (result === "done" && !signal.aborted) continue;
			// Saying no to a server isn't news.
			if (result !== "skipped") last = `Stopped at block ${i + 1}`;
			break;
		}
		this.#stopAll = this.#turn = undefined;
		this.#say(last);
		if (this.name) describeSoon(this.name);
		if (last) this.#hooks.speak(last);
		for (const go of this.#waiting.values()) go();
		this.#waiting.clear();
	}

	/** Tells the block that its variables are gone. Returns whether it had any. */
	lose(): boolean {
		const lost = this.ran && this.name !== undefined;
		this.ran = false;
		if (lost) this.#hooks.lose();
		return lost;
	}
}

/** Whether an element is a block that's running its whole session. */
export const isRunningAll = (element: Element) =>
	[...all].some(({ block, runningAll }) => block === element && runningAll);

export const runAllLabel = (count: number) =>
	count === 2 ? "Run both" : `Run all ${count}`;

const inPageOrder = ({ block: a }: Member, { block: b }: Member) =>
	a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;

/** Pages add many blocks at once, so each session is described after the last one. */
function describeSoon(session: string): void {
	if (changed.size === 0)
		queueMicrotask(() => {
			const names = [...changed];
			changed.clear();
			for (const name of names) describeSession(name);
		});
	changed.add(session);
}

/** Describes a session's blocks, and looks up where each one runs only once. */
function describeSession(name: string): void {
	const groups = new Map<string | undefined, Member[]>();
	for (const member of sessions.get(name) ?? []) {
		const place = JSON.stringify(member.place);
		groups.set(place, [...(groups.get(place) ?? []), member]);
	}
	for (const [place, members] of groups) {
		members.sort(inPageOrder);
		for (const member of members) member.describe(place ? members : []);
	}
}

/** Whether any session had variables when Python last restarted. */
export let variablesLost = false;

/** Python restarted, so every session that ran in that place lost its variables. */
export function stateLost(place: Place): void {
	variablesLost =
		[...all].filter((member) => member.runsIn(place) && member.lose()).length >
		0;
}
