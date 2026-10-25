/** Pair for Pi. Event wiring only: what a request may do is run.ts, what Pair remembers is shell.ts, the tools are tools.ts. */
import { realpathSync } from "node:fs";
import { relative } from "node:path";
import type { ExtensionAPI, ExtensionContext, MessageStartEvent, SourceInfo } from "@earendil-works/pi-coding-agent";
import { withLineCount } from "./lines.ts";
import { noteReplies } from "./note-replies.ts";
import { openGuidance } from "./core/notes.ts";
import { registerCommand } from "./command.ts";
import { landing, within } from "./effects.ts";
import { contract } from "./prompt.ts";
import { READ_TOOLS, refusal } from "./run.ts";
import { CONTRACT, ENTRY, Shell } from "./shell.ts";
import { styleChosen } from "./core/work.ts";
import { registerTools } from "./tools.ts";
import pkg from "../package.json" with { type: "json" };

const PAIR_TOOLS = ["pair_ask", "pair_note", "pair_report", "pair_read_task", "pair_plan_write"];
/** Extensions whose tools stay on while pairing: they reach the web, never the project's files. */
const KEPT = ["pi-web-access"];
const kept = (info?: SourceInfo) => !!info && KEPT.some((name) => info.source === `npm:${name}` || info.path.split(/[\\/]/).includes(name));
type Message = MessageStartEvent["message"];
const messageText = (message: Message) => "content" in message ? typeof message.content === "string" ? message.content
	: message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n") : "";

export default function (pi: ExtensionAPI) {
	const shell = new Shell(pi);
	registerTools(pi, shell);

	// Which extension provides a tool: a name proves nothing, since any extension can take one over.
	const origin = (name: string) => pi.getAllTools().find((tool) => tool.name === name)?.sourceInfo;
	const ours = (name: string) => !!origin("pair_ask")?.path && origin(name)?.path === origin("pair_ask")?.path;
	const supported = (name: string) => ours(name) && (PAIR_TOOLS.includes(name) || ["read", "edit", "write"].includes(name))
		|| (["grep", "find", "ls", "bash"].includes(name) && origin(name)?.source === "builtin") || kept(origin(name));
	/** Shell and web research: available to every Pair request, under the user's own permission rules. Pair cannot see what a command does. */
	const outside = (name: string) => name === "bash" || kept(origin(name));

	/** While Pair is on, only Pair's tools and Pi's own reading tools are active, chosen by the view and who writes. The developer's tools come back when it is off. */
	let loadout: string[] | undefined;
	function sync(ctx: ExtensionContext) {
		if (!shell.on) { if (loadout) pi.setActiveTools(loadout); loadout = undefined; return; }
		loadout ??= pi.getActiveTools().filter((name) => !PAIR_TOOLS.includes(name));
		// Web research as the user had it, including tools its loader turned on since.
		const wanted = [...READ_TOOLS, "bash", ...[...loadout, ...pi.getActiveTools()].filter((name) => kept(origin(name)))];
		try {
			const run = shell.runs.serving?.open ? shell.runs.serving : shell.runs.pending[0];
			const purpose = run?.purpose ?? shell.purposeFor(ctx.cwd);
			if (purpose !== "progress" && purpose !== "ordinary") wanted.push("pair_ask"); // Questions belong to requests that can act on the answer.
			if (shell.planName) wanted.push("pair_read_task");
			if (purpose === "plan") wanted.push("pair_plan_write");
			if (purpose === "guide" || purpose === "feedback" || purpose === "work" || run?.scope.note) wanted.push("pair_note");
			if (purpose === "work" && shell.settings(ctx.cwd).driver === "model") wanted.push("edit", "write", "pair_report");
		} catch { /* An unreadable plan leaves reading only. */ }
		pi.setActiveTools(wanted.filter(supported));
	}
	const menus = registerCommand(pi, shell, sync);

	pi.on("session_start", (event, ctx) => {
		shell.restore(ctx);
		const receiveReply = shell.receiveNote = noteReplies({
			scope: () => JSON.stringify([ctx.sessionManager.getSessionId(), shell.planName ?? ""]),
			plan: () => shell.planName ?? null,
			busy: () => !ctx.isIdle() || ctx.hasPendingMessages() || shell.checking,
			note: (id) => shell.on ? shell.work(ctx.cwd).notes[id] : undefined,
			send: (reply, note) => {
				shell.replies.set(reply, { ...(shell.planName ? { planName: shell.planName } : {}), ...(note.task ? { task: note.task } : {}), note: note.id });
				pi.sendUserMessage(reply, { expandPromptTemplates: false });
			},
			check: (id, prompt, signal) => {
				const notes = Object.values(shell.work(ctx.cwd).notes);
				return shell.checkNotes(ctx, prompt ? openGuidance(notes, notes.find((note) => note.id === id)?.group ?? 0).map((note) => note.id) : [id], signal);
			},
			done: (id, done, signal) => shell.markDone(ctx, id, done, signal),
			dismiss: (id, signal) => shell.dismissNote(ctx, id, signal),
		});
		shell.editor.connect(ctx, { version: pkg.version, receiveReply, disconnected: () => {
			ctx.ui.notify("Editor disconnected. Pair cannot safely edit files until the user reconnects the editor. For VS Code, restart Pi with Pi Pair: Start.", "warning");
		} });
		sync(ctx);
		shell.show(ctx);
		void shell.returnCheck(ctx);
		// A fresh VS Code launch opens Pair once, through the command, never on reload.
		if (event.reason === "startup" && ctx.mode === "tui" && process.env.PI_PAIR_BRIDGE_ENDPOINT !== undefined) {
			// Decided when the connection is known: a choice made meanwhile, restored state or busy work all win.
			void shell.editor.connection.then((connected) => { if (connected && !shell.on && ctx.isIdle()) pi.sendUserMessage("/pair", { expandPromptTemplates: true, deliverAs: "followUp" }); });
		}
	});
	pi.on("session_tree", (_event, ctx) => { shell.restore(ctx); sync(ctx); shell.show(ctx); });
	pi.on("session_shutdown", () => { shell.runs.clear(); shell.editor.reset(); });
	// The first request waits for the editor handshake, so its writes are never checked against a connection still being made.
	pi.on("before_agent_start", async (event, ctx) => {
		await shell.editor.connection;
		sync(ctx);
		// Pi prefers an explicitly edited snapshot over setActiveTools; it must not restore a previous view's tools.
		if (shell.on) event.systemPromptOptions.selectedTools = pi.getActiveTools();
	});

	/** A message typed (or sent by another extension): note it with the purpose its view gives it. Queuing it ends nothing; Pi delivers it later.
	 * The first typed work request asks for the pairing style; backing out sends nothing and puts the words back in the composer. */
	pi.on("input", async (event, ctx) => {
		if (!shell.on) return;
		// After Pi has answered the prompt, which takes the text from an editor's composer.
		const giveBack = () => setTimeout(() => {
			try { ctx.ui.setEditorText(event.text); shell.show(ctx); } // The status update redraws the terminal; setting the text alone does not.
			catch { /* The session was replaced meanwhile. */ }
		}, 0);
		try {
			const scope = shell.replies.get(event.text);
			shell.replies.delete(event.text);
			// shortcut: only asked while idle, since a busy Emacs shows the page apart from a composer the user may be typing in; and images are not put back.
			if (!scope && event.source !== "extension" && ctx.hasUI && ctx.isIdle() && ["work", "guide"].includes(shell.purposeFor(ctx.cwd)) && !styleChosen(shell.work(ctx.cwd))) {
				const accepted = await menus.typedStyle(ctx);
				if (!accepted) {
					if (accepted === undefined) ctx.ui.notify("A Pair menu is open: finish with it first. Nothing was sent.", "info");
					giveBack();
					return { action: "handled" as const };
				}
			}
			shell.newRun(ctx.cwd, event.text, undefined, scope);
		}
		catch (error) {
			ctx.ui.notify(`${(error as Error).message.split("\n")[0]} Nothing was sent to the model.`, "error");
			if (event.source !== "extension") giveBack();
			return { action: "handled" as const };
		}
	});
	/** The message Pi delivers is the request served: it ends the one before it. */
	pi.on("message_start", (event, ctx) => {
		if (!shell.on) return;
		const message = event.message;
		const id = message.role === "custom" && message.customType === ENTRY ? (message.details as { run?: number } | undefined)?.run : undefined;
		if (message.role !== "user" && id === undefined) return;
		const run = shell.runs.deliver({ id, text: messageText(message) }) ?? shell.unmatched(ctx.cwd, messageText(message));
		shell.runs.serve(run);
		shell.delivered(ctx, run);
		sync(ctx);
	});
	// A call belongs to the request being served when it is issued, not when it runs.
	pi.on("message_end", (event) => {
		if (event.message.role !== "assistant") return;
		for (const part of event.message.content) if (part.type === "toolCall") shell.runs.bind(part.id);
	});
	pi.on("tool_execution_end", (event) => { shell.runs.done(event.toolCallId); });

	/** Every model call of a request carries the contract, with the style as it is now: changes apply from the next response. */
	pi.on("context", (event, ctx) => {
		const messages = event.messages.filter((message) => message.role !== "custom" || message.customType !== CONTRACT);
		const run = shell.runs.serving;
		if (!shell.on || !run) return { messages };
		let settings = run.settings;
		try {
			const now = shell.settings(ctx.cwd);
			settings = { ...now, driver: now.driver === "user" ? "user" : settings.driver }; // Switching to Model never revives a run the user was writing.
		} catch { /* Keep the request's own. */ }
		messages.push({ role: "custom", customType: CONTRACT, display: false, content: contract(run, settings, shell.contextFor(ctx.cwd, run)), timestamp: Date.now() });
		return { messages };
	});

	pi.on("tool_call", (event, ctx) => {
		const run = shell.runs.ownerOf(event.toolCallId);
		if (!shell.on && !run) return; // Ordinary Pi.
		if (!supported(event.toolName)) return { block: true, reason: `${event.toolName} is not available while pairing: only reading, the model's guarded edits and Pair's own tools are.` };
		let driver: "user" | "model" = "model";
		try { driver = shell.settings(ctx.cwd).driver; } catch { /* The call's own check reports an unreadable plan. */ }
		const why = refusal(run, event.toolName, driver, outside(event.toolName));
		if (why) return { block: true, reason: why };
	});

	/** read gives the saved file. During a request the model is told when the editor holds unsaved changes to it; with an editor that shows
	 * notes, every read says how many lines the file has, because a note on a line past the end is refused. */
	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "read" || event.isError || !shell.on) return;
		const target = landing(ctx.cwd, String(event.input.path ?? ""));
		if (!target) return;
		const root = realpathSync.native(ctx.cwd), path = within(root, target) ? relative(root, target) : target;
		let content = event.content, touched = false;
		if (shell.runs.ownerOf(event.toolCallId)) {
			const state = await shell.editor.modified([path]).then((modified) => modified[path], () => undefined);
			if (state !== false) {
				content = [{ type: "text" as const, text: `Pair: ${state ? `${path} has unsaved changes in the editor` : `Pair could not check the editor for unsaved changes to ${path}`}; this is the saved file.` }, ...content];
				touched = true;
			}
		}
		if (["note_upsert", "present", "annotate"].some((capability) => shell.editor.capabilities.has(capability))) {
			const counted = await withLineCount(target, content);
			if (counted) { content = counted; touched = true; }
		}
		return touched ? { content } : undefined;
	});

	pi.on("agent_settled", (event, ctx) => {
		const done = shell.settled(ctx, event.aborted);
		sync(ctx);
		if (!done) return;
		const { run, end } = done, task = run.scope.task ? `Task ${run.scope.task}` : "The work";
		// A planning step comes back to its page only with something saved; otherwise the composer stays free for the reply it may be waiting for.
		// The brief step may rightly change nothing (the answers fit the draft), so it returns to its page whatever it saved.
		const brief = run.scope.step === "prepare";
		const back = end !== "aborted" && !!run.returnTo && (run.purpose !== "plan" || run.saved || brief);
		if (run.purpose === "plan" && run.returnTo && !run.saved && end !== "aborted") ctx.ui.notify(brief ? "The brief was not changed." : "Nothing was saved to the plan: reply here, or use Options to go back to it.", "info");
		// Once Pi has settled, and only if nothing is queued (a queued prompt is the user's next step): work hands back; a request started from a
		// page, or one that changed the plan, returns to that page unless the user stopped it to say something else.
		if (ctx.hasUI) setTimeout(() => {
			try {
				if (!shell.on || !ctx.isIdle() || ctx.hasPendingMessages()) return;
				const opened = run.purpose === "work" ? menus.handBack(ctx, run, end) : back ? menus.returnTo(ctx, run.returnTo!) : undefined;
				void opened?.catch((error) => ctx.ui.notify((error as Error).message, "error"));
			} catch { /* The session was replaced meanwhile. */ }
		}, 0);
		if (end === "ready") ctx.ui.notify(`${task} is handed back for review. ${run.report!.summary}${run.report!.checks ? ` Checks: ${run.report!.checks}` : ""}`, "info");
		else if (end === "blocked") ctx.ui.notify(`${task} is blocked. ${run.report!.summary}`, "warning");
		else if (end === "checkpoint") ctx.ui.notify(`${task} paused after a change.`, "info");
		else if (end === "aborted" && (run.purpose === "work" || run.purpose === "guide")) ctx.ui.notify(`${task} stopped. Send a message to continue.`, "info");
	});
}
