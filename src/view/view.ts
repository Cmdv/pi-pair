/** Pair's non-capturing overlay. Pi keeps its prompt; Pair routes navigation and shared cancellation unless a Pi dialog is up. */
import { relative } from "node:path";
import { getSelectListTheme, generateUnifiedPatch, type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Editor, Input, Key, matchesKey, parseKey, type OverlayHandle, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { open as openInEditor, openLocation, diff as showDiff, closeDiff, pairFocus } from "../adapter.ts";
import { approved, answerQuestions, findTask, openQuestions, workable } from "../core/plan.ts";
import * as store from "../core/runtime-store.ts";
import { defaultProfile, type Profile } from "../core/settings.ts";
import type { ProfileTarget } from "./profile.ts";
import { planImpact } from "../runtime.ts";
import { reviewChanges } from "../effects.ts";
import { reviewDiff } from "../diff.ts";
import { ENTRY, type Shell } from "../shell.ts";
import { painter, safeText } from "./paint.ts";
import { frame, atPage } from "./frame.ts";
import { homeOf, pageKey, TALK, type Home, type Place } from "./routing.ts";
import { filterOf, fits, isListModal, PARENT, PLACES, showsItem, listy, workDetail, subjectOf, ownsView, routeOf, type Ask, type Ctx, type Modal, type Nav, type Rect, type State } from "./state.ts";
import { hit, move, scrollbar, hideScrollbars, scrollTo, scrollKey } from "./navigation.ts";
import { choose, formKey, modalOptions } from "./modal.ts";
import { boundChat, boundSelection, chatRows, nativeChatRows, nativeInputFocused, scrollNativeChat, watchLayout, watchPromptMouse } from "./pi-layout.ts";
import { pairTheme } from "./theme.ts";
import { noteAt, selectedNote, visibleNotes, moveNote, scrollNote } from "./notes.ts";
import { pairPrompt, type PromptDock } from "./prompt.ts";
import { invalidateConversation } from "./conversation.ts";
import { focusOf, nextUp, workActions, workBusy, workStatus } from "./work.ts";
import { cardRange } from "./lesson-cards.ts";
import { beginLearning } from "./learn.ts";
import { goalDraft, setupKey, type WorkSetup } from "./work-setup.ts";

export type PairView = ReturnType<typeof createView>;
const TOGGLE = "\x1b[47;7u";
const arrow = (data: string) => matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : matchesKey(data, Key.left) ? "left" : matchesKey(data, Key.right) ? "right" : undefined;
const fresh = (): State => ({ place: "home", visited: {}, sel: {}, open: new Set(), prompt: false, frame: 0, rects: [], navRects: [], scroll: {}, scrollbars: {}, filters: {}, modalSel: 0, listing: {}, unread: new Set(), legend: [] });
export function createView(pi: ExtensionAPI, shell: Shell, sync: (ctx: ExtensionContext) => void, permissions: import("../permissions/index.ts").Permissions, start: (ctx: ExtensionContext) => void) {
	let ctx: ExtensionContext | undefined, tui: TUI | undefined, handle: OverlayHandle | undefined, foreign = false;
	let s = fresh(), last = { w: 100, h: 30 }, unsub: (() => void) | undefined, restoreMouse: (() => void) | undefined, restoreLayout: (() => void) | undefined, timer: ReturnType<typeof setInterval> | undefined;
	let followed: string | undefined, promptBeforeDialog = false, prompt: ReturnType<typeof pairPrompt> | undefined;
	let restoreChat: (() => void) | undefined, theme: ReturnType<typeof pairTheme> | undefined;
	let selection: ReturnType<typeof boundSelection> | undefined;
	let rendered: { key: unknown[]; lines: string[] } | undefined, questionStatus = false, presentedAsk: Ask | undefined;
	const native = () => s.place === "talk" && !!s.nativeChat;
	const composing = () => s.prompt && !s.error && (!s.modal || !!s.pending);
	const rows = () => chatRows(tui!, ctx!.ui.getEditorText(), prompt?.height(), native() && shell.on ? 3 : 0);
	let focusConnection: typeof shell.editor.connection | undefined, reportedNavigation: boolean | undefined, enterAfter = 0;
	const c = (width = last.w): Ctx => ({ redraw, p: painter(ctx!.ui.theme, !s.modal && !s.error), t: ctx!.ui.theme, s, w: width, shell, ctx: ctx!, permissions });
	function redraw() {
		rendered = undefined;
		if (!tui) return;
		// Reveal each new question once, without replacing another interaction or discarding a draft.
		const ask = s.ask;
		if (shell.on && ask && ask !== presentedAsk && !foreign && !nativeInputFocused(tui) && !permissions.count && !s.modal && !s.error && !s.pending && !filterOf(s).typing) {
			presentedAsk = ask;
			// Plan task questions are already visible in their fixed, interactive dock.
			if (!(s.place === "task" && ask.home.key === `task:${s.task}` && ownsView(c()))) {
				s.prompt = false; s.modal = ask; s.modalSel = 0;
				delete s.scroll.modal; delete s.scroll.modalChoice; delete s.scroll.modalTab;
			}
		}
		if (!shell.on || foreign || s.modal || s.error || native()) selection?.reset();
		theme?.refresh(shell.on);
		// Keep the actionable question cue visible without hiding Pi's loader.
		const waiting = shell.on && !foreign && !!s.ask;
		if (waiting !== questionStatus) { questionStatus = waiting; ctx?.ui.setWorkingMessage(waiting ? "? questions · waiting for answers" : undefined); }
		const connection = shell.editor.connection, navigation = shell.on && !s.prompt && !foreign && !s.modal && !s.error && !filterOf(s).typing;
		if (connection !== focusConnection || navigation !== reportedNavigation) {
			focusConnection = connection; reportedNavigation = navigation;
			void connection.then(async (connected) => {
				if (!tui || connection !== focusConnection || navigation !== reportedNavigation || !connected?.capabilities.has("pair_focus") || connected.signal.aborted) return;
				await pairFocus(connected.send, navigation, connected.signal);
			}).catch((error) => { if (tui && connection === focusConnection) ctx?.ui.notify(`Emacs leader unavailable: ${safeText(String(error))}`, "warning"); });
		}
		tui.requestRender();
	}
	function failed(error: unknown) {
		const text = safeText(error instanceof Error ? error.message : String(error));
		if (!shell.on) { try { if (ctx?.hasUI && ctx.mode === "tui") void ctx.ui.select(`Pair error\n\n${text}`, ["Close"]).catch(() => {}); else ctx?.ui.notify(text, "warning"); } catch { /* Retired session. */ } return; }
		s.error = { text: s.error ? `${s.error.text}\n\n${text}` : text, prompt: s.error?.prompt ?? s.prompt, top: 0, end: 0 };
		s.prompt = false; redraw();
	}
	function dismissError() { const error = s.error; s.error = undefined; s.scrollbars.error?.dispose(); delete s.scrollbars.error; s.rects = []; s.navRects = []; if (error) s.prompt = error.prompt; redraw(); }
	function run(action: () => unknown) { const generation = shell.generation; try { const value = action(); if (value instanceof Promise) void value.then(redraw, (error) => { if (generation === shell.generation) failed(error); }); } catch (error) { failed(error); } redraw(); }
	function toPrompt(on: boolean) { s.prompt = on; if (!on) { const pending = s.pending; s.pending = undefined; pending?.cancel?.(); } redraw(); }
	function close(restore = true) {
		const modal = s.modal;
		for (const key of ["modal", "modal:list"]) { s.scrollbars[key]?.dispose(); delete s.scrollbars[key]; }
		if (modal?.kind === "options") { modal.top = s.scroll.modal ?? 0; s.scroll["options:main"] = modal.top; }
		s.modal = undefined; s.modalSel = 0; delete s.scroll.modal; delete s.scroll.modalChoice; delete s.scroll.modalTab;
		if (modal?.kind === "choice") modal.close?.();
		if (restore && modal?.returnOptions) {
			s.modal = modal.returnOptions; s.scroll.modal = modal.returnOptions.top;
			s.modalSel = Math.max(0, modal.returnOptions.controls.findIndex((control) => control.id === s.sel.options));
		} else if (restore && modal?.kind === "options") s.prompt = modal.prompt;
	}
	function go(place: Place, resume = false, preserveScroll = false) {
		selection?.reset();
		if (place === "options") {
			const modal: Extract<Modal, { kind: "options" }> = { kind: "options", controls: [], jumps: [], prompt: s.prompt, top: s.scroll["options:main"] ?? 0 };
			s.sel.options = "profile-scope:0"; askModal(modal); s.scroll.modal = modal.top; toPrompt(false); return;
		}
		if (place === "task" && !s.task) return;
		if (s.place === "notes" && place !== "notes") s.notesReturn = undefined;
		keepCard(); close(false); hideScrollbars(s); s.chatFocus = undefined;
		// New chat visits start at the latest message; returning from notes keeps the reading position.
		// A task's page keeps its conversation in the side lane when wide and the main lane when narrow.
		const chatLanes = place === "talk" ? ["main"] : place === "work" || place === "learn" ? ["main", "side"] : place === "plan" || place === "task" ? ["side"] : [];
		if (!preserveScroll) for (const lane of chatLanes) { delete s.scroll[`${place}:${lane}`]; delete s.scroll[`${place}:${lane}:end`]; delete s.chatMessage?.[`${place}:${lane}`]; }
		if (place === "learn" && !preserveScroll) reopenCard();
		if (place !== "notes") s.noteViewport?.view.setScrollbar("hidden");
		if (place === "task" && !resume) { delete s.scroll["task:main"]; delete s.scroll["task:side"]; delete s.scroll["task:side:fixed"]; s.sel.task = undefined; }
		s.place = place; s.visited[PARENT[place] ?? place] = place; s.came = undefined;
		if ((place === "work" || place === "learn") && s.routes?.work) s.routes.work.panel = place === "learn" ? "learning" : s.workTask || !subjectOf(c())?.onPlan ? "conversation" : "tasks";
		if ((place === "task" || place === "plan") && s.routes?.plan) s.routes.plan.taskId = place === "task" ? s.task : undefined;
		if (place === "talk" && !resume) { delete s.scroll["talk:main"]; s.sel.talk = undefined; }
		followNote(); redraw();
	}
	function openNotes(mode: "open" | "all", id?: string) {
		if (!ownsView(c())) throw new Error("Open this Work in its own session before using its notes.");
		if (s.place !== "notes") {
			const scroll: Record<string, number> = {};
			for (const lane of ["main", "side", "side:fixed"]) {
				const key = scrollKey(c(), lane);
				if (s.scroll[key] !== undefined) scroll[key] = s.scroll[key];
			}
			s.notesReturn = { place: s.place, came: s.came, scroll, chatFocus: s.chatFocus };
		}
		s.notesMode = mode;
		s.noteViewport?.view.setScrollbar("hidden"); s.noteViewport = undefined;
		for (const key of s.open) if (key.startsWith("note:")) s.open.delete(key);
		delete s.scroll["notes:main"]; delete s.scroll["notes:main:end"];
		const notes = visibleNotes(c()), chosen = notes.find((note) => note.id === id) ?? notes[0];
		s.sel.notes = chosen ? `open:${chosen.id}` : undefined; s.noteId = chosen?.id;
		go("notes"); s.reveal = true; toPrompt(false);
	}
	function visit(place: Place) {
		const owner = shell.entry(ctx!.cwd); s.routes ??= {};
		if (place === "plan" && !s.routes.plan && owner?.planId) s.routes.plan = { kind: "plan", planId: owner.planId };
		if ((place === "work" || place === "learn") && !s.routes.work && owner?.kind === "work") setWorkRoute(owner);
		if (place === "learn" && !s.routes.work) return;
		const next = place === "learn" ? "learn" : s.visited[place] ?? place;
		if (next === "notes") openNotes(s.notesMode ?? "open"); else go(next, true);
	}
	function askModal(modal: Modal) {
		if (modal.kind === "ask") { presentedAsk = modal; s.prompt = false; }
		const options = s.modal?.kind === "options" ? s.modal : s.modal?.returnOptions;
		close(false); modal.returnOptions = options; s.modal = modal; s.modalSel = 0; delete s.scroll.modal; redraw();
	}
	const home = () => homeOf(atPage({ s, ctx: ctx!, shell }));
	/** The prompt's border redraws with every keystroke; like a frame, it reads the saved workspace once. */
	const promptDock = (): PromptDock => store.painting(dock);
	function dock(): PromptDock {
		if (s.error) return { label: "Pair error", hint: false };
		if (s.modal?.kind === "work-setup" && !s.pending) return { label: "Work setup", hint: false };
		const busy = !!shell.runs.serving?.open || shell.runs.pending.length > 0 || !ctx!.isIdle(), text = ctx!.ui.getEditorText();
		const at = atPage({ s, ctx: ctx!, shell }), target = homeOf(at);
		const destination = target.card && at.card ? `${at.card.label}` : target.key !== "talk" && at.task ? `Task ${at.task.id}` : target.place === "learn" ? "Learning" : PLACES.find(([place]) => place === target.place)?.[1] ?? "Chat";
		const command = !s.pending?.literal && text.trimStart().startsWith("/"), label = command ? "Run command" : s.pending?.label ?? (target.card ? busy || shell.queue.length ? "Queue a question about" : "Ask about" : `${busy || shell.queue.length ? "Queue" : "Send"} to`);
		const status = permissions.count ? `⚠ asking${permissions.count > 1 ? ` (${permissions.count})` : ""}` : s.ask ? "? questions" : busy ? "working" : workStatus(c());
		return { label, destination: command || s.pending ? undefined : `${destination}${shell.queue.length ? ` (${shell.queue.length} queued)` : ""}`, status, hint: s.prompt || !s.modal && !filterOf(s).typing };
	}
	/** Typing on a narrow Learning page shows the conversation it was sent to; Show cards goes back. */
	function sent(target: Home, typed = false) {
		if (!shell.on) return;
		if (typed && target.place === "learn" && s.place === "learn") s.learnChat = true;
		if (target.key === "talk" && s.place !== "talk") { const from = s.place; go("talk"); s.came = from; }
		redraw();
	}
	function dispatch(text: string, target = home(), purpose?: Parameters<Shell["dispatch"]>[3], scope?: Parameters<Shell["dispatch"]>[4], label?: string) {
		shell.dispatch(ctx!, text, target, purpose, scope, label); sent(target);
	}
	function ready() {
		s.workTask = undefined; s.listing.work = false; go("work"); toPrompt(false); enterAfter = Date.now() + 500;
		const next = nextUp(c()); s.sel.work = next ? `next:${next.action}` : undefined; // Enter does the next thing once the guard passes.
	}
	/** Opening the task list starts on its topmost box; coming Back from a task lands on that task's card. */
	function workOverview(back = false) {
		s.workTask = undefined; s.sel.work = back && shell.selection ? `work-task:${shell.selection}` : undefined;
		go("work"); s.reveal = true; toPrompt(false);
	}
	async function openWorkTask(id: string) {
		if (!ownsView(c())) throw new Error("Open this Work in its own session before selecting its working context.");
		const cwd = ctx!.cwd, entry = shell.entry(cwd);
		if (entry?.kind !== "work" || !entry.onPlan || !findTask(shell.load(cwd), id)) throw new Error("Choose an existing task in linked Work first.");
		await shell.selectTask(ctx!, id); setWorkRoute(store.entryOf(cwd, entry.id)!); s.workTask = true; s.sel.work = s.sel.learn = undefined; s.lesson = undefined;
		s.listing.work = s.listing.learn = false;
		// Learning Work opens its tasks in Learning, so prompts teach. Selection is passive, never Start or Continue.
		go(store.workRecord(cwd, entry.id).profile.learning.enabled && focusOf(c(), id)?.focus !== "build" ? "learn" : "work"); toPrompt(false);
	}
	function setupWork(entry?: store.Entry, linkedPlan?: store.Entry) {
		const owner = shell.subject, generation = shell.generation, before = { place: s.place, prompt: s.prompt }, cwd = ctx!.cwd;
		const saved = entry ? store.workRecord(cwd, entry.id) : undefined, initialPlan = linkedPlan ?? (saved?.planId ? store.entryOf(cwd, saved.planId) : undefined);
		const name = new Input(), intent = new Input();
		name.setValue(saved?.title ?? linkedPlan?.title.slice(0, store.MAX_WORK_TITLE).replace(/[\uD800-\uDBFF]$/, "") ?? ""); intent.setValue(saved?.intent ?? "");
		const plans = store.entries(cwd).filter((item) => item.kind === "plan" && item.open && workable(store.loadPlan(cwd, item.id)));
		const revisions = new Map([...plans, ...(initialPlan ? [initialPlan] : [])].map((plan) => [plan.id, store.planRecord(cwd, plan.id).revision]));
		const currentSession = () => { if (ctx!.cwd !== cwd || shell.generation !== generation || shell.subject !== owner || !shell.active) throw new Error("The session changed. Reopen setup in the current session."); };
		const modal: WorkSetup = { kind: "work-setup", step: saved || linkedPlan ? "profile" : "details", editing: !!saved, fromPlan: !!linkedPlan, name, intent,
			mode: initialPlan ? "plan" : saved ? "none" : undefined, plan: initialPlan, plans,
			profile: structuredClone(saved?.profile ?? store.snapshot(cwd)?.defaults.profile ?? defaultProfile()), goals: (saved?.learningGoals ?? []).map(goalDraft),
			error: "", committed: false, controls: [], rects: [],
			validate(_name, plan) {
				currentSession();
				if (saved && store.workRecord(cwd, saved.id).revision !== saved.revision) throw new Error("This Work changed; reopen its options before saving.");
				if (!saved && plan) {
					const current = store.planRecord(cwd, plan.id);
					if (current.revision !== revisions.get(plan.id)) throw new Error("The chosen Plan changed. Reopen setup and review its current context.");
					if (current.closed || !workable(store.loadPlan(cwd, plan.id))) throw new Error("Choose an open Plan with every task approved before creating linked Work.");
				}
			},
			selectPlan(plan) { revisions.set(plan.id, store.planRecord(cwd, plan.id).revision); },
			async done(draft, plan) {
				if (saved) {
					await shell.runtime(cwd).controlWork({ workId: saved.id, revision: saved.revision }, { title: draft.title, intent: draft.intent, profile: draft.profile, learningGoals: draft.learningGoals }, currentSession);
					if (shell.generation !== generation) return;
					close(); go(before.place); toPrompt(before.prompt); sync(ctx!); return;
				}
				const idle = () => { currentSession(); if (!ctx!.isIdle() || shell.runs.serving?.open || shell.runs.pending.length || shell.queue.length || shell.checking) throw new Error("Finish or stop the model and queued requests before creating another Work."); };
				const created = await store.createWork(cwd, draft.title, { intent: draft.intent, profile: draft.profile, learningGoals: draft.learningGoals, ...(plan ? { plan: { planId: plan.id, revision: revisions.get(plan.id)! } } : {}) }, idle);
				if (shell.generation !== generation) return;
				close();
				if (owner && owner !== created.id) { toPrompt(false); session(created.id, false, false, true); return; }
				startItem(created, "work"); ready();
			},
			cancel() { close(); toPrompt(before.prompt); },
		};
		askModal(modal); toPrompt(false);
	}
	function setWorkRoute(item: store.Entry) {
		const record = store.workRecord(ctx!.cwd, item.id);
		(s.routes ??= {}).work = { kind: "work", workId: record.id, contextId: record.selectedContextId, panel: record.planId ? "tasks" : "conversation" };
	}
	function startItem(item: store.Entry, from?: Place) {
		shell.select(ctx!, item.id); s.workTask = undefined; s.listing = {}; s.visited = {}; s.sel = {}; s.scroll = {}; s.routes = {};
		if (item.kind === "work") setWorkRoute(item); else s.routes.plan = { kind: "plan", planId: item.id };
		go(from && fits(from, item) ? from : item.kind === "work" ? "work" : "plan"); sync(ctx!);
	}
	function session(id: string, last = false, start = false, ready = false, view?: "plan") { pi.sendUserMessage(`/pair:start --session ${JSON.stringify({ id, last, start, ready, view })}`, { expandPromptTemplates: true }); }
	function offerClosePlan(chosen?: string) {
		const cwd = ctx!.cwd, generation = shell.generation, state = store.snapshot(cwd), subject = shell.subject;
		const planId = chosen ?? (subject && (state?.plans[subject] ? subject : state?.works[subject]?.planId)), plan = planId && state?.plans[planId];
		if (!plan || plan.closed) return;
		const impact = planImpact(state!, plan.id), unfinished = plan.tasks.filter((task) => !task.done), siblings = Object.values(state!.works).filter((work) => work.planId === plan.id && work.id !== subject && work.status !== "closed");
		askModal({ kind: "choice", title: "Close Plan separately?", text: `Finishing delivery or a learning path does not close this Plan.\nUnfinished canonical tasks: ${unfinished.map((task) => `${task.id}: ${task.name}`).join(", ") || "none"}.\nOpen linked siblings: ${siblings.map((work) => `${work.title} (${work.status})`).join(", ") || "none"}.\nClosing changes only the Plan. Work status and learning evidence remain unchanged; further implementation requires explicitly reopening it.`, options: [["Keep Plan open", () => {}], ["Close Plan", async () => {
			if (ctx!.cwd !== cwd || generation !== shell.generation) throw new Error("Session changed during confirmation; ask again.");
			await shell.runtime(cwd).closePlan({ planId: plan.id, revision: plan.revision }, true, impact);
		}]] });
	}
	shell.offerClosePlan = () => offerClosePlan();
	function deleteItem(item: store.Entry) {
		const cwd = ctx!.cwd, generation = shell.generation, revision = item.kind === "plan" ? store.planRecord(cwd, item.id).revision : store.workRecord(cwd, item.id).revision;
		const idle = () => {
			if (!ctx!.isIdle() || shell.runs.serving?.open || shell.runs.pending.length || shell.queue.length || shell.checking) throw new Error("Finish or stop the model and queued requests before deleting an item.");
		};
		idle();
		askModal({ kind: "choice", title: `Delete ${store.displayTitle(item)}?`,
			text: item.kind === "plan" ? "Delete this canonical Plan only. Deletion is blocked while ANY Work remains linked; detach each explicitly first. Source files, native Pi conversations, detached historical evidence and global memory are kept." : "Delete only this Work and its own local history, notes and evidence. The Plan and sibling Work are not changed. Source files, native Pi conversations and global memory are kept. This cannot be undone.",
			options: [["Cancel", () => {}], [`Delete ${item.kind}`, async () => {
				if (ctx!.cwd !== cwd || shell.generation !== generation) throw new Error("The session changed. Choose the item again before deleting it.");
				idle();
				if (!store.entryOf(cwd, item.id)) throw new Error("This item is no longer here.");
				const runtime = shell.runtime(cwd);
				if (item.kind === "plan") await runtime.deletePlan({ planId: item.id, revision });
				else await runtime.deleteWork({ workId: item.id, revision });
				if (shell.subject !== item.id) return;
				shell.generation++; shell.subject = shell.selection = undefined;
				shell.runs.clear(); shell.ledger.clear(); shell.returned = undefined; shell.nextInput = undefined;
				shell.persist();
				s.task = s.noteId = undefined; s.visited = {}; s.sel = {}; s.listing = {}; s.open.clear();
				s.noteViewport?.view.setScrollbar("hidden"); s.noteViewport = undefined;
				go("home"); sync(ctx!);
			}]] });
	}
	/** Browse only. Selecting a row never replaces the session's owner, context or draft. */
	function pick(item: store.Entry, _from?: Place) {
		const latest = store.entryOf(ctx!.cwd, item.id);
		if (!latest || latest.kind !== item.kind) throw new Error("This item is no longer here.");
		close(); s.routes ??= {}; s.workTask = undefined;
		const place = latest.kind === "plan" ? "plan" : "work";
		if (latest.kind === "plan") { s.routes.plan = { kind: "plan", planId: latest.id }; s.task = undefined; }
		else setWorkRoute(latest);
		s.listing[place] = false; s.sel[place] = undefined; go(place, true, true); toPrompt(false);
	}
	function openItem(item: store.Entry) {
		const latest = store.entryOf(ctx!.cwd, item.id);
		if (!latest) throw new Error("This item is no longer here.");
		if (workBusy(c())) throw new Error("Finish or stop the model and queued requests before opening another session.");
		if (!shell.subject || shell.subject === latest.id) { startItem(latest); toPrompt(false); }
		else session(latest.id, false, false, latest.kind === "work");
	}
	function newPlan() {
		if (!tui || !ctx) return;
		const theme = ctx.ui.theme, goal = new Editor(tui, { borderColor: (text) => theme.fg("accent", text), selectList: getSelectListTheme() }, { paddingX: 0 });
		askModal({ kind: "form", name: new Input({ placeholder: "a short name" }), goal, field: 0, error: "", done: async (name, text) => {
			const item = await store.createPlan(ctx!.cwd, name, text); close();
			if (shell.subject) return askModal({ kind: "choice", title: name, text: `This session is on ${shell.entry(ctx!.cwd)?.title}. The new plan waits in the Library.`, options: [["Open it in a new session", () => session(item.id, false, true)], ["Stay here", () => {}]] });
			startItem(item, "plan"); // Creation does not send a model request.
		} });
	}
	function newWork() { setupWork(); }

	async function answer(ids?: string[]) {
		if (!ownsView(c()) || !s.task || !shell.subject || shell.entry(ctx!.cwd)?.kind !== "plan") return;
		const subject = shell.subject, task = findTask(shell.load(ctx!.cwd), s.task)!;
		if (task.done) return;
		const questions = openQuestions(task).filter((q) => !ids || ids.includes(q.id));
		askModal({ kind: "ask", title: "The model asks", home: home(), questions: questions.map((q) => ({ label: q.id, question: q.q, options: q.options })), tab: 0, answers: questions.map(() => null), done: async (answers) => {
			const changed = Object.fromEntries(questions.flatMap((q, i) => answers[i] ? [[q.id, answers[i]!.answer]] : []));
			await shell.changePlan(ctx!, (plan) => answerQuestions(plan, task.id, changed), subject);
			const current = findTask(shell.load(ctx!.cwd, subject), task.id)!;
			if (openQuestions(current).length) return;
			dispatch("Fold the recorded answers into this task's text. Save only what changed and any remaining questions.", { key: `task:${task.id}`, label: `Task ${task.id} · ${task.name}`, place: "task" }, "plan", { subject, task: task.id, step: "discuss" }, "Answered the task's questions");
		} });
	}
	function approve() {
		if (!ownsView(c()) || shell.entry(ctx!.cwd)?.kind !== "plan") return;
		const task = findTask(shell.load(ctx!.cwd), s.task ?? "");
		if (task?.done) return;
		if (!task || openQuestions(task).length || !task.text.trim()) throw new Error("Draft the task and answer its questions before approving it.");
		s.open.delete(`brief:${task.id}`);
		dispatch("The user approved the task's text. Build its implementation brief from the recorded answers, saved research and conversation; preserve useful findings so implementation does not repeat the research.", home(), "plan", { subject: shell.subject, task: task.id, step: "approve", approvalRevision: shell.load(ctx!.cwd).revision }, "Approved · write the brief");
	}
	async function review() {
		const task = shell.selectedTask(ctx!.cwd), kept = shell.ledger.get(shell.taskKey(task?.id));
		if (!kept) throw new Error("No changes are recorded in this session. Check progress inspects the current code.");
		const evidence = reviewChanges(kept.slices), diff = reviewDiff(ctx!.cwd, kept.slices.at(-1)!.request, task ? `${task.id}: ${task.name}` : null, kept.slices.at(-1)!.partial ?? false, evidence, kept.why);
		const connected = await shell.editor.connection;
		let editorPreview = false;
		if (connected?.capabilities.has("diff")) {
			try { await showDiff(connected.send, diff, connected.signal); editorPreview = true; }
			catch (error) { ctx!.ui.notify(`Editor preview unavailable; review the proposed diff in Pi instead. ${String(error)}`, "warning"); }
		}
		askModal({ kind: "choice", title: "Review changes", text: [editorPreview ? "Review the diff in your editor." : "", ...diff.files.map((file) => `${file.path}${file.why ? ` · ${file.why}` : ""}${file.changedSince ? " · changed since" : ""}${file.unavailable ? ` · ${file.unavailable}` : ""}`)].filter(Boolean).join("\n"),
			diff: editorPreview ? undefined : diff.files.filter((file) => !file.unavailable).map((file) => generateUnifiedPatch(file.path, file.before ?? "", file.after ?? "")).join("\n"),
			options: [...workActions(c()).filter((action) => ["Mark task complete", "Close work", "Continue"].includes(action)).map((action): [string, () => unknown] => [action, () => work(action)]), ["Close", () => {}]],
			close: () => { if (editorPreview && connected) void closeDiff(connected.send, diff.id, connected.signal).catch((error) => { if (shell.active && !connected.signal.aborted) failed(error); }); } });
	}
	async function work(action: string) {
		const visible = subjectOf(c());
		if (!visible) throw new Error("This item is no longer here.");
		if (["View plan", "View task plan"].includes(action)) {
			if (!visible.planId) throw new Error("This Work has no live Plan link.");
			pick(store.entryOf(ctx!.cwd, visible.planId)!); if (action === "View task plan") { s.task = shell.selection; go("task"); } return;
		}
		if (visible.kind === "plan") {
			const plan = store.planRecord(ctx!.cwd, visible.id);
			if (action === "Start work" || action === "Start another work item") return setupWork(undefined, visible);
			if (action === "Delete plan") return deleteItem(visible);
			if (action === "Close plan") return offerClosePlan(plan.id);
			if (action === "Reopen plan") return shell.runtime(ctx!.cwd).closePlan({ planId: plan.id, revision: plan.revision }, false);
			if (action === "Show plan file") { const connected = await shell.editor.require("open"); return openInEditor(connected.send, relative(ctx!.cwd, store.planMarkdown(ctx!.cwd, plan.id)), connected.signal); }
		}
		if (action === "Delete work") return deleteItem(visible);
		if (!ownsView(c())) throw new Error("Open this item in its own session before working on it.");
		const entry = shell.entry(ctx!.cwd);
		const task = entry?.onPlan ? shell.selectedTask(ctx!.cwd) : undefined;
		if (action === "Write first prompt") { go("work"); toPrompt(true); return; }
		if (action === "Back") return back();
		if (!entry) throw new Error("Choose a plan or start a work first.");
		if (["Close work", "Reopen work", "Finish work", "Pause work", "Resume work", "Detach plan", "Mark task complete", "Reopen task"].includes(action) && workBusy(c())) throw new Error("Finish or stop the model before changing the work's state.");
		if (action === "Choose task") return workOverview();
		if (["Work out my route", "Ask again", "Update route"].includes(action)) {
			if (!entry?.open) throw new Error("This Work is not open. Resume or reopen it from Manage… first.");
			s.routeFocus = undefined;
			return shell.dispatch(ctx!, "Work out my learning route for this Work: ask me a few questions, then propose goals and, for each task, whether I learn by writing it or it is built for me.", { key: "route", place: "work", label: "Learning route" }, "guide", { subject: entry.id, route: true }, action);
		}
		if (action === "Accept route" || action === "Skip route") {
			const record = store.workRecord(ctx!.cwd, entry!.id);
			await shell.runtime(ctx!.cwd).settleRoute({ workId: record.id, revision: record.revision }, action === "Skip route" ? { status: "skipped" } : { status: "accepted", focus: s.routeFocus ?? {} });
			s.routeFocus = undefined; shell.changed(); return;
		}
		if (action === "Start task" || action === "Start learning" || action === "Continue task") {
			// From the overview this is the Next card's task; on a task's page it is that task (it may have been skipped ahead to).
			const onTask = s.place === "learn" || s.place === "work" && !!s.workTask, next = onTask ? undefined : nextUp(c());
			if (!onTask && !next) throw new Error("Every task is done; reopen one to keep going.");
			if (!entry.open) throw new Error("This Work is not open. Resume or reopen it from Manage… first.");
			if (next) await openWorkTask(next.task.id);
			if (action === "Continue task") return;
			if (action === "Start learning") { visit("learn"); beginLearning(c(), action); redraw(); return; }
			const chosen = entry.onPlan ? shell.selectedTask(ctx!.cwd) : undefined; go("work");
			return dispatch(chosen ? `Start task ${chosen.id}: ${chosen.name}.` : "Start the work.", { key: "work", label: `Work · ${store.displayTitle(entry)}`, place: "work" }, undefined, { subject: entry.id, task: chosen?.id });
		}
		if (action === "Show plan file") {
			const connected = await shell.editor.require("open"); return openInEditor(connected.send, relative(ctx!.cwd, store.planMarkdown(ctx!.cwd, entry.id)), connected.signal);
		}
		if (action === "Delete plan") { const plan = store.planRecord(ctx!.cwd, entry.id); return deleteItem(store.entryOf(ctx!.cwd, plan.id)!); }
		if (action === "Start work") { const plan = store.planRecord(ctx!.cwd, entry.id); return setupWork(undefined, store.entryOf(ctx!.cwd, plan.id)); }
		if (action === "Close plan") return offerClosePlan();
		if (action === "Reopen plan") { const plan = store.planRecord(ctx!.cwd, entry.id); await shell.runtime(ctx!.cwd).closePlan({ planId: plan.id, revision: plan.revision }, false); return; }
		if (["Close work", "Reopen work", "Finish work", "Pause work", "Resume work"].includes(action)) {
			const record = store.workRecord(ctx!.cwd, entry.id), status = action === "Close work" ? "closed" : action === "Finish work" ? "finished" : action === "Pause work" ? "paused" : "open";
			await shell.runtime(ctx!.cwd).controlWork({ workId: record.id, revision: record.revision }, { status });
			if (status === "finished") offerClosePlan(); return;
		}
		if (action === "Detach plan") {
			const record = store.workRecord(ctx!.cwd, entry.id), plan = store.planRecord(ctx!.cwd, entry.id), generation = shell.generation;
			return askModal({ kind: "choice", title: "Detach Plan?", text: "Only this Work is detached. Historical task titles, progress, paths, notes and evidence remain owned here; implementation participation is cleared. The Plan and siblings are unchanged.", options: [["Cancel", () => {}], ["Detach this Work", async () => { if (generation !== shell.generation) throw new Error("Session changed; ask again."); await shell.runtime(ctx!.cwd).detach({ workId: record.id, revision: record.revision }, { planId: plan.id, revision: plan.revision }); shell.selection = undefined; shell.persist(); }]] });
		}
		if (action === "View plan") { s.listing.plan = false; return go("plan"); }
		if (action === "View task plan") { s.listing.plan = false; s.task = task?.id; return go("task"); }
		if (action === "Mark task complete" || action === "Reopen task") { if (!task) return; const plan = store.planRecord(ctx!.cwd, entry.id); await shell.runtime(ctx!.cwd).acceptTask({ planId: plan.id, revision: plan.revision }, task.id, action === "Mark task complete"); workOverview(); return; }
		if (action === "Review changes" || action === "View changes") return review();
		if (action === "Check my changes") return shell.checkNotes(ctx!);
		const target: Home = { key: "work", label: `Work · ${store.displayTitle(entry)}`, place: "work" };
		if (action === "Check progress") return dispatch("Inspect the current code against the task. Report progress without changing anything.", target, "progress", { subject: entry.id, task: task?.id }, "Check progress");
		if (!entry.open) throw new Error("This subject is closed. Reopen it before starting work.");
		if (entry.onPlan && entry.kind === "plan" && !workable(shell.load(ctx!.cwd))) throw new Error("Approve every task before creating linked Work.");
		if (entry.kind === "plan") return setupWork(undefined, entry);
		if (task?.done) throw new Error("Reopen the task before continuing it.");
		go("work");
		dispatch(`${action === "Start" || action === "Start work" ? "Start" : "Continue"}${task ? ` task ${task.id}: ${task.name}` : " the work"}.`, target, undefined, { subject: entry.id, task: task?.id });
	}
	async function note(action: string, id?: string) {
		id ??= selectedNote(c())?.id;
		if (!id) throw new Error("Choose a note first.");
		const selected = shell.work(ctx!.cwd).notes[id];
		if (!selected) throw new Error("The note is no longer here.");
		if (action === "Edit file") {
			const state = s, generation = shell.generation, connected = await shell.editor.require("open_location");
			if (s !== state || shell.generation !== generation) return;
			await openLocation(connected.send, { path: selected.path, start_line: selected.start_line, end_line: selected.end_line }, connected.signal);
			return;
		}
		if (action === "Toggle") {
			const opening = !s.open.has(`note:${id}`);
			for (const key of s.open) if (key.startsWith("note:")) s.open.delete(key);
			if (opening) s.open.add(`note:${id}`);
			s.noteViewport?.view.setScrollbar("hidden"); s.noteViewport = undefined;
			s.sel.notes = `open:${id}`; s.noteId = id; s.reveal = true; return;
		}
		if (action === "History") {
			const key = `note-history:${id}`; if (!s.open.delete(key)) s.open.add(key);
			s.noteViewport?.view.scrollTo(0); return;
		}
		if (action === "Done" || action === "Reopen") return shell.markDone(ctx!, id, action === "Done", new AbortController().signal);
		if (action === "Dismiss") return shell.dismissNote(ctx!, id, new AbortController().signal);
		if (action === "Check my changes") return shell.checkNotes(ctx!, [id]);
		if (action === "Reply") {
			const subject = shell.subject!, title = store.displayTitle(shell.entry(ctx!.cwd)!), scope = { subject, task: selected.task, note: id };
			const channel = s.place === "learn" ? "learn" : "work";
			return nav.type(`Reply · ${noteAt(selected)}`, (text) => dispatch(text, { key: channel, label: `${channel === "work" ? "Work" : "Learn"} · ${title}`, place: channel }, "guide", scope));
		}
		openNotes("all", id);
	}
	/** A card reopens where it was left, unless Pair's width changed since; a narrow card showing only its conversation has no reading place to keep. */
	function keepCard() {
		const card = s.place === "learn" ? s.lesson?.card : undefined;
		if (card && !s.rects.some((rect) => rect.id === "chat:main")) (s.cardScroll ??= {})[card] = { top: s.scroll["learn:main"] ?? 0, w: last.w };
	}
	function reopenCard() { const kept = s.lesson?.card ? s.cardScroll?.[s.lesson.card] : undefined; if (kept?.w === last.w) s.scroll["learn:main"] = kept.top; }
	/** Learning opens one level at a time: path → step → card. Each level starts on its topmost box, its conversation hidden or at its end. */
	function openLesson(step?: string, card?: string) {
		const task = shell.selectedTask(ctx!.cwd)?.id;
		keepCard(); s.lesson = step ? { task, step, ...(card ? { card } : {}) } : undefined;
		s.sel.learn = undefined; s.chatFocus = undefined; s.reveal = false;
		for (const lane of ["main", "side"]) { delete s.scroll[`learn:${lane}`]; delete s.scroll[`learn:${lane}:end`]; delete s.chatMessage?.[`learn:${lane}`]; }
		reopenCard();
		if (s.place !== "learn") go("learn"); else redraw();
	}
	const nav: Nav = {
		go, visit, back, notes: openNotes, lesson: openLesson, type(label, submit) { s.pending = { label, submit }; toPrompt(true); }, filter() { filterOf(s).typing = true; }, error: failed,
		toggle(id) { if (!s.open.delete(id)) s.open.add(id); }, modal: askModal, close, pick, openItem, newPlan, newWork,
		editWork() { const entry = subjectOf(c()); if (!ownsView(c())) throw new Error("Open the owning Work before editing its profile."); if (entry?.kind === "work") setupWork(entry); },
		answer(ids) { run(() => answer(ids)); }, approve() { run(approve); }, work(action) { run(() => work(action)); }, workTask(id) { run(() => openWorkTask(id)); }, note(action, id) { run(() => note(action, id)); },
		profile(profile: Profile, target: ProfileTarget) {
			const cwd = ctx!.cwd, generation = shell.generation, owner = shell.subject;
			const current = () => { if (ctx!.cwd !== cwd || generation !== shell.generation || shell.subject !== owner || !shell.active) throw new Error("The session changed; reopen Options before saving."); };
			run(async () => {
				if (target.kind === "work") {
					if (target.workId !== owner) throw new Error("Choose the owning Work before editing its profile.");
					await shell.runtime(cwd).controlWork({ workId: target.workId, revision: target.revision }, { profile }, current);
				} else await shell.runtime(cwd).guard(current, (storage) => storage.updateDefaults(target.revision, profile));
				sync(ctx!); redraw();
			});
		},
	};
	function back(): boolean {
		if (s.modal) { const modal = s.modal; if (modal.kind === "work-setup") { modal.cancel(); return true; } close(); if (modal.kind === "ask") modal.cancel?.(); return true; }
		const filter = filterOf(s);
		if (filter.typing || listy(c()) && filter.query) { filter.query = ""; filter.typing = false; return true; }
		if (s.place === "notes" && s.notesReturn) {
			const from = s.notesReturn;
			go(from.place, true, true);
			for (const [key, top] of Object.entries(from.scroll)) {
				s.scroll[key] = top;
				// Do not follow replies that arrived while the note was open on this first frame back.
				s.scroll[`${key}:end`] = -1;
			}
			s.came = from.came; s.chatFocus = from.chatFocus; s.reveal = false; s.userScroll = false;
			return true;
		}
		if (s.place === "talk" && s.came) { const from = s.came; go(from, true); return true; }
		if (s.place === "learn" && s.lesson?.step && ownsView(c())) {
			const { step, card } = s.lesson; openLesson(card ? step : undefined); s.sel.learn = card ? `card:${card}` : `lstep:${step}`; return true;
		}
		if ((s.place === "work" && s.workTask || s.place === "learn" && subjectOf(c())?.onPlan) && showsItem(c()) && ownsView(c())) { workOverview(true); return true; }
		if (PARENT[s.place]) { go(PARENT[s.place]!); return true; }
		if (ctx && showsItem(c())) { const item = subjectOf(c()); s.listing[s.place] = true; s.sel[s.place] = item?.id; s.reveal = true; return true; }
		return false;
	}
	function listScroll(by: number) {
		const m = s.modal;
		if (!isListModal(m)) return;
		const count = modalOptions(m).length, before = m.top;
		m.top = Math.max(0, Math.min(m.top + by, count - m.rows)); s.modalSel = Math.max(m.top, Math.min(s.modalSel, m.top + m.rows - 1, count - 1));
		if (m.top !== before) scrollbar(c(), "modal:list").activity();
	}
	function focusMessage(rect: Rect, reveal = false) {
		s.chatFocus = rect.lane ?? "main";
		(s.chatMessage ??= {})[scrollKey(c(), s.chatFocus)] = rect.id;
		s.reveal = reveal;
	}
	/** Message focus never enters the footer or replaces the remembered task control. */
	function chatKey(data: string, dir: ReturnType<typeof arrow>): boolean {
		const chats = s.navRects.filter((rect) => rect.chat), side = chats.find((rect) => rect.lane === "side");
		const chosen = s.navRects.find((rect) => !rect.chat && rect.id === s.sel[s.place]);
		if (dir === "right" && side) {
			if (s.chatFocus !== "side") {
				const before = s.sel[s.place];
				if (!s.chatFocus) {
					move(s, "right");
					const next = s.navRects.find((rect) => !rect.chat && rect.id === s.sel[s.place]);
					// Keep moving within a main-lane card row before crossing into chat.
					if (next && !next.lane && next.id !== before && next.x > (chosen?.x ?? -1)) return true;
				}
				s.sel[s.place] = before; s.chatFocus = "side"; s.reveal = false;
			}
			return true;
		}
		if (dir === "left" && s.chatFocus === "side") {
			s.chatFocus = chats.some((rect) => !rect.lane) ? "main" : undefined;
			if (!s.chatFocus && chosen?.lane === "side") move(s, "left");
			s.reveal = true; return true;
		}
		const active = chats.find((rect) => (rect.lane ?? "main") === s.chatFocus);
		if (!active) return false;
		s.chatFocus = active.lane ?? "main";
		const key = scrollKey(c(), s.chatFocus);
		if (dir === "up" || dir === "down") {
			const messages = s.navRects.filter((rect) => rect.message && (rect.lane ?? "main") === s.chatFocus);
			const at = messages.findIndex((rect) => rect.id === s.chatMessage?.[key]), current = messages[at];
			const visible = messages.filter((rect) => rect.y < active.y + active.h && rect.y + rect.h > active.y);
			if (current && visible.includes(current) && (dir === "up" ? current.y < active.y : current.y + current.h > active.y + active.h)) {
				// Read through a large block before moving focus beyond its edge.
				scrollTo(c(), key, (s.scroll[key] ?? 0) + (dir === "up" ? -1 : 1));
				return true;
			}
			// After wheel/page scrolling, start from what is visible, not an old offscreen selection.
			const next = !current || !visible.includes(current) ? (dir === "up" ? visible.at(-1) : visible[0]) ?? current ?? messages.at(-1)
				: messages[Math.max(0, Math.min(messages.length - 1, at + (dir === "up" ? -1 : 1)))];
			if (next) focusMessage(next, true);
		} else if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
			const by = (matchesKey(data, Key.pageUp) ? -1 : 1) * Math.max(1, active.h - 1);
			scrollTo(c(), key, (s.scroll[key] ?? 0) + by);
		}
		return true;
	}
	function activate(rect: Rect | undefined, expand = false) {
		if (!rect) return;
		if (rect.region === "modal") return choose(s, nav, Number(rect.id.slice(4)));
		if (rect.region === "place") return rect.act?.();
		if (rect.chat) {
			s.chatFocus = rect.lane ?? "main"; s.reveal = false;
			const visible = s.rects.filter((r) => r.message && (r.lane ?? "main") === s.chatFocus);
			const message = visible.find((r) => r.id === s.chatMessage?.[scrollKey(c(), s.chatFocus!)]) ?? visible.at(-1);
			if (message) focusMessage(message);
			return;
		}
		if (rect.message) focusMessage(rect);
		else if (!rect.mouseOnly) { s.chatFocus = undefined; s.sel[s.place] = rect.id; s.reveal = true; }
		return expand ? rect.expand?.() : rect.act?.();
	}
	function input(data: string): boolean {
		if (!ctx || !tui) return false;
		const selectedBefore = s.sel[s.place]; frame(c(), nav, last.h);
		// A refresh may move focus off a removed/filtered row, but that is not activation of its replacement.
		if (!s.modal && !filterOf(s).typing && selectedBefore && selectedBefore !== s.sel[s.place] && (matchesKey(data, Key.enter) || matchesKey(data, Key.tab))) { redraw(); return true; }
		const dir = arrow(data), filter = filterOf(s), modal = s.modal;
		s.userScroll = !!dir || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown);
		if (s.error) { if (matchesKey(data, Key.escape) || matchesKey(data, Key.enter)) dismissError(); else if (dir === "left" || dir === "right") scrollError((dir === "left" ? -1 : 1) * Math.max(1, last.h - 4)); redraw(); return true; }
		if (modal?.kind === "work-setup") run(() => setupKey(s, data));
		else if (modal?.kind === "options") {
			if (matchesKey(data, Key.escape) || data === "b" || data === "o") close();
			else if (dir) move({ ...s, place: "options", navRects: modal.controls }, dir);
			else if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) {
				const n = modal.controls.length, by = matchesKey(data, "shift+tab") ? -1 : 1;
				if (n) { s.modalSel = (s.modalSel + by + n) % n; s.sel.options = modal.controls[s.modalSel].id; }
			} else if (matchesKey(data, Key.enter) || data === " ") run(() => choose(s, nav, s.modalSel));
			else if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) scrollTo(c(), "modal", (s.scroll.modal ?? 0) + (matchesKey(data, Key.pageUp) ? -1 : 1) * Math.max(1, last.h - 6));
			else if (/^[1-4]$/.test(data)) run(() => modal.jumps.find((rect) => rect.key === data)?.act?.());
			else { const i = modal.controls.findIndex((rect) => rect.key === data); if (i >= 0) run(() => choose(s, nav, i)); }
			if (s.modal === modal) s.modalSel = Math.max(0, modal.controls.findIndex((control) => control.id === s.sel.options));
		}
		else if (modal?.kind === "form") formKey(s, nav, data);
		else if (isListModal(modal)) {
			if (modal.filter.typing) filterKey(modal.filter, data);
			else if (matchesKey(data, Key.escape) || data === "b") { if (modal.filter.query) modal.filter.query = ""; else close(); }
			else if (data === "f") modal.filter.typing = true;
			else if (dir) { const n = modalOptions(modal).length; if (n) s.modalSel = dir === "up" || dir === "down" ? (s.modalSel + (dir === "up" ? n - 1 : 1)) % n : Math.max(0, Math.min(n - 1, s.modalSel + (dir === "left" ? -1 : 1) * modal.rows)); }
			else if (matchesKey(data, Key.enter)) run(() => choose(s, nav, s.modalSel));
		} else if (matchesKey(data, Key.escape)) back();
		else if (filter.typing && !modal) filterKey(filter, data);
		else if (data === "i" && !modal) toPrompt(true);
		else if (modal) {
			const n = modalOptions(modal).length;
			if (modal.kind === "choice" && modal.reading && (dir === "up" || dir === "down" || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown))) {
				const by = (dir === "up" || matchesKey(data, Key.pageUp) ? -1 : 1) * (dir ? 1 : Math.max(1, (s.scroll["modal:rows"] ?? last.h - 6) - 1));
				scrollTo(c(), "modal", (s.scroll.modal ?? 0) + by);
			}
			else if (modal.kind === "ask" && (dir === "left" || dir === "right")) { modal.tab = Math.max(0, Math.min(modal.questions.length, modal.tab + (dir === "left" ? -1 : 1))); s.modalSel = 0; }
			else if (dir === "left" || dir === "right") scrollTo(c(), "modal", (s.scroll.modal ?? 0) + (dir === "left" ? -1 : 1) * Math.max(1, (s.scroll["modal:rows"] ?? last.h - 4) - 1));
			else if ((dir === "up" || dir === "down") && n) s.modalSel = (s.modalSel + (dir === "up" ? n - 1 : 1)) % n;
			else if (matchesKey(data, Key.enter)) run(() => choose(s, nav, s.modalSel));
			else if (data === "k" && modal.kind === "keys") close();
			else if (modal.kind === "choice" && modal.keys) {
				const i = modal.options.findIndex(([label]) => modal.keys![label] === data);
				if (i >= 0) run(() => choose(s, nav, i));
			}
		} else if ((s.place === "notes" || workDetail(c())) && (data === "n" || data === "a") && shell.subject) openNotes(data === "a" ? "all" : "open");
		else if (data === "l" && subjectOf(c())?.kind === "work" && !listy(c())) visit("learn");
		else if (data === "b") back();
		else if (data === "f" && listy(c())) filter.typing = true;
		else if (data === "k") askModal({ kind: "keys", here: s.legend });
		else if (data === "?") { if (s.ask) askModal(s.ask); else if (s.place === "task") run(() => answer()); }
		else if (s.place === "notes" && (matchesKey(data, Key.tab) || data === " ")) nav.note("Toggle", selectedNote(c())?.id);
		else if (s.place === "notes" && matchesKey(data, Key.enter)) nav.note("Edit file", selectedNote(c())?.id);
		else if (s.place === "notes" && (dir || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown))) {
			const vertical = dir === "up" || dir === "down", sign = dir === "up" || dir === "left" || matchesKey(data, Key.pageUp) ? -1 : 1;
			const by = sign * (vertical ? 1 : Math.max(1, (s.noteViewport?.view.viewportHeight ?? last.h - 4) - 1));
			if (!scrollNote(c(), by)) {
				if (vertical) moveNote(c(), sign);
				else if (!dir) { const key = scrollKey(c()); scrollTo(c(), key, (s.scroll[key] ?? 0) + by); }
			}
		} else if (native() && !/^[a-z0-9? ]$/.test(data)) {
			if (dir === "up" || dir === "down") scrollNativeChat(tui, dir === "up" ? -1 : 1);
			else if (!dir && !matchesKey(data, Key.enter) && !matchesKey(data, Key.tab)) return false;
		} else if ((dir || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) && chatKey(data, dir)) { /* Chat consumed the navigation key. */ }
		else if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
			const chosen = s.navRects.find((rect) => rect.id === s.sel[s.place]), key = chosen?.scroll ?? scrollKey(c());
			scrollTo(c(), key, (s.scroll[key] ?? 0) + (matchesKey(data, Key.pageUp) ? -1 : 1) * Math.max(1, (s.scroll[`${key}:rows`] ?? last.h - 4) - 1));
		}
		else if (dir) {
			const chosen = s.navRects.find((rect) => rect.id === s.sel[s.place]), key = chosen?.scroll ?? scrollKey(c());
			if ((dir === "up" || dir === "down") && chosen?.reading && (s.scroll[`${key}:end`] ?? 0) > 0) scrollTo(c(), key, (s.scroll[key] ?? 0) + (dir === "up" ? -1 : 1));
			else move(s, dir, listy(c()));
		}
		else if ((matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) && taskZones().length) cycleZone(matchesKey(data, "shift+tab") ? -1 : 1);
		else if (matchesKey(data, Key.enter) || matchesKey(data, Key.tab)) {
			const rect = s.chatFocus ? s.rects.find((r) => r.message && (r.lane ?? "main") === s.chatFocus && r.id === s.chatMessage?.[scrollKey(c(), s.chatFocus!)])
				: s.rects.find((r) => r.region === "page" && r.id === s.sel[s.place]);
			if (rect?.reading && matchesKey(data, Key.tab)) move(s, "down", true);
			else if (rect) run(() => activate(rect, matchesKey(data, Key.tab)));
		}
		else if (/^[a-z0-9<>]$/.test(data)) {
			const place = PLACES.find(([, label]) => label[0].toLowerCase() === data);
			if (place) visit(place[0]);
			else {
				const noteActions = `note-action:${selectedNote(c())?.id}:`;
				const option = s.navRects.find((r) => r.key === data && (s.place !== "notes" || !r.id.startsWith("note-action:") || r.id.startsWith(noteActions)));
				if (option) run(() => activate(option));
			}
		}
		followNote(); redraw(); return true;
	}
	/** A task's page is four zones (step bar, notes, conversation, footer); Tab and Shift+Tab move between them. */
	function taskZones(): [string, Rect[]][] {
		// Narrow pages stack into one chat lane, which keeps Pi's usual Tab; letter keys reach the step bar there.
		if (!ownsView(c()) || !(workDetail(c()) || s.place === "learn" && showsItem(c())) || !s.navRects.some((rect) => rect.chat && rect.lane === "side")) return [];
		const zones: [string, (rect: Rect) => boolean][] = [["step", (rect) => rect.id.startsWith("step:")], ["notes", (rect) => rect.id.startsWith("tnote:") || rect.id === "task:done-notes" || /^(lstep|card|qopt):/.test(rect.id)], ["chat", (rect) => !!rect.chat && rect.lane === "side"], ["foot", (rect) => rect.id.startsWith("foot:")]];
		return zones.map(([name, test]): [string, Rect[]] => [name, s.navRects.filter(test)]).filter(([, rects]) => rects.length);
	}
	function cycleZone(by: 1 | -1) {
		const zones = taskZones(), chosen = s.sel[s.place], at = s.chatFocus ? zones.findIndex(([name]) => name === "chat") : zones.findIndex(([, rects]) => rects.some((rect) => rect.id === chosen));
		if (at >= 0 && !s.chatFocus && chosen) (s.zones ??= {})[zones[at][0]] = chosen;
		const [name, rects] = zones[((at < 0 ? (by > 0 ? -1 : 0) : at) + by + zones.length) % zones.length];
		if (name === "chat") return activate(rects[0]);
		s.chatFocus = undefined; s.sel[s.place] = rects.find((rect) => rect.id === s.zones?.[name])?.id ?? rects[0].id; s.reveal = true;
	}
	function filterKey(filter: { typing: boolean; query: string }, data: string) {
		if (matchesKey(data, Key.escape)) { filter.query = ""; filter.typing = false; }
		else if (matchesKey(data, Key.enter) || arrow(data) === "down" || arrow(data) === "up") filter.typing = false;
		else if (matchesKey(data, Key.backspace)) filter.query = [...filter.query].slice(0, -1).join("");
		else if (!/[\x00-\x1f\x7f]/.test(data)) filter.query += data;
	}
	function followNote() {
		const chosen = s.sel[s.place], id = s.place === "notes" ? selectedNote(c())?.id : !s.chatFocus && chosen?.startsWith("tnote:") ? chosen.slice(6) : undefined;
		if (id) s.noteId = id;
		// A lesson card follows the same way: the selected card in a list, else the open card.
		const card = !id && s.place === "learn" && ctx && ownsView(c()) ? !s.chatFocus && chosen?.startsWith("card:") ? chosen.slice(5) : s.lesson?.card : undefined;
		const range = card ? cardRange(c(), card) : undefined, key = id ?? (range ? `card:${card}:${range.path}:${range.start_line}:${range.end_line}` : undefined);
		if (key === followed) return;
		followed = key; s.highlightError = undefined;
		const state = s, generation = shell.generation;
		void (id ? shell.showNote(ctx!, id) : range ? shell.showRange(range) : shell.clearHighlight()).catch((error) => {
			if (s !== state || shell.generation !== generation || followed !== key) return;
			s.highlightError = error instanceof Error ? error.message : String(error); redraw();
		});
	}
	function scrollError(by: number) {
		if (!s.error) return;
		const before = s.error.top;
		s.error.top = Math.max(0, Math.min(before + by, s.error.end));
		if (s.error.top !== before) scrollbar(c(), "error").activity();
	}
	function mouse(event: TuiMouseEvent) {
		if (foreign || !shell.on) return undefined;
		if (native() && !s.modal && !s.error && event.y >= 3 && event.y < last.h) return undefined;
		// A native word/line selection can also emit a click on release. Do not turn
		// that copy gesture into a message action (or clear it by consuming the click).
		if (event.type === "click" && !s.modal && !s.error && (tui as unknown as { hasActiveSelection?: () => boolean })?.hasActiveSelection?.()
			&& hit(s.navRects.filter((rect) => rect.chat), event.x, event.y)) return undefined;
		if (s.error) {
			const rect = hit(s.rects.filter((r) => r.region === "modal"), event.x, event.y);
			if (event.type === "wheel") scrollError(event.wheelDelta ?? 0);
			else if (event.type === "click" && event.button === "left") { if (rect?.id === "opt:0") dismissError(); else if (rect?.id === "modal-scroll") scrollError(Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.error.end) - s.error.top); }
			redraw(); return { handled: true };
		}
		const viewport = !s.modal ? hit(s.navRects.filter((rect) => rect.chat || rect.id.startsWith("viewport:")), event.x, event.y) : undefined;
		const chat = viewport?.chat ? viewport : undefined;
		if (chat && (event.type === "wheel" || event.type === "click" && event.button === "left")) { s.chatFocus = chat.lane ?? "main"; s.reveal = false; }
		else if (!s.modal && event.type === "wheel" && !s.prompt) s.chatFocus = undefined;
		if (s.prompt && event.type === "click") {
			const target = hit(s.rects, event.x, event.y);
			toPrompt(false);
			if (s.place !== "talk" && target?.region !== "place") return { handled: true };
		}
		if (event.type === "wheel") {
			const by = event.wheelDelta ?? 0;
			if (isListModal(s.modal)) listScroll(by);
			else if (s.modal) scrollTo(c(), "modal", (s.scroll.modal ?? 0) + by);
			else if (s.place === "notes") { if (!scrollNote(c(), by) && by) moveNote(c(), by < 0 ? -1 : 1); }
			else { const side = s.scroll[`${scrollKey(c(), "side")}:left`], lane = chat ? chat.lane ?? "main" : side !== undefined && event.x >= side ? "side" : "main", key = viewport?.scroll ?? scrollKey(c(), lane); scrollTo(c(), key, (s.scroll[key] ?? 0) + by); }
			followNote(); redraw(); return { handled: true };
		}
		if (event.type !== "click" || event.button !== "left") return undefined;
		const rect = hit(s.rects.filter((r) => !s.modal || r.region === "modal"), event.x, event.y);
		if (rect?.id === "bar" && isListModal(s.modal)) listScroll(Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * (modalOptions(s.modal).length - s.modal.rows)) - s.modal.top);
		else if (rect?.id === "modal-scroll") scrollTo(c(), "modal", Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.scroll["modal:end"]));
		else if (rect?.id.startsWith("note-scroll:") && s.noteViewport) {
			const view = s.noteViewport.view;
			scrollNote(c(), Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.noteViewport.end) - view.scrollTop);
		}
		else if (rect?.id.startsWith("scroll:")) { const key = scrollKey(c(), rect.id.slice(7)); scrollTo(c(), key, Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.scroll[`${key}:end`])); }
		else if (rect?.id.startsWith("field:") && s.modal?.kind === "form") s.modal.field = Number(rect.id.slice(6)) as 0 | 1;
		else run(() => activate(rect, !!rect?.expand));
		followNote(); redraw(); return { handled: true };
	}
	function render(width: number) {
		if (!ctx || !tui) return [];
		theme?.refresh(shell.on);
		last = { w: width, h: rows() };
		// Editor/foreign-dialog redraws don't change the underlay. Reuse its geometry
		// while Pi owns the dialog, but still observe width/theme and external saves.
		let key: unknown[] | undefined;
		if ((composing() || foreign) && !native()) {
			// Repository reads deliberately return fresh projections. Compare saved content, not
			// projection references; this cache is presentation only, never authority.
			key = [width, last.h, ctx.ui.theme.colors, ctx.ui.theme.appearance, ctx.ui.theme.getColorMode(),
				JSON.stringify(store.snapshot(ctx.cwd)), shell.subject];
			const prior = rendered;
			if (prior && key.length === prior.key.length && key.every((value, i) => value === prior.key[i])) return prior.lines;
		}
		const lines = frame(c(width), nav, last.h, native() ? nativeChatRows(tui) : undefined);
		queueMicrotask(followNote);
		rendered = key ? { key, lines } : undefined;
		return native() && !s.modal && !s.error ? [] : lines;
	}
	function show() { start(ctx!); if (!tui) attach(ctx!); shell.on = true; shell.persist(); handle?.setHidden(false); toPrompt(false); sync(ctx!); redraw(); }
	function hide() { shell.on = false; s.learnChat = undefined; prompt?.native(); s.noteViewport?.view.setScrollbar("hidden"); hideScrollbars(s); shell.persist(); toPrompt(false); handle?.setHidden(true); sync(ctx!); redraw(); }
	function dispose() { rendered = undefined; if (questionStatus) ctx?.ui.setWorkingMessage(undefined); questionStatus = false; invalidateConversation(s); selection?.dispose(); selection = undefined; s.noteViewport?.view.setScrollbar("hidden"); hideScrollbars(s); s.pending?.cancel?.(); unsub?.(); unsub = undefined; restoreMouse?.(); restoreMouse = undefined; restoreLayout?.(); restoreLayout = undefined; restoreChat?.(); restoreChat = undefined; const themed = theme; theme = undefined; themed?.refresh(false); prompt?.dispose(); prompt = undefined; handle?.hide(); handle = undefined; if (timer) clearInterval(timer); timer = undefined; s.ask?.cancel?.(); tui = undefined; focusConnection = undefined; reportedNavigation = undefined; }
	shell.changed = redraw;
	permissions.changed = redraw;
	shell.problem = failed;
	shell.askInView = (questions, signal, title, target) => new Promise((resolve) => {
		let finished = false;
		const finish = (answers: import("../ask.ts").Answers) => { if (finished) return; finished = true; signal.removeEventListener("abort", cancel); if (s.modal === ask) { close(); s.pending = undefined; } if (s.ask === ask) s.ask = undefined; resolve(answers); redraw(); };
		const cancel = () => finish(questions.map(() => null));
		const ask: Ask = { kind: "ask", title, home: target, questions, tab: 0, answers: questions.map(() => null), done: finish, cancel };
		s.ask = ask; signal.addEventListener("abort", cancel, { once: true }); if (signal.aborted) cancel(); redraw();
	});
	function attach(next: ExtensionContext) {
		dispose(); ctx = next; s = fresh(); foreign = false; followed = undefined;
		if (!shell.active || !next.hasUI || next.mode !== "tui") return;
		next.ui.setWidget("pair-host", (t) => {
			tui = t; theme = pairTheme(next.ui);
			const chrome = (width: number) => {
				if (!shell.on || !native()) return [];
				theme?.refresh(true);
				const lines = frame(c(width), nav, Math.max(12, rows()));
				return lines.slice(0, 3);
			};
			restoreChat = boundChat(t, { invalidate() {}, render: chrome, handleMouse: mouse });
			s.nativeChat = !!restoreChat;
			handle = t.showOverlay({ invalidate() { rendered = undefined; invalidateConversation(s); }, render, handleMouse: mouse }, { anchor: "top-left", row: 0, col: 0, width: "100%", nonCapturing: true });
			handle.setHidden(!shell.on);
			restoreLayout = watchLayout(t, () => shell.on ? foreign || composing() ? "native" : "pair" : undefined);
			selection = boundSelection(t, () => shell.on && !foreign && !s.modal && !s.error && !native() && !nativeInputFocused(t) ? s.chatSelection : undefined,
				(source, top) => { rendered = undefined; scrollTo(c(), source.scroll, top); });
			restoreMouse = watchPromptMouse(t, (event) => { if (shell.on && !foreign && s.modal?.kind !== "work-setup" && event.y >= rows()) toPrompt(true); });
			return { invalidate() { redraw(); }, render: () => [], dispose };
		});
		prompt = pairPrompt(next.ui, () => !composing(), () => shell.on && !foreign, promptDock);
		unsub = next.ui.onTerminalInput((data) => {
			if (foreign || data === "\x1f") return undefined;
			// Native completion gets the first Escape; the next one leaves the prompt.
			if (s.prompt && !s.error && matchesKey(data, Key.escape) && prompt?.isCompleting()) return undefined;
			if (s.pending?.cancel && matchesKey(data, Key.escape)) { toPrompt(false); return { consume: true }; }
			if (data === TOGGLE && shell.active) { if (shell.on) hide(); else show(); return { consume: true }; }
			if (!shell.on || nativeInputFocused(tui!)) return undefined;
			if (matchesKey(data, Key.ctrl("c"))) {
				// Fullscreen text selection still owns Copy, ahead of cancellation.
				const selected = tui as (TUI & { hasActiveSelection?: () => boolean; copyActiveSelectionToClipboard?: () => Promise<boolean> }) | undefined;
				if (selected?.hasActiveSelection?.() && selected.copyActiveSelectionToClipboard) void selected.copyActiveSelectionToClipboard().catch(failed);
				else run(() => {
					if (!next.isIdle()) next.abort();
					if (!s.modal && !s.error) { filterOf(s).typing = false; toPrompt(true); }
				});
				return { consume: true }; // Never fall through to Pi's clear/exit actions.
			}
			if (matchesKey(data, Key.enter) && Date.now() < enterAfter) return { consume: true };
			if (s.modal?.kind === "work-setup" && !s.pending && !s.error) return input(data) ? { consume: true } : undefined;
			if (s.error) return input(data) ? { consume: true } : undefined;
			// Keep Shift+Esc as an alias for terminals that already provide it.
			if ((s.prompt && matchesKey(data, Key.escape)) || (parseKey(data) === "shift+escape" && !s.modal)) { toPrompt(false); return { consume: true }; }
			// Pi forwards to the real editor, then requests its immediate render itself.
			if (s.prompt) return undefined;
			return input(data) ? { consume: true } : undefined;
		});
		timer = setInterval(() => {
			// Pi's foreground dialog/loader owns repainting; don't invalidate its static underlay.
			if (foreign) return;
			s.frame++;
			if (shell.on && (shell.runs.serving?.open || shell.runs.pending.length)) redraw();
		}, 120); timer.unref();
		redraw();
	}
	return {
		attach,
		stop() {
			s.pending?.cancel?.(); close(); dispose();
			ctx?.ui.setWidget("pair-host", undefined);
			ctx?.ui.setWidget("pair-permission-input", undefined);
			s = fresh(); foreign = false; followed = undefined;
		},
		dispose, refresh: redraw, error: failed,
		/** Permission reasons use Pi's real editor, without turning the answer into a model request. */
		promptInput(next: ExtensionContext, label: string, signal: AbortSignal, literal = false): Promise<string | undefined> {
			if (signal.aborted) return Promise.resolve(undefined);
			if (next.mode !== "tui") return next.ui.input(label, "", { signal });
			const state = s, generation = shell.generation, before = { pending: s.pending, prompt: s.prompt, text: next.ui.getEditorText() };
			return new Promise((resolve) => {
				let finished = false;
				const finish = (answer?: string) => {
					if (finished) return; finished = true; signal.removeEventListener("abort", cancel);
					if (s === state && generation === shell.generation && (!s.pending || s.pending === pending)) {
						s.pending = before.pending; s.prompt = before.prompt;
						next.ui.setWidget("pair-permission-input", undefined);
						if (answer === undefined) { next.ui.setEditorText(before.text); resolve(undefined); redraw(); return; }
						setTimeout(() => { if (s === state && generation === shell.generation && s.pending === before.pending) next.ui.setEditorText(before.text); resolve(answer); redraw(); }, 0);
					} else resolve(answer);
					redraw();
				};
				const cancel = () => finish();
				const pending = { label, submit: (text: string) => finish(text), cancel, literal };
				s.pending = pending; s.prompt = true; next.ui.setEditorText("");
				if (!shell.on) next.ui.setWidget("pair-permission-input", [next.ui.theme.fg("muted", safeText(label))]);
				signal.addEventListener("abort", cancel, { once: true }); if (signal.aborted) cancel(); redraw();
			});
		},
		dialog(active: boolean) { if (active) { prompt?.native(); promptBeforeDialog = s.prompt; s.prompt = true; } else s.prompt = promptBeforeDialog; foreign = active; redraw(); },
		get state() { return s; },
		home: () => shell.on && ctx ? home() : TALK,
		show, hide,
		sent,
		/** Page text is handled; ordinary prompt text remains Pi's input, with its captured home. */
		typed(text: string): boolean {
			if (shell.on && s.modal?.kind === "work-setup" && !s.pending) return true;
			if (!s.pending || !s.pending.literal && text.trimStart().startsWith("/")) return false;
			const pending = s.pending; s.pending = undefined; toPrompt(false); run(() => pending.submit(text)); return true;
		},
		beforeWork(): boolean { return false; }, // Setup is saved explicitly, never inserted into a pending request.
		replied(target: Home) { if (!shell.on || s.modal || s.error || !ownsView(c()) || target.subject && target.subject !== subjectOf(c())?.id || target.contextId && target.contextId !== (routeOf(c())?.kind === "work" ? s.routes?.work?.contextId : undefined) || pageKey(s.place, s.task) !== target.key || s.listing[s.place]) s.unread.add(target.key); redraw(); },
		async command(command: ExtensionCommandContext, args: string) {
			if (!shell.active && !command.isIdle()) throw new Error("Finish or stop the model before starting Pair.");
			if (args.startsWith("--session ")) {
				if (!command.isIdle()) throw new Error("Finish or stop the model before opening another session.");
				const request = JSON.parse(args.slice(10)) as { id: string; last?: boolean; start?: boolean; ready?: boolean; view?: "plan" }, item = store.entryOf(command.cwd, request.id);
				if (!item) throw new Error("This subject is no longer in the Library.");
				if (request.view === "plan" && !item.onPlan) throw new Error("This item has no plan to view.");
				const open = `/pair:start${request.view === "plan" ? " --view-plan" : request.ready ? " --ready" : request.start ? " --start" : ""}`;
				// Native session references are provenance, not paths to switch or execution grants.
				return command.newSession({ setup: async (manager) => { manager.appendCustomEntry(ENTRY, { on: true, subject: item.id }); }, withSession: async (next) => { await next.sendUserMessage(open, { expandPromptTemplates: true }); } });
			}
			show();
			if (args === "--view-plan" && shell.subject) {
				if (!shell.entry(command.cwd)?.onPlan) throw new Error("This item has no plan to view.");
				const owner = shell.entry(command.cwd)!; pick(store.entryOf(command.cwd, owner.planId!)!); return;
			}
			if (args === "--ready" && shell.subject) {
				const item = shell.entry(command.cwd)!;
				startItem(item, "work"); ready(); return;
			}
			if (args === "--start" && shell.subject) {
				const item = shell.entry(command.cwd)!; startItem(item);
				// Opening a newly created Plan is passive; drafting requires an explicit prompt.
				return;
			}
			if (args.trim()) {
				const item = store.entryOf(command.cwd, args.trim());
				if (!item) throw new Error("Choose an existing Work or Plan by its stable ID, or use its collection row.");
				pick(item, "plan");
			} else go("home");
		},
	};
}
