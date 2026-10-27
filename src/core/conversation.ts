/** Pi owns the conversation. Pair stores only each request's home in Pi's branch, and renders the branch plus the streaming message.
 * A home changes on a user/request message, never because the user browsed elsewhere while the model was replying. */
import type { MessageStartEvent, SessionEntry } from "@earendil-works/pi-coding-agent";
import { TALK, type Home } from "../view/routing.ts";

export const ROUTE = "pair-home";
export type Message = MessageStartEvent["message"];
export type Said = { id: string; who: "You" | "Model" | "Pi"; kind: "said" | "tool" | "thinking" | "event" | "request"; home: Home; time: number; text: string; detail?: string; toolState?: "success" | "error" };
export const contentText = (content: string | readonly { type: string; text?: string }[]) => typeof content === "string" ? content : content.map((part) => part.type === "image" ? "[image]" : part.text ?? "").filter(Boolean).join("\n");

/** Homes saved by Pair are metadata, not authority: unreadable metadata belongs to Talk. */
export function savedHome(value: unknown): Home {
	if (!value || typeof value !== "object") return TALK;
	const home = value as Home;
	return typeof home.key === "string" && /^(talk|plan|work|learn|task:[0-9]+)$/.test(home.key) && typeof home.label === "string"
		&& ["talk", "plan", "work", "learn", "task"].includes(home.place) ? { key: home.key, label: home.label, place: home.place } : TALK;
}
export class Conversation {
	items: Said[] = [];
	private home: Home = TALK;
	private pending: Home = TALK;
	private calls = new Map<string, Said>();
	private live?: Message;
	private serial = 0;
	restore(branch: SessionEntry[]) {
		this.items = []; this.calls.clear(); this.live = undefined; this.home = this.pending = TALK; this.serial = 0;
		for (const entry of branch) {
			if (entry.type === "custom" && entry.customType === ROUTE) this.pending = savedHome(entry.data);
			else if (entry.type === "custom" && entry.customType === "pair-permission" && entry.data && typeof entry.data === "object" && "text" in entry.data && typeof entry.data.text === "string") this.event(entry.data.text, Date.parse(entry.timestamp));
			else if (entry.type === "message") this.end(entry.message, entry.id);
			else if (entry.type === "custom_message" && entry.display) this.end({ role: "custom", customType: entry.customType, content: entry.content, display: true, details: entry.details, timestamp: Date.parse(entry.timestamp) }, entry.id);
			else if (entry.type === "model_change") this.event(`Model · ${entry.provider}/${entry.modelId}`, Date.parse(entry.timestamp));
			else if (entry.type === "compaction") this.event("Context compacted", Date.parse(entry.timestamp), entry.summary);
			else if (entry.type === "branch_summary") this.event("Branch summary", Date.parse(entry.timestamp), entry.summary);
		}
	}
	/** Input has a home before its user message is delivered. */
	route(home: Home) { this.pending = home; }
	update(message: Message) { this.live = message; }
	end(message: Message, id = `message:${++this.serial}`) {
		this.live = undefined;
		const added = this.renderMessage(message, id);
		this.items.push(...added);
		for (const item of added) if (item.kind === "tool") this.calls.set(item.id, item);
	}
	all(): Said[] { return this.live ? [...this.items, ...this.renderMessage(this.live, "stream")] : this.items; }
	words(key: string) { return this.all().filter((item) => item.home.key === key && (item.kind === "said" || item.kind === "request")); }
	event(text: string, time = Date.now(), detail?: string) { this.items.push({ id: `event:${++this.serial}`, who: "Pi", kind: "event", home: TALK, time, text, detail }); }
	private renderMessage(message: Message, id: string): Said[] {
		const time = message.timestamp ?? Date.now(), home = this.home;
		const item = (kind: Said["kind"], who: Said["who"], text: string, detail?: string, key = id): Said => ({ id: key, kind, who, text, detail, home: this.home, time });
		if (message.role === "system") return [];
		if (message.role === "user") { this.home = this.pending; return [item("said", "You", contentText(message.content))]; }
		if (message.role === "custom") {
			if (!message.display) return [];
			const data = message.details as { home?: unknown; label?: string } | undefined;
			this.home = data?.home ? savedHome(data.home) : this.pending;
			return [item("request", "You", data?.label ?? contentText(message.content), contentText(message.content))];
		}
		if (message.role === "assistant") {
			const items = message.content.flatMap((part, i): Said[] => {
				if (part.type === "text") return part.text ? [item("said", "Model", part.text, undefined, `${id}:${i}`)] : [];
				if (part.type === "thinking") return [item("thinking", "Model", "thinking", part.thinking || "(redacted)", `${id}:${i}`)];
				if (part.type === "toolCall") {
					const args = part.arguments, target = args.path ?? args.command ?? args.id ?? "";
					return [item("tool", "Model", `${part.name}${target ? ` ${String(target)}` : ""}`, JSON.stringify(args, null, 2), part.id)];
				}
				return [];
			});
			if (message.errorMessage) items.push(item("said", "Pi", message.errorMessage));
			return items;
		}
		if (message.role === "toolResult") {
			const call = this.calls.get(message.toolCallId), output = contentText(message.content);
			if (call) { call.detail = `${call.detail ?? ""}\n\n${message.isError ? "Error: " : ""}${output}`; call.toolState = message.isError ? "error" : "success"; }
			const report = (message.details as { report?: { status: string; summary: string; checks?: string } } | undefined)?.report;
			if (!message.isError && message.toolName === "pair_report" && report) return [item("said", "Model", `${report.status === "implemented" ? "Handed back" : "Blocked"}: ${report.summary}${report.checks ? `\nChecks: ${report.checks}` : ""}`)];
			return call ? [] : [{ ...item("tool", "Model", message.toolName, output, message.toolCallId), toolState: message.isError ? "error" : "success" }];
		}
		if (message.role === "bashExecution") return [{ ...item("event", "You", `$ ${message.command}`, message.output), home: TALK }];
		if (message.role === "branchSummary" || message.role === "compactionSummary") return [{ ...item("event", "Pi", message.role === "branchSummary" ? "Branch summary" : "Context compacted", message.summary), home: TALK }];
		this.home = home;
		return [];
	}
}
