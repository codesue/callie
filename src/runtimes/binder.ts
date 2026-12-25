// Starts a Jupyter server through BinderHub, such as mybinder.org.

import type { RunEvent } from "./types.ts";

export interface Server {
	url: string;
	token: string;
}

/** A problem to show the reader as it is. */
export class ServerProblem extends Error {}

/** Building an environment for the first time can take this long, but not longer. */
const LAUNCH_LIMIT = 15 * 60_000;

/** After this long, the reader hears that the wait is normal. */
const SLOW = 15_000;

interface BinderMessage {
	phase?: string;
	message?: string;
	url?: string;
	token?: string;
}

/** The address that launches a repo: owner/repo, owner/repo/ref, or a full gh/... spec. */
export function buildUrl(hub: string, repo: string): string {
	const base = hub.replace(/\/*$/, "/");
	if (
		/^(gh|gl|git|gist|zenodo|figshare|hydroshare|dataverse|ckan)\//.test(repo)
	)
		return `${base}build/${repo}`;
	const [owner, name, ...ref] = repo.split("/");
	return `${base}build/gh/${owner}/${name}/${ref.join("/") || "HEAD"}`;
}

/** Reads server-sent events off a response, one parsed message at a time. */
export async function* readEvents(
	body: ReadableStream<Uint8Array<ArrayBuffer>>,
): AsyncGenerator<BinderMessage> {
	const reader = body.pipeThrough(new TextDecoderStream()).getReader();
	let held = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return;
		held += value.replace(/\r/g, "");
		const events = held.split("\n\n");
		held = events.pop() ?? "";
		for (const event of events) {
			const data = event
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5))
				.join("\n");
			// Lines that start with a colon only keep the connection open.
			if (data) yield JSON.parse(data);
		}
	}
}

/** Launches a repo and resolves when its server is ready. */
export async function launch(
	hub: string,
	repo: string,
	onEvent: (event: RunEvent) => void,
	signal: AbortSignal,
): Promise<Server> {
	const host = new URL(hub, document.baseURI).host;
	const full = `${host} is full right now. Try again in a few minutes.`;
	const failed = `${host} couldn't start this page's server. Press Run to try again. If that doesn't help, the page's author needs to fix it.`;
	const limit = AbortSignal.any([signal, AbortSignal.timeout(LAUNCH_LIMIT)]);

	let label = `Starting a server on ${host}`;
	let slow = false;
	const tell = () =>
		onEvent({
			kind: "loading",
			label: slow ? `${label}. This can take a few minutes` : label,
		});
	tell();
	const timer = setTimeout(() => {
		slow = true;
		tell();
	}, SLOW);

	try {
		const response = await fetch(buildUrl(hub, repo), {
			headers: { accept: "text/event-stream" },
			signal: limit,
		});
		if (response.status === 429 || response.status === 503)
			throw new ServerProblem(full);
		if (!response.ok || !response.body) throw new ServerProblem(failed);
		for await (const message of readEvents(response.body)) {
			const { phase = "", url, token } = message;
			if (phase === "ready" && url && token) return { url, token };
			if (phase === "failed") {
				console.warn(`${host}: ${message.message}`);
				const busy = /too many|full|capacity|quota|overload|try again/i;
				throw new ServerProblem(
					busy.test(message.message ?? "") ? full : failed,
				);
			}
			const next = /building|fetching|pushing/.test(phase)
				? `Building this page's environment on ${host}`
				: `Starting a server on ${host}`;
			if (next !== label) {
				label = next;
				tell();
			}
		}
		throw new ServerProblem(failed);
	} catch (error) {
		if (error instanceof ServerProblem || signal.aborted) throw error;
		if (limit.aborted)
			throw new ServerProblem(
				`${host} took too long to start a server. Press Run to try again.`,
			);
		throw new ServerProblem(
			`Couldn't reach ${host}. Check your connection, then press Run to try again.`,
			{ cause: error },
		);
	} finally {
		clearTimeout(timer);
	}
}
