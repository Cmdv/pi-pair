/** Pi lifecycle wiring. Permissions owns all authorization; the view owns navigation and Shell owns requests. */
import { realpathSync } from "node:fs";
import { relative } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { withLineCount } from "./lines.ts";
import { noteReplies } from "./note-replies.ts";
import { openGuidance } from "./core/notes.ts";
import { contentText } from "./core/conversation.ts";
import { displayTitle } from "./core/store.ts";
import { registerCommand } from "./command.ts";
import { within } from "./effects.ts";
import { landing } from "./permissions/path/target.ts";
import { contract } from "./prompt.ts";
import { CONTRACT, ENTRY, Shell } from "./shell.ts";
import { registerTools } from "./tools.ts";
import { Permissions } from "./permissions/index.ts";
import { previewProposal } from "./permissions/proposal.ts";
import { createView } from "./view/view.ts";
import { TALK, type Home } from "./view/routing.ts";
import { nativeChat } from "./permissions/authority.ts";
import pkg from "../package.json" with { type: "json" };

export default function (pi: ExtensionAPI) {
	pi.registerFlag("pair", { description: "Open Pair on terminal startup", type: "boolean", default: false });
	const shell = new Shell(pi), permissions = new Permissions(pi, shell);
	const enableTools = registerTools(pi, shell, permissions);
	let startingUser: number | undefined;
	const sync = permissions.sync.bind(permissions);
	const view = createView(pi, shell, sync, permissions, startPair);
	permissions.connect({ input: view.promptInput, preview: (_ctx, proposal, task, signal) => previewProposal(shell.editor, proposal, task, signal) });
	registerCommand(pi, view, stopPair);
	let otherPermissions = false;
	const unsubscribePermissions = pi.events.on("permissions:ready", () => { otherPermissions = true; });
	function startPair(ctx: ExtensionContext) {
		if (shell.active) return;
		shell.conversation.restore(ctx.sessionManager.getBranch());
		shell.active = true; enableTools(true);
		try { permissions.config(ctx).initialize(); }
		catch (error) { ctx.ui.notify(`Pair could not create its permission config; missing rules still ask. ${String(error)}`, "warning"); }
		const replies = noteReplies({
			scope: () => JSON.stringify([ctx.sessionManager.getSessionId(), shell.subject ?? ""]), plan: () => shell.subject ?? null,
			busy: () => !ctx.isIdle() || shell.queue.length > 0 || shell.checking,
			note: (id) => shell.subject ? shell.work(ctx.cwd).notes[id] : undefined,
			send: (reply, note) => { shell.replies.set(reply, { subject: shell.subject, task: note.task, note: note.id }); pi.sendUserMessage(reply, { expandPromptTemplates: false }); },
			check: (id, group, signal) => { const notes = Object.values(shell.work(ctx.cwd).notes); return shell.checkNotes(ctx, group ? openGuidance(notes, notes.find((note) => note.id === id)?.group ?? 0).map((note) => note.id) : [id], signal); },
			done: (id, done, signal) => shell.markDone(ctx, id, done, signal), dismiss: (id, signal) => shell.dismissNote(ctx, id, signal),
		});
		const receiveReply = shell.receiveNote = (value, signal) => shell.active ? replies(value, signal) : Promise.resolve({ ok: false, error: "Pair is stopped. Use /pair:start before working with notes." });
		shell.editor.connect(ctx, { version: pkg.version, receiveReply, problem: view.error, disconnected: () => view.error("Editor disconnected. Reconnect it before making changes; unsaved buffers can no longer be checked.") });
		void shell.editor.connection.then(view.refresh);
		void shell.returnCheck(ctx);
	}
	function stopPair(ctx: ExtensionContext) {
		if (!shell.active) return;
		if (!ctx.isIdle()) ctx.abort();
		permissions.reset();
		const checking = shell.runs.serving;
		if (checking?.codeCheck) void shell.finishLessonCode(ctx, checking, true).catch(view.error);
		shell.settled(ctx, true); shell.runs.clear(); shell.queue.clear(); shell.replies.clear(); shell.nextInput = undefined;
		shell.active = shell.on = false; shell.checking = false; shell.generation++; startingUser = undefined;
		view.stop(); shell.editor.reset(); shell.receiveNote = undefined;
		enableTools(false); sync(ctx); shell.persist();
	}
	pi.on("session_start", (_event, ctx) => {
		startingUser = undefined; permissions.reset();
		shell.restore(ctx); view.attach(ctx);
		if (ctx.mode === "tui" && pi.getFlag("pair") === true) view.show();
		sync(ctx);
	});
	pi.on("session_tree", (_event, ctx) => { startingUser = undefined; permissions.reset(false); shell.editor.reset(); shell.receiveNote = undefined; shell.restore(ctx); enableTools(false); view.attach(ctx); sync(ctx); });
	pi.on("session_shutdown", () => { unsubscribePermissions(); permissions.reset(); view.dispose(); shell.runs.clear(); shell.queue.clear(); shell.editor.reset(); });
	pi.on("ui_prompt_start", () => { if (shell.active) view.dialog(true); });
	pi.on("ui_prompt_end", () => { if (shell.active) view.dialog(false); });
	pi.on("before_agent_start", async (event, ctx) => {
		if (!shell.active) return;
		const generation = shell.generation;
		await shell.editor.connection;
		if (!shell.active || generation !== shell.generation) return;
		if (otherPermissions) await permissions.noticeOther(ctx);
		if (!shell.active || generation !== shell.generation) return;
		sync(ctx);
		// Input precedes Pi's skill/template and image expansion; delivery is bound by id, not by the expanded words.
		startingUser = event.messageType === "user" ? shell.runs.pending.find((run) => !run.custom)?.id : undefined;
		if (shell.on || shell.runs.pending.length || shell.runs.serving) event.systemPromptOptions.selectedTools = pi.getActiveTools();
	});
	pi.on("input", (event, ctx) => {
		if (!shell.active) return;
		if (event.source !== "extension" && view.typed(event.text)) return { action: "handled" as const };
		const scoped = shell.replies.get(event.text); shell.replies.delete(event.text);
		const queued = shell.nextInput; shell.nextInput = undefined;
		const channel = shell.entry(ctx.cwd)?.kind === "lesson" ? "learn" : "work";
		const target: Home = scoped ? { key: channel, label: `${channel === "work" ? "Work" : "Lesson"} · ${shell.entry(ctx.cwd) ? displayTitle(shell.entry(ctx.cwd)!) : "Work"}`, place: channel } : queued?.home ?? (shell.on ? view.home() : TALK);
		if (!shell.on && !scoped && !queued) { shell.route(TALK); return; }
		const purpose = queued?.purpose ?? shell.purposeFor(ctx.cwd, target), scope = scoped ?? queued?.scope ?? shell.scopeFor(ctx.cwd, target, purpose);
		if (!scoped && ["work", "guide"].includes(purpose) && view.beforeWork(() => {
			shell.nextInput = { home: target, purpose: shell.purposeFor(ctx.cwd, target), scope };
			pi.sendUserMessage(event.images?.length ? [{ type: "text", text: event.text }, ...event.images] : event.text, { expandPromptTemplates: true });
		}, () => {
			// shortcut: Pi's public editor API restores text, not images; reattach them after cancelling this first-style ask.
			ctx.ui.setEditorText(event.text);
		})) return { action: "handled" as const };
		if (!ctx.isIdle() || shell.runs.pending.length) { shell.queueInput(event.text, { home: target, purpose, scope }, event.images); view.sent(target); return { action: "handled" as const }; }
		const run = shell.newRun(ctx.cwd, event.text, target, purpose, scope);
		shell.route(target, run.scope); view.sent(target); sync(ctx);
	});
	pi.on("message_start", (event, ctx) => {
		if (!shell.active) return;
		const message = event.message;
		if (message.role !== "user" && !(message.role === "custom" && message.customType === ENTRY)) return;
		const id = message.role === "custom" ? (message.details as { run?: number } | undefined)?.run : startingUser;
		if (message.role === "user") startingUser = undefined;
		const run = shell.runs.deliver({ id, text: "content" in message ? contentText(message.content) : "" });
		shell.runs.serve(run); shell.conversation.scope = run?.scope; if (run) shell.delivered(ctx, run); sync(ctx);
	});
	pi.on("message_update", (event) => { if (shell.active) { shell.conversation.update(event.message); shell.changed(); } });
	pi.on("message_end", async (event, ctx) => {
		if (!shell.active) return;
		shell.conversation.end(event.message);
		await shell.captureMessage(ctx.cwd, event.message);
		if (event.message.role === "assistant") {
			for (const part of event.message.content) if (part.type === "toolCall") shell.runs.bind(part.id);
		}
		shell.changed();
	});
	pi.on("tool_execution_start", (event) => { if (shell.active) { shell.conversation.toolStart(event, shell.runs.ownerOf(event.toolCallId)?.home, shell.runs.ownerOf(event.toolCallId)?.scope); shell.changed(); } });
	pi.on("tool_execution_update", (event) => { if (shell.active) { shell.conversation.toolUpdate(event); shell.changed(); } });
	pi.on("tool_execution_end", (event) => { permissions.release(event.toolCallId); if (shell.active) { shell.conversation.toolEnd(event); shell.runs.done(event.toolCallId); shell.changed(); } });
	pi.on("context", (event, ctx) => {
		const messages = event.messages.filter((message) => message.role !== "custom" || message.customType !== CONTRACT), run = shell.runs.serving;
		if (!shell.active || !run || nativeChat(run)) return { messages };
		const live = shell.settings(ctx.cwd), settings = { ...live, driver: live.driver === "user" ? "user" as const : run.settings.driver };
		messages.push({ role: "custom", customType: CONTRACT, display: false, content: contract(run, settings, shell.contextFor(ctx.cwd, run)), timestamp: Date.now() });
		return { messages };
	});
	pi.on("tool_call", (event, ctx) => permissions.authorize(event, ctx));
	pi.on("tool_result", async (event, ctx) => {
		if (!shell.active || event.toolName !== "read" || event.isError || !shell.runs.ownerOf(event.toolCallId) || nativeChat(shell.runs.ownerOf(event.toolCallId))) return;
		const target = landing(ctx.cwd, String(event.input.path ?? "")); if (!target) return;
		const root = realpathSync.native(ctx.cwd), path = within(root, target) ? relative(root, target) : target;
		const state = await shell.editor.modified([path]).then((modified) => modified[path], () => undefined);
		const content = state === false ? event.content : [{ type: "text" as const, text: `Pair: ${state ? `${path} has unsaved changes in the editor` : `could not check the editor for unsaved changes to ${path}`}; this is the saved file.` }, ...event.content];
		return { content: await withLineCount(target, content) ?? content };
	});
	pi.on("agent_settled", async (event, ctx) => { if (!shell.active) return; shell.conversation.settle(); const checking = shell.runs.serving; if (checking?.codeCheck) await shell.finishLessonCode(ctx, checking, event.aborted); const done = shell.settled(ctx, event.aborted); if (done && !event.aborted) view.replied(done.run.home); sync(ctx); shell.next(ctx); });
	pi.on("model_select", (event) => { if (shell.active && event.source !== "restore") shell.conversation.event(`Model · ${event.model.provider}/${event.model.id}`); });
	pi.on("session_compact", () => { if (shell.active) shell.conversation.event("Context compacted"); });
}
