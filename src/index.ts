/** Pi lifecycle wiring. Permissions owns all authorization; the view owns navigation and Shell owns requests. */
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { relative } from "node:path";
import { setImmediate as yieldToRender } from "node:timers/promises";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { withLineCount } from "./integrations/pi/tool-lines.ts";
import { contentText, type Said } from "./app/conversation.ts";
import { painting, useGlobalProject } from "./app/workspace.ts";
import { projectSelection } from "./app/workspace/connection.ts";
import { DRIVE_UNAVAILABLE } from "./core/projects/directory.ts";
import { busyMessage } from "./core/messages.ts";
import { editorName, editorProblem } from "./integrations/editor/messages.ts";
import { prepareGlobalWorkspace } from "./core/storage/global/location.ts";
import { switchDestination } from "./app/projects/switch.ts";
import type { GlobalProject } from "./core/storage/global/catalog.ts";
import { prepareProject, cancelProject } from "./integrations/editor/adapter.ts";
import { registerCommand } from "./integrations/pi/commands.ts";
import { within } from "./app/source-effects.ts";
import { landing } from "./permissions/path/target.ts";
import { brief, RULES } from "./app/requests/prompt.ts";
import { BRIEF, CONTRACT, ENTRY, Shell, heard, planHome } from "./app/session.ts";
import type { Run, Scope } from "./app/requests/run.ts";
import { registerTools } from "./integrations/pi/tools.ts";
import { Permissions } from "./permissions/index.ts";
import { previewProposal } from "./permissions/proposal.ts";
import { createView } from "./view/shell/view.ts";
import { TALK, type Home } from "./app/requests/routing.ts";
import { nativeChat } from "./permissions/authority.ts";
import pkg from "../package.json" with { type: "json" };

const sameDestination = (a: Scope, b?: Scope) => (["subject", "workId", "contextId", "planId", "task"] as const).every((key) => a[key] === b?.[key]);

export default function (pi: ExtensionAPI) {
	pi.registerFlag("pair", { description: "Open Pair on terminal startup", type: "boolean", default: false });
	const shell = new Shell(pi), permissions = new Permissions(pi, shell);
	const enableTools = registerTools(pi, shell, permissions);
	let startingUser: number | undefined;
	const inputs = new WeakMap<Run, Said>(); // Display reconciliation only, never request authority.
	let inputAdmission: Promise<void> | undefined, activity = 0;
	const sync = permissions.sync.bind(permissions);
	const view = createView(pi, shell, sync, permissions, startPair, switchProject, () => activity);
	permissions.connect({ input: view.promptInput, preview: (_ctx, proposal, task, signal) => previewProposal(shell.editor, proposal, task, signal), maxHeight: view.dialogHeight });
	registerCommand(pi, view, stopPair);
	let otherPermissions = false, launchHintShown = false;
	/** The profile a request runs under: a switch to You drive applies at once, a switch to Model drives from the next request. */
	const settingsFor = (ctx: ExtensionContext, run: Run) => { const live = shell.settings(ctx.cwd); return { ...live, driver: live.driver === "user" ? "user" as const : run.settings.driver }; };
	/** A Work conversation (Work or Learn, per task) the session already holds from an earlier brief, unless Pi compacted it away. */
	/** One saved conversation: a Work's mode and task, or a Plan's whole or task discussion. Its saved messages go to the model once per Pi session. */
	const talkOf = (run: Run) => run.scope.workId && (run.home.key === "work" || run.home.key === "learn") ? `${run.scope.workId}:${run.home.key}:${run.scope.task ?? ""}`
		: !run.scope.workId && run.scope.planId && planHome(run.home.key) ? `${run.scope.planId}:${run.home.key}:${run.scope.task ?? ""}` : undefined;
	const told = (ctx: ExtensionContext, talk?: string) => !!talk && heard(ctx.sessionManager.buildContextEntries(), talk);
	/** Written once as a request starts and kept in the session after its message, so every later call reuses the cache instead of paying for it again. */
	function writeBrief(ctx: ExtensionContext, run: Run) {
		const talk = talkOf(run);
		run.brief = { text: brief(run, settingsFor(ctx, run), shell.contextFor(ctx.cwd, run, !told(ctx, talk))), stamp: Date.now() };
		return { customType: BRIEF, content: run.brief.text, display: false, details: { run: run.id, stamp: run.brief.stamp, ...(talk ? { talk } : {}) } };
	}
	const unsubscribePermissions = pi.events.on("permissions:ready", () => { otherPermissions = true; });
	let starting: Promise<void> | undefined;
	function startPair(ctx: ExtensionContext): Promise<void> {
		if (shell.active) return Promise.resolve();
		if (starting) return starting;
		starting = (async () => {
			const { location, pin, warnings } = await prepareGlobalWorkspace(ctx.cwd, undefined, projectSelection(ctx.cwd)?.directory);
			useGlobalProject(ctx.cwd, location, pin);
			for (const warning of warnings) ctx.ui.notify(warning, "warning");
			await shell.restore(ctx);
			pin.verify();
			shell.projectChanged = (available) => {
				if (!available) {
					startingUser = undefined; permissions.reset(); view.projectLost();
					if (!ctx.isIdle()) ctx.abort();
				}
				sync(ctx); view.refresh();
			};
			shell.active = true; shell.syncName(ctx.cwd); enableTools(true);
			try { permissions.config(ctx).initialize(); }
			catch { ctx.ui.notify("Pair could not save permission settings. Tools will still ask. Check that the settings file is writable, then reopen Pair.", "warning"); }
			shell.editor.connect(ctx, { version: pkg.version, problem: view.error, disconnected: () => view.error(shell.editor.disconnected()) });
			void shell.editor.connection.then(view.refresh).catch(view.error);
			void shell.returnCheck(ctx).catch(view.error);
		})().finally(() => { starting = undefined; });
		return starting;
	}
	async function switchProject(ctx: ExtensionContext, selection: GlobalProject, mark: { activity: number; generation: number }) {
		const idle = () => activity === mark.activity && shell.active && shell.projectReady(ctx.cwd) && shell.on && shell.generation === mark.generation && ctx.isIdle() && !ctx.hasPendingMessages()
			&& !inputAdmission && !starting && !shell.nextInput && !shell.checking && !permissions.count
			&& !shell.runs.serving?.open && !shell.runs.pending.length && !shell.queue.length && !ctx.ui.getEditorText().length;
		if (!idle()) throw new Error(ctx.ui.getEditorText().length ? "Clear your Pi prompt draft, then switch projects again." : busyMessage());
		let project = switchDestination(ctx.cwd, selection);
		const connected = await shell.editor.require("project_prepare");
		if (!connected.capabilities.has("project_cancel")) throw new Error(editorProblem(connected.editor, "Project switching is unavailable. Update Pair and your editor integration."));
		if (!idle()) throw new Error(busyMessage());
		project = switchDestination(ctx.cwd, project);
		const id = randomUUID();
		try {
			await prepareProject(connected.send, id, project.root, connected.signal);
			if (!idle()) throw new Error(busyMessage());
			switchDestination(ctx.cwd, project);
			// No await between the final idle check and shutdown: session_shutdown drains this session's effects before exit.
			ctx.shutdown();
		} catch (error) {
			try { await cancelProject(connected.send, id, connected.signal); }
			catch { ctx.ui.notify(`${editorName(connected.editor)} could not cancel the project switch. Keep Pi open for one minute, then try again.`, "warning"); }
			throw error;
		}
	}
	async function stopPair(ctx: ExtensionContext) {
		if (starting) await starting;
		ctx.ui.setStatus("pair-return", undefined);
		if (!shell.active) return;
		const available = shell.projectReady(ctx.cwd);
		if (!ctx.isIdle()) ctx.abort();
		permissions.reset();
		await shell.caughtUp(); const checking = shell.runs.serving;
		if (checking?.codeCheck) await shell.finishLessonCode(ctx, checking, true).catch(view.error);
		await shell.settled(ctx, true); shell.runs.clear(); shell.queue.clear(); shell.nextInput = undefined;
		await shell.dispose();
		shell.active = shell.on = false; shell.checking = false; shell.generation++; startingUser = undefined;
		view.stop(); shell.editor.reset();
		enableTools(false); sync(ctx); if (available && shell.projectReady(ctx.cwd)) shell.persist();
		ctx.ui.notify("Pair stopped. Return with /pair:start.", "info");
	}
	pi.on("session_start", async (_event, ctx) => {
		startingUser = undefined; permissions.reset();
		await shell.restore(ctx); view.attach(ctx);
		if (ctx.mode === "tui") {
			if (pi.getFlag("pair") === true) await view.show();
			else if (!launchHintShown) ctx.ui.notify("Pair available: /pair:start · Plan to decide; Work to start. Pi chat stays separate.", "info");
			launchHintShown = true;
		}
		sync(ctx);
	});
	pi.on("session_tree", async (_event, ctx) => { startingUser = undefined; permissions.reset(false); shell.editor.reset(); await shell.restore(ctx); enableTools(false); view.attach(ctx); sync(ctx); });
	pi.on("session_shutdown", async () => { unsubscribePermissions(); permissions.reset(); view.dispose(); shell.runs.clear(); shell.queue.clear(); shell.editor.reset(); await shell.dispose(); });
	pi.on("ui_prompt_start", () => { if (shell.active) view.dialog(true); });
	pi.on("ui_prompt_end", () => { if (shell.active) view.dialog(false); });
	pi.on("before_agent_start", async (event, ctx) => {
		activity++;
		if (!shell.active || !shell.projectReady(ctx.cwd)) return;
		const generation = shell.generation;
		await shell.editor.connection;
		if (!shell.active || generation !== shell.generation) return;
		if (otherPermissions) await permissions.noticeOther(ctx);
		if (!shell.active || generation !== shell.generation) return;
		sync(ctx);
		// Input precedes Pi's skill/template and image expansion; delivery is bound by id, not by the expanded words.
		startingUser = event.messageType === "user" ? shell.runs.pending.find((run) => !run.custom)?.id : undefined;
		if (shell.on || shell.runs.pending.length || shell.runs.serving) event.systemPromptOptions.selectedTools = pi.getActiveTools();
		const id = event.messageType === "custom" ? event.message.customType === ENTRY ? (event.message.details as { run?: number } | undefined)?.run : undefined : startingUser;
		const run = id === undefined ? undefined : shell.runs.pending.find((item) => item.id === id);
		// Native Pi requests must not inherit Work-only instructions from Pair's standing rules.
		if (nativeChat(run) || !run && !shell.on) { if (event.systemPromptOptions.sections) delete event.systemPromptOptions.sections.pair; return; }
		// Pair requests share one cacheable rules section; their individual authority is in the brief.
		(event.systemPromptOptions.sections ??= {}).pair = RULES;
		if (!run || run.codeCheck && run.purpose === "feedback") return;
		await shell.supplyFiles(ctx.cwd, run).catch(() => undefined); // Without them the model reads the files itself.
		if (!shell.active || !shell.projectReady(ctx.cwd) || generation !== shell.generation) return;
		shell.claimFacts(run);
		return { message: writeBrief(ctx, run) };
	});
	pi.on("input", async (event, ctx) => {
		activity++;
		if (!shell.active) return;
		if (!shell.projectReady(ctx.cwd)) { ctx.ui.notify(`${DRIVE_UNAVAILABLE}. Nothing was sent.`, "warning"); return { action: "handled" as const }; }
		if (event.source !== "extension" && view.typed()) return { action: "handled" as const };
		const queued = shell.nextInput; shell.nextInput = undefined;
		// Browsing never authorizes a different Plan/Work. Hold this input until the user chooses a session.
		if (!queued && painting(() => view.interact(event))) return { action: "handled" as const };
		const target: Home = queued?.home ?? painting(() => shell.on ? view.home() : TALK);
		if (!shell.on && !queued) { shell.route(TALK); return; }
		if (view.holdInput(event, target, queued)) return { action: "handled" as const };
		const generation = shell.generation, previous = inputAdmission;
		let release!: () => void;
		const admission = inputAdmission = new Promise<void>((resolve) => { release = resolve; });
		let input: Said | undefined, run = queued, releasePreparing = () => {};
		try {
			releasePreparing = shell.holdAdmission();
			if (!previous && ctx.isIdle() && !shell.runs.pending.some((pending) => pending !== queued && pending.open && !pending.queued)) {
				// A presentation may choose where an echo is painted, never authorize the request below.
				const display = queued?.scope ?? painting(() => shell.scopeFor(ctx.cwd, target, shell.purposeFor(ctx.cwd, target)));
				input = shell.conversation.submit(event.text + (event.images?.length ? "\n[image]" : ""), target, display);
				view.sent(target, true);
				await yieldToRender(); // Let the requested frame paint before synchronous repository work.
				if (!shell.active || generation !== shell.generation) throw new Error("The current item changed before this message could be sent.");
			}
			const purpose = queued?.purpose ?? shell.purposeFor(ctx.cwd, target), scope = queued?.scope ?? shell.scopeFor(ctx.cwd, target, purpose);
			const displayedScope = input?.scope;
			if (input && !sameDestination(scope, displayedScope)) throw new Error("The message's destination changed. Send it again from the intended conversation.");
			// Serial admission also covers rapid submits while the first echo is yielding its frame.
			if (previous) {
				await previous;
				const current = !queued && shell.scopeFor(ctx.cwd, target, purpose);
				if (current && !sameDestination(current, scope)) throw new Error("The message's destination changed. Send it again from the intended conversation.");
			}
			if (!shell.active || generation !== shell.generation) throw new Error("The current item changed before this message could be sent.");
			run ??= await shell.newRun(ctx.cwd, event.text, target, purpose, scope);
			const why = shell.refusal(ctx.cwd, run); if (why) throw new Error(why);
			if (!ctx.isIdle() || shell.runs.pending.some((pending) => pending !== run && pending.open && !pending.queued)) {
				if (input) shell.conversation.discard(input);
				shell.queueInput(event.text, run, event.images); view.sent(run.home, true); return { action: "handled" as const };
			}
			if (input) { shell.conversation.identify(input, `${run.historyId}:request`); input.home = run.home; input.scope = run.scope; inputs.set(run, input); }
			// Execution follows the captured conversation, not the provisional echo.
			run.queued = false; shell.route(run.home, run.scope); view.sent(run.home, true); sync(ctx);
		} catch (error) {
			if (input) input.delivery = "failed";
			if (run) { run.close(); shell.runs.pending = shell.runs.pending.filter((pending) => pending !== run); }
			view.error(error); return { action: "handled" as const };
		} finally { releasePreparing(); release(); if (inputAdmission === admission) inputAdmission = undefined; }
		return undefined;
	});
	pi.on("message_start", async (event, ctx) => {
		if (!shell.active || !shell.projectReady(ctx.cwd)) return;
		const message = event.message;
		if (message.role !== "user" && !(message.role === "custom" && message.customType === ENTRY)) return;
		const id = message.role === "custom" ? (message.details as { run?: number } | undefined)?.run : startingUser;
		if (message.role === "user") startingUser = undefined;
		const run = shell.runs.deliver({ id, text: "content" in message ? contentText(message.content) : "" });
		if (run) {
			run.entry = message.timestamp;
			const input = inputs.get(run);
			if (input) { input.delivery = "received"; input.text = contentText(message.content); input.time = message.timestamp; shell.changed(); }
		}
		// Serving a new request closes the old one; its last messages must save first.
		if (shell.runs.serving && shell.runs.serving !== run) await shell.caughtUp();
		shell.runs.serve(run); shell.conversation.scope = run?.scope;
		// Submission is durable only after native delivery. Cancelled/queued/stale requests keep their pending answers.
		if (run?.scope.submittedAnswers) {
			await shell.caughtUp();
			try { await shell.receivePlanAnswers(ctx, run); }
			catch (error) { run.close(); view.error(error); }
		}
		// Pi awaits this handler before it calls the model; delivery bookkeeping follows in order instead.
		if (run) shell.behind(async () => { await shell.delivered(ctx, run); sync(ctx); });
		sync(ctx);
	});
	pi.on("message_update", (event) => { if (shell.active) { shell.conversation.update(event.message); shell.changed(); } });
	pi.on("message_end", async (event, ctx) => {
		if (!shell.active || !shell.projectReady(ctx.cwd)) return;
		const input = event.message.role === "user" && shell.runs.serving ? inputs.get(shell.runs.serving) : undefined;
		shell.conversation.end(event.message, input?.id);
		// Pi awaits this handler before tools run; the saved copy follows in order (the live conversation already shows it).
		const run = shell.runs.serving, message = event.message;
		shell.behind(() => shell.captureMessage(ctx.cwd, message, run));
		if (event.message.role === "assistant") {
			for (const part of event.message.content) if (part.type === "toolCall") shell.runs.bind(part.id);
		}
		shell.changed();
	});
	pi.on("tool_execution_start", (event) => { if (shell.active) { shell.conversation.toolStart(event, shell.runs.ownerOf(event.toolCallId)?.home, shell.runs.ownerOf(event.toolCallId)?.scope); shell.changed(); } });
	pi.on("tool_execution_update", (event) => { if (shell.active) { shell.conversation.toolUpdate(event); shell.changed(); } });
	pi.on("tool_execution_end", (event) => {
		const run = shell.runs.ownerOf(event.toolCallId);
		// Keep the latest failed step to explain an interrupted request. A committed ready outline supersedes it at settlement.
		if (run?.purpose === "plan" && run.scope.planId && event.isError)
			run.planningToolError = contentText(event.result?.content ?? []) || (event.toolName === "pair_plan_write" ? "The planning tool did not complete." : `${event.toolName} did not complete.`);
		if (event.toolName === "pair_add_tasks" && run?.append) { run.append.phase = "ended"; run.close(); }
		permissions.release(event.toolCallId);
		if (shell.active) { shell.conversation.toolEnd(event); shell.runs.done(event.toolCallId); shell.changed(); }
	});
	pi.on("context", (event, ctx) => {
		const run = shell.runs.serving, native = nativeChat(run) || !run && !shell.on;
		const messages = event.messages.filter((message) => message.role !== "custom" || message.customType !== CONTRACT && (!native || message.customType !== BRIEF));
		if (!shell.active || !shell.projectReady(ctx.cwd) || !run || native) return { messages };
		// Check my changes carries all it needs in its contract; the session's history would only cost time and tokens.
		if (run.codeCheck && run.purpose === "feedback") { const at = messages.findIndex((message) => message.role === "custom" && message.customType === ENTRY && (message.details as { run?: number } | undefined)?.run === run.id); if (at > 0) messages.splice(0, at); }
		if (run.codeCheck && run.purpose === "feedback") { messages.push({ role: "custom", customType: CONTRACT, display: false, content: brief(run, settingsFor(ctx, run), shell.contextFor(ctx.cwd, run)), timestamp: Date.now() }); return { messages }; }
		const stamp = run.brief?.stamp, kept = stamp !== undefined && messages.some((message) => message.role === "custom" && message.customType === BRIEF && (message.details as { stamp?: number } | undefined)?.stamp === stamp);
		if (kept) return { messages };
		// Never written (no run started for it) or compacted away: the same text goes back right after the request's message, or after the summary.
		if (!run.brief) { shell.claimFacts(run); writeBrief(ctx, run); }
		let at = messages.findLastIndex((message) => message.timestamp === run.entry && (message.role === "user" || message.role === "custom" && message.customType === ENTRY));
		if (at < 0) at = messages.findLastIndex((message) => message.role === "compactionSummary");
		messages.splice(at < 0 ? messages.length : at + 1, 0, { role: "custom", customType: CONTRACT, display: false, content: run.brief!.text, timestamp: run.brief!.stamp });
		return { messages };
	});
	pi.on("tool_call", (event, ctx) => permissions.authorize(event, ctx));
	pi.on("tool_result", async (event, ctx) => {
		if (!shell.active || event.toolName !== "read" || event.isError || !shell.projectReady(ctx.cwd) || !shell.runs.ownerOf(event.toolCallId) || nativeChat(shell.runs.ownerOf(event.toolCallId))) return;
		const target = landing(ctx.cwd, String(event.input.path ?? "")); if (!target) return;
		const root = realpathSync.native(ctx.cwd), path = within(root, target) ? relative(root, target) : target;
		const state = await shell.editor.modified([path]).then((modified) => modified[path], () => undefined);
		const content = state === false ? event.content : [{ type: "text" as const, text: `Pair: ${state ? `${path} has unsaved changes in the editor` : `could not check the editor for unsaved changes to ${path}`}; this is the saved file.` }, ...event.content];
		return { content: await withLineCount(target, content) ?? content };
	});
	pi.on("agent_settled", async (event, ctx) => {
		if (!shell.active || !shell.projectReady(ctx.cwd)) return;
		const generation = shell.generation;
		await shell.caughtUp();
		shell.conversation.settle(); const checking = shell.runs.serving;
		if (checking?.codeCheck) await shell.finishLessonCode(ctx, checking, event.aborted);
		if (!shell.projectReady(ctx.cwd) || shell.generation !== generation) return;
		const done = await shell.settled(ctx, event.aborted);
		if (!shell.projectReady(ctx.cwd) || shell.generation !== generation) return;
		if (done) { if (event.aborted) view.stopped(done.run); else view.replied(done.run); }
		sync(ctx); if (shell.generation === generation && shell.projectReady(ctx.cwd)) shell.next(ctx);
	});
	pi.on("model_select", (event) => { if (shell.active && event.source !== "restore") shell.conversation.event(`Model · ${event.model.provider}/${event.model.id}`); });
	pi.on("session_compact", () => { if (shell.active) shell.conversation.event("Context compacted"); });
}
