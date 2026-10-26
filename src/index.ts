/** Pi lifecycle wiring. The view owns navigation, Shell owns requests, and tools.ts owns the write safeguards. */
import { realpathSync } from "node:fs";
import { relative } from "node:path";
import type { ExtensionAPI, ExtensionContext, SourceInfo } from "@earendil-works/pi-coding-agent";
import { withLineCount } from "./lines.ts";
import { noteReplies } from "./note-replies.ts";
import { openGuidance } from "./core/notes.ts";
import { contentText } from "./core/conversation.ts";
import { registerCommand } from "./command.ts";
import { landing, within } from "./effects.ts";
import { contract } from "./prompt.ts";
import { READ_TOOLS, refusal } from "./run.ts";
import { CONTRACT, ENTRY, Shell } from "./shell.ts";
import { registerTools } from "./tools.ts";
import { createView } from "./view/view.ts";
import { TALK } from "./view/routing.ts";
import pkg from "../package.json" with { type: "json" };

const PAIR_TOOLS = ["pair_ask", "pair_note", "pair_report", "pair_read_task", "pair_plan_write"];
const kept = (info?: SourceInfo) => !!info && (info.source === "npm:pi-web-access" || info.path.split(/[\\/]/).includes("pi-web-access"));
export default function (pi: ExtensionAPI) {
	const shell = new Shell(pi);
	registerTools(pi, shell);
	const origin = (name: string) => pi.getAllTools().find((tool) => tool.name === name)?.sourceInfo;
	const ours = (name: string) => !!origin("pair_ask")?.path && origin(name)?.path === origin("pair_ask")?.path;
	const supported = (name: string) => ours(name) && (PAIR_TOOLS.includes(name) || ["read", "edit", "write"].includes(name))
		|| ["grep", "find", "ls", "bash"].includes(name) && origin(name)?.source === "builtin" || kept(origin(name));
	const outside = (name: string) => name === "bash" || kept(origin(name));
	let loadout: string[] | undefined, startingUser: number | undefined;
	function sync(ctx: ExtensionContext) {
		const run = shell.runs.serving ?? shell.runs.pending[0];
		if (!shell.on && !run) { pi.setActiveTools(loadout ?? shell.tools ?? pi.getActiveTools().filter((name) => !PAIR_TOOLS.includes(name))); loadout = undefined; return; }
		loadout ??= shell.tools ?? pi.getActiveTools().filter((name) => !PAIR_TOOLS.includes(name));
		if (!shell.tools) { shell.tools = loadout; shell.persist(); }
		const wanted = [...READ_TOOLS, "bash", ...[...loadout, ...pi.getActiveTools()].filter((name) => kept(origin(name)))];
		const purpose = run?.purpose ?? "ordinary";
		if (purpose !== "progress") wanted.push("pair_ask");
		if (run?.scope.subject?.startsWith("plan:")) wanted.push("pair_read_task");
		if (purpose === "plan") wanted.push("pair_plan_write");
		if (["work", "guide", "feedback"].includes(purpose) || run?.scope.note) wanted.push("pair_note");
		if (purpose === "work" && shell.settings(ctx.cwd).driver === "model") wanted.push("edit", "write", "pair_report");
		pi.setActiveTools(wanted.filter(supported));
	}
	const view = createView(pi, shell, sync);
	registerCommand(pi, view);
	pi.on("session_start", (_event, ctx) => {
		loadout = undefined; startingUser = undefined;
		shell.restore(ctx); view.attach(ctx);
		const receiveReply = shell.receiveNote = noteReplies({
			scope: () => JSON.stringify([ctx.sessionManager.getSessionId(), shell.subject ?? ""]), plan: () => shell.subject ?? null,
			busy: () => !ctx.isIdle() || shell.queue.length > 0 || shell.checking,
			note: (id) => shell.subject ? shell.work(ctx.cwd).notes[id] : undefined,
			send: (reply, note) => { shell.replies.set(reply, { subject: shell.subject, task: note.task, note: note.id }); pi.sendUserMessage(reply, { expandPromptTemplates: false }); },
			check: (id, group, signal) => { const notes = Object.values(shell.work(ctx.cwd).notes); return shell.checkNotes(ctx, group ? openGuidance(notes, notes.find((note) => note.id === id)?.group ?? 0).map((note) => note.id) : [id], signal); },
			done: (id, done, signal) => shell.markDone(ctx, id, done, signal), dismiss: (id, signal) => shell.dismissNote(ctx, id, signal),
		});
		shell.editor.connect(ctx, { version: pkg.version, receiveReply, disconnected: () => ctx.ui.notify("Editor disconnected. Reconnect it before making changes; unsaved buffers can no longer be checked.", "warning") });
		sync(ctx); void shell.returnCheck(ctx);
	});
	pi.on("session_tree", (_event, ctx) => { loadout = undefined; startingUser = undefined; shell.restore(ctx); view.attach(ctx); sync(ctx); });
	pi.on("session_shutdown", () => { view.dispose(); shell.runs.clear(); shell.queue.clear(); shell.editor.reset(); });
	pi.on("ui_prompt_start", () => view.dialog(true));
	pi.on("ui_prompt_end", () => view.dialog(false));
	pi.on("before_agent_start", async (event, ctx) => {
		await shell.editor.connection; sync(ctx);
		// Input precedes Pi's skill/template and image expansion; delivery is bound by id, not by the expanded words.
		startingUser = event.messageType === "user" ? shell.runs.pending.find((run) => !run.custom)?.id : undefined;
		if (shell.on || shell.runs.pending.length || shell.runs.serving) event.systemPromptOptions.selectedTools = pi.getActiveTools();
	});
	pi.on("input", (event, ctx) => {
		if (event.source !== "extension" && view.typed(event.text)) return { action: "handled" as const };
		const scoped = shell.replies.get(event.text); shell.replies.delete(event.text);
		const queued = shell.nextInput; shell.nextInput = undefined;
		const target = scoped ? { key: "work", label: `Work · ${shell.entry(ctx.cwd)?.title ?? "Work"}`, place: "work" as const } : queued?.home ?? (shell.on ? view.home() : TALK);
		if (!shell.on && !scoped && !queued) { shell.route(TALK); return; }
		const purpose = queued?.purpose ?? shell.purposeFor(ctx.cwd, target), scope = scoped ?? queued?.scope ?? shell.scopeFor(ctx.cwd, target, purpose);
		if (!scoped && ["work", "guide"].includes(purpose) && view.beforeWork(() => {
			shell.nextInput = { home: target, purpose, scope };
			pi.sendUserMessage(event.images?.length ? [{ type: "text", text: event.text }, ...event.images] : event.text, { expandPromptTemplates: true });
		}, () => {
			// shortcut: Pi's public editor API restores text, not images; reattach them after cancelling this first-style ask.
			ctx.ui.setEditorText(event.text);
		})) return { action: "handled" as const };
		if (!ctx.isIdle() || shell.runs.pending.length) { shell.queueInput(event.text, { home: target, purpose, scope }, event.images); view.sent(target); return { action: "handled" as const }; }
		shell.newRun(ctx.cwd, event.text, target, purpose, scope); shell.route(target); view.sent(target); sync(ctx);
	});
	pi.on("message_start", (event, ctx) => {
		const message = event.message;
		if (message.role !== "user" && !(message.role === "custom" && message.customType === ENTRY)) return;
		const id = message.role === "custom" ? (message.details as { run?: number } | undefined)?.run : startingUser;
		if (message.role === "user") startingUser = undefined;
		const run = shell.runs.deliver({ id, text: "content" in message ? contentText(message.content) : "" });
		shell.runs.serve(run); if (run) shell.delivered(ctx, run); sync(ctx);
	});
	pi.on("message_update", (event) => { shell.conversation.update(event.message); shell.changed(); });
	pi.on("message_end", (event) => {
		shell.conversation.end(event.message);
		if (event.message.role === "assistant") {
			for (const part of event.message.content) if (part.type === "toolCall") shell.runs.bind(part.id);
			const run = shell.runs.serving;
			if (run && event.message.content.some((part) => part.type === "text" && part.text)) view.replied(run.home);
		}
		shell.changed();
	});
	pi.on("tool_execution_end", (event) => { shell.runs.done(event.toolCallId); shell.changed(); });
	pi.on("context", (event, ctx) => {
		const messages = event.messages.filter((message) => message.role !== "custom" || message.customType !== CONTRACT), run = shell.runs.serving;
		if (!run) return { messages };
		const live = shell.settings(ctx.cwd), settings = { ...live, driver: live.driver === "user" ? "user" as const : run.settings.driver };
		messages.push({ role: "custom", customType: CONTRACT, display: false, content: contract(run, settings, shell.contextFor(ctx.cwd, run)), timestamp: Date.now() });
		return { messages };
	});
	pi.on("tool_call", (event, ctx) => {
		const run = shell.runs.ownerOf(event.toolCallId);
		if (!run && !shell.on) return; // Pi's normal chat.
		if (!supported(event.toolName)) return { block: true, reason: `${event.toolName} is not available for this Pair request.` };
		const why = refusal(run, event.toolName, shell.settings(ctx.cwd).driver, outside(event.toolName));
		if (why) return { block: true, reason: why };
	});
	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "read" || event.isError || !shell.runs.ownerOf(event.toolCallId)) return;
		const target = landing(ctx.cwd, String(event.input.path ?? "")); if (!target) return;
		const root = realpathSync.native(ctx.cwd), path = within(root, target) ? relative(root, target) : target;
		const state = await shell.editor.modified([path]).then((modified) => modified[path], () => undefined);
		const content = state === false ? event.content : [{ type: "text" as const, text: `Pair: ${state ? `${path} has unsaved changes in the editor` : `could not check the editor for unsaved changes to ${path}`}; this is the saved file.` }, ...event.content];
		return { content: await withLineCount(target, content) ?? content };
	});
	pi.on("agent_settled", (event, ctx) => { const done = shell.settled(ctx, event.aborted); if (done) view.replied(done.run.home); sync(ctx); shell.next(ctx); });
	pi.on("model_select", (event) => { if (event.source !== "restore") shell.conversation.event(`Model · ${event.model.provider}/${event.model.id}`); });
	pi.on("session_compact", () => shell.conversation.event("Context compacted"));
}
