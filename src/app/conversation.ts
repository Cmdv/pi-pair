/** Pi's live transcript and compact operational activity. Pair's durable semantic history lives separately in work state.
 * A home changes on a user/request message, never because the user browsed elsewhere while the model was replying. */
import type { MessageStartEvent, SessionEntry, ToolExecutionStartEvent, ToolExecutionUpdateEvent, ToolExecutionEndEvent } from "@earendil-works/pi-coding-agent";
import type { Report, Scope } from "./requests/run.ts";
import { TALK, type Home } from "./requests/routing.ts";

export const ROUTE = "pair-home";
export type Message = MessageStartEvent["message"];
export type Said = { id: string; who: "You" | "Model" | "Pi"; kind: "said" | "tool" | "thinking" | "event" | "request"; home: Home; time: number; text: string; detail?: string; input?: Record<string, unknown>; output?: string; report?: Report; /** Local display only: neither delivery nor saving grants request authority. */ delivery?: "pending" | "received" | "failed"; toolState?: "running" | "success" | "error" | "cancelled"; toolName?: string; progress?: string; severity?: "warning" | "error"; interruption?: true; workCard?: string; card?: string; /** A saved question, answer or code check: shown on its lesson card, not in the conversation. */ check?: string; scope?: Scope };
export type Activity = { text: string; home: Home; scope?: Scope };
export const fileChange = (item: Said) => item.kind === "tool" && (item.toolName === "edit" || item.toolName === "write");
export const contentText = (content: string | readonly { type: string; text?: string }[]) => typeof content === "string" ? content : content.map((part) => part.type === "image" ? "[image]" : part.text ?? "").filter(Boolean).join("\n");

/** Homes saved by Pair are metadata, not authority: unreadable metadata belongs to Talk. */
export function savedHome(value: unknown): Home {
	if (!value || typeof value !== "object") return TALK;
	const home = value as Home;
	return typeof home.key === "string" && /^(talk|plan|work|learn|task:[0-9]+)$/.test(home.key) && typeof home.label === "string"
		&& ["talk", "plan", "work", "learn", "task"].includes(home.place) ? { key: home.key, label: home.label, place: home.place } : TALK;
}
/** Display provenance only. Never restore a Run, planning step, approval or source-read authority. */
const displayScope = (value: unknown): Scope | undefined => {
	if (!value || typeof value !== "object") return;
	// Sessions saved before notes were renamed cards scope a Work card's conversation as `note`.
	const { subject, task, workId, contextId, planId } = value as Scope, workCard = (value as Scope).workCard ?? (value as { note?: string }).note;
	if (typeof subject !== "string" || !subject || task !== undefined && (typeof task !== "string" || !/^[0-9]+$/.test(task))
		|| workCard !== undefined && (typeof workCard !== "string" || !workCard)
		|| [workId, contextId, planId].some((id) => id !== undefined && (typeof id !== "string" || !id))) return;
	return { subject, ...(task ? { task } : {}), ...(workCard ? { workCard } : {}), ...(workId ? { workId } : {}), ...(contextId ? { contextId } : {}), ...(planId ? { planId } : {}) };
};
const scopedHome = (home: Home, scope?: Scope) => home.key === "talk" ? undefined : scope;
const activity = (name: string, args: Record<string, unknown>) => {
	const verb = ({ read: "Read", bash: "Run", edit: "Edit", write: "Write" } as Record<string, string>)[name] ?? name;
	const target = args.path ?? args.command ?? args.id;
	return `${verb}${target ? ` ${String(target).slice(0, 240)}` : ""}`;
};
/** What a Pair tool call is doing, in the user's words. */
const LESSON: Record<string, string> = { plan: "Planning your steps", teach: "Writing cards", question: "Writing the question", code: "Setting up your code card", assess: "Checking your code", revise: "Improving the card", remember: "Proposing a memory", recall: "Recalling earlier learning" };
const pairTool = (name: string, args: Record<string, unknown>) => name === "pair_lesson" ? `${LESSON[String(args.action)] ?? "Saving the lesson"}…` : name === "pair_route" ? "Proposing your route…" : undefined;
const liveTool = (name: string, args: Record<string, unknown>) => {
	const pair = pairTool(name, args); if (pair) return pair;
	const verb = ({ read: "Reading", bash: "Running", edit: "Editing", write: "Writing", pair_read_task: "Reading task", pair_read: "Reading saved work", pair_plan_write: "Updating plan", pair_ask: "Asking questions", pair_card: "Writing a card", pair_report: "Reporting work" } as Record<string, string>)[name] ?? `Using ${name}`;
	const target = args.path ?? args.command ?? args.id;
	return `${verb}${target ? ` ${String(target).slice(0, 240)}` : "…"}`;
};
const progress = (content: Parameters<typeof contentText>[0]) => contentText(content).split("\n").filter((line) => line.trim()).at(-1)?.slice(0, 240);
const interruptionText = (operation: string, reason: string) => `${operation} did not complete.${reason ? `\n\n${reason.slice(0, 1600)}` : ""}\n\nWhat would you like to do next?\n\nReply in this task's prompt to continue or clarify. This result alone does not identify who stopped it; this notice does not retry anything.`;
export class Conversation {
	items: Said[] = [];
	scope?: Scope;
	private home: Home = TALK;
	private pending: Home = TALK;
	private calls = new Map<string, Said>();
	private submissions = new Map<string, Said>();
	/** Calls whose permission prompt was cancelled or went unanswered: the only failed results that earn a notice. */
	private halted = new Set<string>();
	/** Only execution-started calls, not tool calls still being generated or waiting their turn. */
	private executing = new Map<string, Said>();
	private live?: Message;
	private serial = 0;
	restore(branch: SessionEntry[]) {
		this.scope = undefined;
		this.items = []; this.calls.clear(); this.submissions.clear(); this.halted.clear(); this.executing.clear(); this.live = undefined; this.home = this.pending = TALK; this.serial = 0;
		let selected: Scope | undefined, pendingScope: Scope | undefined, requestScope: Scope | undefined;
		for (const entry of branch) {
			if (entry.type === "custom" && entry.customType === "pi-pair") {
				const data = entry.data as { subject?: unknown; selection?: unknown } | undefined;
				selected = displayScope({ subject: data?.subject, task: data?.selection });
			} else if (entry.type === "custom" && entry.customType === ROUTE) {
				this.pending = savedHome(entry.data);
				const data = entry.data as { scope?: unknown } | undefined;
				// Older routes use the selection at send time, never the last selection in the session.
				pendingScope = scopedHome(this.pending, data && Object.hasOwn(data, "scope") ? displayScope(data.scope)
					: this.pending.key.startsWith("task:") ? displayScope({ subject: selected?.subject, task: this.pending.key.slice(5) }) : selected);
			} else if (entry.type === "custom" && entry.customType === "pair-permission" && entry.data && typeof entry.data === "object" && "text" in entry.data && typeof entry.data.text === "string") this.event(entry.data.text, Date.parse(entry.timestamp));
			else if (entry.type === "message") {
				if (entry.message.role === "user") requestScope = pendingScope;
				this.end(entry.message, entry.id, requestScope);
				if (entry.message.role === "user") { this.pending = TALK; pendingScope = undefined; }
			} else if (entry.type === "custom_message" && entry.display) {
				const home = (entry.details as { home?: unknown } | undefined)?.home;
				requestScope = scopedHome(home ? savedHome(home) : this.pending, pendingScope);
				this.end({ role: "custom", customType: entry.customType, content: entry.content, display: true, details: entry.details, timestamp: Date.parse(entry.timestamp) }, entry.id, requestScope);
				this.pending = TALK; pendingScope = undefined;
			}
			else if (entry.type === "model_change") this.event(`Model · ${entry.provider}/${entry.modelId}`, Date.parse(entry.timestamp));
			else if (entry.type === "compaction") this.event("Context compacted", Date.parse(entry.timestamp), entry.summary);
			else if (entry.type === "branch_summary") this.event("Branch summary", Date.parse(entry.timestamp), entry.summary);
		}
		this.settle();
	}
	/** Echo only. This does not route, persist, create a Run or grant execution authority. */
	submit(text: string, home: Home, scope?: Scope): Said {
		const item: Said = { id: `input:${++this.serial}`, who: "You", kind: "said", text, time: Date.now(), home: structuredClone(home), scope: scope && structuredClone(scope), delivery: "pending" };
		this.items.push(item); this.submissions.set(item.id, item); return item;
	}
	identify(item: Said, id: string) { this.submissions.delete(item.id); item.id = id; this.submissions.set(id, item); }
	discard(item: Said) { this.submissions.delete(item.id); this.items = this.items.filter((saved) => saved !== item); }
	failPending() { for (const item of this.items) if (item.delivery === "pending") item.delivery = "failed"; }
	/** Input has a home before its user message is delivered. */
	route(home: Home) { this.pending = home; }
	update(message: Message) { this.live = message; }
	end(message: Message, id = `message:${++this.serial}`, scope = this.scope) {
		this.live = undefined;
		const added = this.renderMessage(message, id, scope);
		for (const item of added) {
			const existing = item.kind === "tool" ? this.calls.get(item.id) : this.submissions.get(item.id);
			if (existing) { if (item.kind === "tool") existing.detail ??= item.detail; else Object.assign(existing, item); continue; }
			this.items.push(item); if (item.kind === "tool") this.calls.set(item.id, item);
		}
	}
	all(): Said[] { return this.live ? [...this.items, ...this.renderMessage(this.live, "stream")] : this.items; }
	words(key: string) { return this.all().filter((item) => item.home.key === key && (item.kind === "said" || item.kind === "request")); }
	/** Ephemeral activity for this exact request. Never read it from the historical transcript. */
	activity(home: Home, scope = this.scope): Activity | undefined {
		const matches = (item: Pick<Activity, "home" | "scope">) => item.home.key === home.key && item.scope === scope;
		const call = [...this.executing.values()].filter(matches).at(-1);
		if (call) return { text: liveTool(call.toolName!, call.input ?? {}), home: call.home, scope: call.scope };
		if (this.live?.role !== "assistant" || !matches({ home: this.home, scope: this.scope })) return;
		const part = this.live.content.at(-1);
		const text = part?.type === "thinking" ? "Thinking…" : part?.type === "text" ? "Replying…"
			: part?.type === "toolCall" ? part.name.startsWith("pair_") ? liveTool(part.name, part.arguments ?? {}) : `Preparing · ${activity(part.name, part.arguments)}` : "Working…";
		return { text, home: this.home, scope: this.scope };
	}
	/** Work hides successful inspection logs, not interruptions. A notice marks a call that was cancelled or whose permission prompt went
	 * unanswered; ordinary failures (a test run exiting non-zero, a refused tool) are the model's to handle. Never output-text guesses. */
	page(key: string): Said[] {
		return this.all().filter((item) => item.home.key === key).flatMap((item): Said[] => {
			const visible = item.kind === "said" || item.kind === "request" || item.workCard || key === "work" && fileChange(item);
			const interrupted = (key === "work" || key === "learn") && item.kind === "tool" && item.toolState === "cancelled";
			return [...(visible ? [item] : []), ...(interrupted ? [{ ...item, id: `${item.id}:interruption`, kind: "said" as const, who: "Pi" as const, severity: "warning" as const, interruption: true as const,
				text: interruptionText(item.toolName ?? "Operation", item.output ?? item.progress ?? "No completion result was received.") }] : [])];
		});
	}
	toolStart(event: ToolExecutionStartEvent, home?: Home, scope = this.scope) {
		let call = this.calls.get(event.toolCallId);
		if (!call) {
			call = { id: event.toolCallId, who: "Model", kind: "tool", home: home ?? this.home, time: Date.now(), text: activity(event.toolName, event.args), toolName: event.toolName, input: event.args, toolState: "running", scope };
			this.calls.set(call.id, call); this.items.push(call);
		}
		if (call.toolState === "running") this.executing.set(call.id, call);
	}
	toolUpdate(event: ToolExecutionUpdateEvent) {
		const call = this.calls.get(event.toolCallId);
		if (call?.toolState === "running") call.progress = progress(event.partialResult?.content);
	}
	toolEnd(event: ToolExecutionEndEvent) {
		this.executing.delete(event.toolCallId);
		const call = this.calls.get(event.toolCallId);
		if (call) { call.toolState = this.state(event.toolCallId, event.isError); call.progress = progress(event.result?.content); call.output = contentText(event.result?.content ?? []); }
	}
	/** Pair's permission gate stopped this call: cancelled, or nobody answered. */
	halt(id: string) { this.halted.add(id); const call = this.calls.get(id); if (call && call.toolState !== "running") call.toolState = "cancelled"; }
	private state(id: string, error: boolean): NonNullable<Said["toolState"]> { return this.halted.has(id) ? "cancelled" : error ? "error" : "success"; }
	settle() {
		this.failPending();
		this.live = undefined; this.executing.clear();
		for (const call of this.calls.values()) if (call.toolState === "running") call.toolState = "cancelled";
	}
	event(text: string, time = Date.now(), detail?: string) { this.items.push({ id: `event:${++this.serial}`, who: "Pi", kind: "event", home: TALK, time, text, detail }); }
	private renderMessage(message: Message, id: string, scope = this.scope): Said[] {
		const time = message.timestamp ?? Date.now(), home = this.home;
		const item = (kind: Said["kind"], who: Said["who"], text: string, detail?: string, key = id): Said => ({ id: key, kind, who, text, detail, home: this.home, time, scope });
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
				if (part.type === "thinking") return [];
				if (part.type === "toolCall") {
					const args = part.arguments;
					return [{ ...item("tool", "Model", activity(part.name, args), JSON.stringify(args, null, 2), part.id), toolName: part.name, input: args, toolState: "running" }];
				}
				return [];
			});
			// Neither an aborted request nor an error establishes who stopped it or grants retry authority.
			if (message.errorMessage || message.stopReason === "aborted") items.push({ ...item("said", "Pi", interruptionText("Request", message.errorMessage ?? "The request was interrupted."), undefined, `${id}:interruption`),
				severity: message.stopReason === "aborted" ? "warning" : "error", interruption: true });
			return items;
		}
		if (message.role === "toolResult") {
			this.executing.delete(message.toolCallId);
			const call = this.calls.get(message.toolCallId), output = contentText(message.content);
			if (call) { call.output = output; call.detail = `${call.detail ?? ""}\n\n${message.isError ? "Error: " : ""}${output}`; call.toolState = this.state(message.toolCallId, message.isError); call.progress = progress(message.content); }
			// pair_note and its details' `note` are what sessions saved before notes were renamed cards call them.
			const details = message.details as { card?: { id?: unknown }; note?: { id?: unknown } } | undefined;
			const card = !message.isError && (message.toolName === "pair_card" || message.toolName === "pair_note") ? details?.card ?? details?.note : undefined;
			if (call && typeof card?.id === "string") call.workCard = card.id;
			const report = (message.details as { report?: Report } | undefined)?.report;
			if (!message.isError && message.toolName === "pair_report" && report) return [{ ...item("said", "Model", `${report.status === "implemented" ? "Handed back" : "Blocked"}: ${report.summary}${report.checks ? `\nChecks: ${report.checks}` : ""}`), report }];
			return call ? [] : [{ ...item("tool", "Model", message.toolName, output, message.toolCallId), toolName: message.toolName, toolState: this.state(message.toolCallId, message.isError), ...(typeof card?.id === "string" ? { workCard: card.id } : {}) }];
		}
		if (message.role === "bashExecution") return [{ ...item("event", "You", `$ ${message.command}`, message.output), home: TALK }];
		if (message.role === "branchSummary" || message.role === "compactionSummary") return [{ ...item("event", "Pi", message.role === "branchSummary" ? "Branch summary" : "Context compacted", message.summary), home: TALK }];
		this.home = home;
		return [];
	}
}
