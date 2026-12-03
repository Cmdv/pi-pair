/** Presentation of Pair-only traffic in Pi's one native transcript. Never changes session messages. */
import { CustomMessageComponent, ToolExecutionComponent, UserMessageComponent, getMarkdownTheme, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { Markdown, type Component } from "@earendil-works/pi-tui";
import { BRIEF, CONTRACT, ENTRY } from "../../app/session.ts";
import { safeText } from "../../view/theme/paint.ts";

export type ChatDetails = { shown(): boolean; entries(): SessionEntry[] };
/** Isolated alongside the private viewport adapter: unknown components retain their own renderer. */
export function presentChat(document: Component, details: ChatDetails): () => void {
	type Node = Component & { children?: Component[] };
	const changed = new Map<Component, { original: Component["render"]; wrapped: Component["render"] }>();
	let tools = new Set<string>(), briefs = new Map<number, string>(), userBriefs = new Map<number, string>();
	const markdown = new Map<string, Markdown>();
	const briefLines = (text: string | undefined, width: number) => {
		if (!text) return [];
		let component = markdown.get(text);
		if (!component) { component = new Markdown(safeText(text), 1, 1, getMarkdownTheme()); markdown.set(text, component); }
		return component.render(width);
	};
	const scan = () => {
		tools = new Set(); briefs = new Map(); userBriefs = new Map(); let pair = false, user: number | undefined;
		for (const entry of details.entries()) {
			if (entry.type === "message" && entry.message.role === "user") { pair = false; user = entry.message.timestamp; }
			else if (entry.type === "custom_message" && [ENTRY, BRIEF, CONTRACT].includes(entry.customType)) {
				pair = true;
				if (entry.customType === ENTRY) user = undefined;
				if (entry.customType === BRIEF && typeof entry.content === "string") {
					const run = (entry.details as { run?: number } | undefined)?.run;
					if (run !== undefined) briefs.set(run, entry.content);
					if (user !== undefined) userBriefs.set(user, entry.content);
				}
			} else if (pair && entry.type === "message" && entry.message.role === "assistant") {
				for (const part of entry.message.content) if (part.type === "toolCall") tools.add(part.id);
			}
		}
	};
	const wrap = (node: Component, render: (original: Component["render"], width: number) => readonly string[]) => {
		if (changed.has(node)) return;
		const original = node.render, wrapped: Component["render"] = (width) => render(original, width);
		node.render = wrapped; changed.set(node, { original, wrapped });
	};
	const visit = (node: Node) => {
		if (node instanceof CustomMessageComponent) {
			// `message` is Pi's private presentation field; leave unknown versions alone.
			const message = (node as unknown as { message?: { customType: string; details?: { run?: number } } }).message;
			if (!message || ![ENTRY, BRIEF, CONTRACT].includes(message.customType)) return;
			wrap(node, (original, width) => !details.shown() ? message.customType === ENTRY ? [`\x1b[2m Pair request ${message.details?.run ?? ""} · details hidden\x1b[22m`] : []
				: [...original.call(node, width), ...(message.customType === ENTRY ? briefLines(briefs.get(message.details?.run ?? -1), width) : [])]);
			return;
		}
		if (node instanceof ToolExecutionComponent) {
			const id = (node as unknown as { toolCallId?: string }).toolCallId;
			wrap(node, (original, width) => !details.shown() && id !== undefined && tools.has(id) ? [] : original.call(node, width)); return;
		}
		if (node instanceof UserMessageComponent) {
			const stamp = (node as unknown as { timestamp?: number | string }).timestamp, time = typeof stamp === "string" ? Date.parse(stamp) : stamp;
			wrap(node, (original, width) => [...original.call(node, width), ...(details.shown() && time !== undefined ? briefLines(userBriefs.get(time), width) : [])]); return;
		}
		for (const child of node.children ?? []) visit(child);
	};
	const original = document.render;
	const render: Component["render"] = (width) => { scan(); visit(document); return original.call(document, width); };
	document.render = render;
	return () => {
		if (document.render === render) document.render = original;
		for (const [node, saved] of changed) if (node.render === saved.wrapped) node.render = saved.original;
	};
}
