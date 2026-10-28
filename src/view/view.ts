/** Pair's non-capturing overlay. Pi keeps its prompt; raw keys route to Pair only while it owns them and no Pi dialog is up. */
import { relative } from "node:path";
import { getSelectListTheme, generateUnifiedPatch, type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Editor, Input, ScrollView, Key, matchesKey, parseKey, type OverlayHandle, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { open as openInEditor, diff as showDiff, closeDiff, pairFocus } from "../adapter.ts";
import { approved, answerQuestions, completeTask, findTask, nextTask, openQuestions, reopenTask, setClosed, workable } from "../core/plan.ts";
import { projectFiles } from "../core/fs.ts";
import * as store from "../core/store.ts";
import { styleChosen } from "../core/work.ts";
import { reopened } from "../core/status.ts";
import { reviewChanges } from "../effects.ts";
import { reviewDiff } from "../diff.ts";
import { ENTRY, type Shell } from "../shell.ts";
import { painter, safeText } from "./paint.ts";
import { frame, atPage } from "./frame.ts";
import { homeOf, pageKey, TALK, type Home, type Place } from "./routing.ts";
import { filterOf, fits, isListModal, PARENT, PLACES, showsItem, listy, type Ask, type Ctx, type Modal, type Nav, type Rect, type State } from "./state.ts";
import { hit, move, scrollKey } from "./navigation.ts";
import { choose, formKey, modalOptions } from "./modal.ts";
import { chatRows, watchLayout, watchPromptMouse } from "./pi-layout.ts";
import { noteAt } from "./work.ts";
import { mutePrompt } from "./prompt.ts";

export type PairView = ReturnType<typeof createView>;
const TOGGLE = "\x1b[47;7u";
const arrow = (data: string) => matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : matchesKey(data, Key.left) ? "left" : matchesKey(data, Key.right) ? "right" : undefined;
const fresh = (): State => ({ place: "home", visited: {}, sel: {}, open: new Set(), prompt: true, frame: 0, rects: [], navRects: [], scroll: {}, chatScrollbar: new ScrollView({ render: () => [], invalidate() {} }, { follow: "end", scrollbar: "auto" }), filters: {}, modalSel: 0, listing: {}, unread: new Set(), legend: [] });
export function createView(pi: ExtensionAPI, shell: Shell, sync: (ctx: ExtensionContext) => void, permissions: import("../permissions/index.ts").Permissions) {
	let ctx: ExtensionContext | undefined, tui: TUI | undefined, handle: OverlayHandle | undefined, foreign = false;
	let s = fresh(), last = { w: 100, h: 30 }, unsub: (() => void) | undefined, restoreMouse: (() => void) | undefined, restoreLayout: (() => void) | undefined, timer: ReturnType<typeof setInterval> | undefined;
	let followed: string | undefined, promptBeforeDialog = false, activated = false, restorePrompt: (() => void) | undefined;
	let focusConnection: typeof shell.editor.connection | undefined, reportedNavigation: boolean | undefined;
	const c = (width = last.w): Ctx => ({ redraw, p: painter(ctx!.ui.theme, !s.modal && !s.error), t: ctx!.ui.theme, s, w: width, shell, ctx: ctx!, permissions });
	function redraw() {
		if (!tui) return;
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
	function dismissError() { const error = s.error; s.error = undefined; s.rects = []; s.navRects = []; if (error) s.prompt = error.prompt; redraw(); }
	function run(action: () => unknown) { const generation = shell.generation; try { const value = action(); if (value instanceof Promise) void value.then(redraw, (error) => { if (generation === shell.generation) failed(error); }); } catch (error) { failed(error); } redraw(); }
	function toPrompt(on: boolean) { s.prompt = on; if (!on) { const pending = s.pending; s.pending = undefined; pending?.cancel?.(); } redraw(); }
	function close() { const modal = s.modal; s.modal = undefined; s.modalSel = 0; delete s.scroll.modal; delete s.scroll.modalChoice; delete s.scroll.modalTab; if (modal?.kind === "choice") modal.close?.(); }
	function go(place: Place, resume = false) {
		if (place === "task" && !s.task) return;
		close();
		if (place === "task" && !resume) { delete s.scroll["task:main"]; delete s.scroll["task:side"]; s.sel.task = undefined; }
		if (s.place === "notes" && place !== "notes") { followed = undefined; void shell.clearHighlight().catch(failed); }
		s.place = place; s.visited[PARENT[place] ?? place] = place; s.came = undefined;
		if (place === "talk" && !resume) { delete s.scroll["talk:main"]; s.sel.talk = undefined; }
		redraw();
	}
	function visit(place: Place) { go(s.visited[place] ?? place, true); }
	function askModal(modal: Modal) { close(); s.modal = modal; s.modalSel = 0; delete s.scroll.modal; redraw(); }
	const home = () => homeOf(atPage({ s, ctx: ctx!, shell }));
	function sent(target: Home) {
		if (!shell.on) return;
		if (target.key === "talk" && s.place !== "talk") { const from = s.place; go("talk"); s.came = from; }
		redraw();
	}
	function dispatch(text: string, target = home(), purpose?: Parameters<Shell["dispatch"]>[3], scope?: Parameters<Shell["dispatch"]>[4], label?: string) {
		shell.dispatch(ctx!, text, target, purpose, scope, label); sent(target);
	}
	/** Before the first work, Options is the real style, not a second settings UI. Esc cancels the action. */
	function withStyle(then: () => unknown) {
		if (!shell.subject || styleChosen(shell.work(ctx!.cwd))) return then();
		const back = s.place; go("options"); s.style = { back, then }; s.sel.options = undefined; toPrompt(false);
	}
	function startItem(item: store.Entry, from?: Place) {
		shell.select(ctx!, item.id); s.listing = {}; s.visited = {}; s.sel = {}; s.scroll = {};
		go(from && fits(from, item) ? from : item.kind === "work" ? "work" : item.kind === "lesson" ? "learn" : "plan"); sync(ctx!);
	}
	function session(id: string, last = false, start = false, initial?: string) { pi.sendUserMessage(`/pair --session ${JSON.stringify({ id, last, start, initial })}`, { expandPromptTemplates: true }); }
	function pick(item: store.Entry, from?: Place) {
		if (!shell.subject || shell.subject === item.id) return startItem(item, from);
		askModal({ kind: "choice", title: item.title, text: `This session is on ${shell.entry(ctx!.cwd)?.title}. ${item.title} opens in a session of its own.`, options: [
			["New session, from where it left off", () => session(item.id)], ...(item.sessions.length ? [["Its last session", () => session(item.id, true)] as [string, () => void]] : []), ["Stay here", () => {}] ] });
	}
	function newPlan() {
		if (!tui || !ctx) return;
		const theme = ctx.ui.theme, goal = new Editor(tui, { borderColor: (text) => theme.fg("accent", text), selectList: getSelectListTheme() }, { paddingX: 0 });
		askModal({ kind: "form", name: new Input({ placeholder: "a short name" }), goal, field: 0, error: "", done: (name, text) => {
			const item = store.createPlan(ctx!.cwd, name, text); close();
			if (shell.subject) return askModal({ kind: "choice", title: name, text: `This session is on ${shell.entry(ctx!.cwd)?.title}. The new plan waits in the Library.`, options: [["Open it in a new session", () => session(item.id, false, true)], ["Stay here", () => {}]] });
			startItem(item, "plan"); dispatch(text, { key: "plan", label: `Plan · ${item.title}`, place: "plan" }, "plan", { subject: item.id, step: "discuss" }, "Outline the plan");
		} });
	}
	function newWork() {
		nav.type("New work · what should we work on?", (text) => {
			if (!text.trim()) return;
			const item = store.createWork(ctx!.cwd, text.split("\n")[0]);
			if (shell.subject) return askModal({ kind: "choice", title: item.title, text: "A work has its own session. Your request goes with it.", options: [["Open it in a new session", () => session(item.id, false, true, text)], ["Stay here", () => {}]] });
			startItem(item, "work"); withStyle(() => dispatch(text));
		});
	}
	async function answer(ids?: string[]) {
		if (!s.task || !shell.subject) return;
		const subject = shell.subject, task = findTask(shell.load(ctx!.cwd), s.task)!;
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
		const task = findTask(shell.load(ctx!.cwd), s.task ?? "");
		if (!task || openQuestions(task).length || !task.text.trim()) throw new Error("Draft the task and answer its questions before approving it.");
		s.open.delete(`brief:${task.id}`);
		dispatch("The user approved the task's text. Build its implementation brief from the recorded answers, saved research and conversation; preserve useful findings so implementation does not repeat the research.", home(), "plan", { subject: shell.subject, task: task.id, step: "approve", approvalRevision: shell.load(ctx!.cwd).revision }, "Approved · write the brief");
	}
	async function review() {
		const task = shell.selectedTask(ctx!.cwd), kept = shell.ledger.get(shell.taskKey(task?.id));
		if (!kept) throw new Error("No changes are recorded in this session. Check progress inspects the current code.");
		const evidence = reviewChanges(kept.slices), diff = reviewDiff(ctx!.cwd, kept.slices.at(-1)!.request, task ? `${task.id}: ${task.name}` : null, kept.slices.at(-1)!.partial ?? false, evidence, kept.why);
		const connected = await shell.editor.connection;
		if (connected?.capabilities.has("diff")) await showDiff(connected.send, diff, connected.signal);
		askModal({ kind: "choice", title: "Review changes", text: diff.files.map((file) => `${file.path}${file.why ? ` · ${file.why}` : ""}${file.changedSince ? " · changed since" : ""}${file.unavailable ? ` · ${file.unavailable}` : ""}`).join("\n"),
			diff: diff.files.filter((file) => !file.unavailable).map((file) => generateUnifiedPatch(file.path, file.before ?? "", file.after ?? "")).join("\n"),
			options: [...(task && !task.done ? [["Mark task complete", () => work("Mark task complete")] as [string, () => unknown]] : []), ["Continue", () => work("Continue")], ["Close", () => {}]],
			close: () => { if (connected?.capabilities.has("diff")) void closeDiff(connected.send, diff.id, connected.signal).catch(failed); } });
	}
	async function work(action: string) {
		const entry = shell.entry(ctx!.cwd);
		let task = entry?.onPlan ? shell.selectedTask(ctx!.cwd) : undefined;
		if (action === "Start with this style") { const style = s.style; if (!style) return; nav.settings({}); s.style = undefined; go(style.back); return style.then(); }
		if (action === "Back") return back();
		if (!entry) throw new Error("Choose a plan or start a work first.");
		if (["Delete plan", "Close work", "Reopen work", "Mark task complete", "Reopen task"].includes(action) && !ctx!.isIdle()) throw new Error("Finish or stop the model before changing the work's state.");
		if (action === "Choose task") return askModal({ kind: "choice", title: "Choose a task", text: entry.title, options: shell.load(ctx!.cwd).tasks.map((item) => [`${item.id} · ${item.name}${item.done ? " · done" : approved(item) ? " · ready" : " · drafting"}`, () => shell.selectTask(ctx!, item.id)]) });
		if (action === "Show plan file") {
			const connected = await shell.editor.require("open"); return openInEditor(connected.send, relative(ctx!.cwd, store.planMarkdown(ctx!.cwd, entry.id)), connected.signal);
		}
		if (action === "Delete plan") return askModal({ kind: "choice", title: `Delete ${entry.title}?`, text: "This deletes its plan, progress and notes, not source files or Pi's conversation.", options: [["Cancel", () => {}], ["Delete plan", () => { store.removeEntry(ctx!.cwd, entry.id); shell.subject = shell.selection = s.task = undefined; s.visited = {}; shell.persist(); go("home"); }]] });
		if (action === "Close plan" || action === "Reopen plan") { if (!ctx!.isIdle()) throw new Error("Finish or stop the model before closing the plan."); return shell.changePlan(ctx!, (plan) => setClosed(plan, action === "Close plan")); }
		if (action === "Close work" || action === "Reopen work") { store.updateEntry(ctx!.cwd, entry.id, { open: action === "Reopen work" }); return; }
		if (action === "Edit plan") return go("plan");
		if (action === "Edit task plan") { s.task = task?.id; return go("task"); }
		if (action === "Mark task complete") { if (!task) return; const id = task.id; await shell.changePlan(ctx!, (plan) => completeTask(plan, id)); const next = nextTask(shell.load(ctx!.cwd)); if (next) shell.selectTask(ctx!, next.id); return; }
		if (action === "Reopen task") { if (!task) return; const id = task.id; await shell.changePlan(ctx!, (plan) => reopenTask(plan, id)); shell.progress(ctx!.cwd, entry.id, id, () => reopened()); return; }
		if (action === "Review changes" || action === "View changes") return review();
		if (action === "Check my changes") return shell.checkNotes(ctx!);
		const target: Home = { key: "work", label: `Work · ${entry.title}`, place: "work" };
		if (action === "Check progress") return dispatch("Inspect the current code against the task. Report progress without changing anything.", target, "progress", { subject: entry.id, task: task?.id }, "Check progress");
		if (!entry.open) throw new Error("This subject is closed. Reopen it before starting work.");
		if (entry.onPlan && !workable(shell.load(ctx!.cwd))) throw new Error("Approve every task before starting work on the plan.");
		if (action === "Start work" && task?.done) { const next = nextTask(shell.load(ctx!.cwd)); if (next) { task = next; shell.selectTask(ctx!, next.id); } }
		if (task?.done) throw new Error("Reopen the task before continuing it.");
		if (entry.kind === "plan") store.updateEntry(ctx!.cwd, entry.id, { kind: "work" });
		go("work");
		withStyle(() => dispatch(`${action === "Start" || action === "Start work" ? "Start" : "Continue"}${task ? ` task ${task.id}: ${task.name}` : " the work"}.`, target, undefined, { subject: entry.id, task: task?.id }));
	}
	async function note(action: string, id?: string) {
		id ??= s.sel.notes?.startsWith("open:") ? s.sel.notes.slice(5) : undefined;
		if (!id) throw new Error("Choose a note first.");
		const selected = shell.work(ctx!.cwd).notes[id];
		if (!selected) throw new Error("The note is no longer here.");
		if (action === "Show in editor") { await shell.showNote(ctx!, id); const connected = await shell.editor.require("open"); return openInEditor(connected.send, selected.path, connected.signal); }
		if (action === "Done") return shell.markDone(ctx!, id, true, new AbortController().signal);
		if (action === "Dismiss") return shell.dismissNote(ctx!, id, new AbortController().signal);
		if (action === "Check my changes") return shell.checkNotes(ctx!, [id]);
		if (action === "Reply") return nav.type(`Reply · ${noteAt(selected)}`, (text) => dispatch(text, { key: "work", label: `Work · ${shell.entry(ctx!.cwd)!.title}`, place: "work" }, "guide", { subject: shell.subject, task: selected.task, note: id }));
		let code = "";
		if (action === "Code") {
			const bytes = await projectFiles(ctx!.cwd).read(selected.path);
			code = bytes ? bytes.toString("utf8").split("\n").slice(selected.start_line - 1, selected.end_line).map((line, i) => `${selected.start_line + i} ${line}`).join("\n") : "The file is gone.";
		}
		askModal({ kind: "choice", title: noteAt(selected), text: `${selected.text}${code ? `\n\nSaved code now (not a historical snapshot):\n${code}` : ""}`, options: [["Show in editor", () => note("Show in editor", id)], ["Close", () => {}]] });
	}
	const nav: Nav = {
		go, visit, back, type(label, submit) { s.pending = { label, submit }; toPrompt(true); }, filter() { filterOf(s).typing = true; }, error: failed,
		toggle(id) { if (!s.open.delete(id)) s.open.add(id); }, modal: askModal, close, pick, newPlan, newWork,
		answer(ids) { run(() => answer(ids)); }, approve() { run(approve); }, work(action) { run(() => work(action)); }, note(action, id) { run(() => note(action, id)); },
		settings(change) { const settings = { ...shell.settings(ctx!.cwd), ...change }; if (shell.subject) shell.saveWork(ctx!.cwd, { ...shell.work(ctx!.cwd), settings, styleChosen: true }); else store.saveDefaults(ctx!.cwd, settings); sync(ctx!); redraw(); },
	};
	function back(): boolean {
		if (s.modal) { const modal = s.modal; close(); if (modal.kind === "ask") modal.cancel?.(); return true; }
		const filter = filterOf(s);
		if (filter.typing || filter.query) { filter.query = ""; filter.typing = false; return true; }
		if (s.style) { const style = s.style; s.style = undefined; go(style.back); style.cancel?.(); return true; }
		if (s.place === "talk" && s.came) { const from = s.came; go(from, true); return true; }
		if (PARENT[s.place]) { go(PARENT[s.place]!); return true; }
		if (ctx && showsItem(c())) { s.listing[s.place] = true; s.sel[s.place] = shell.subject; return true; }
		return false;
	}
	function listScroll(by: number) {
		const m = s.modal;
		if (!isListModal(m)) return;
		const count = modalOptions(m).length;
		m.top = Math.max(0, Math.min(m.top + by, count - m.rows)); s.modalSel = Math.max(m.top, Math.min(s.modalSel, m.top + m.rows - 1, count - 1));
	}
	function activate(rect: Rect | undefined, expand = false) {
		if (!rect) return;
		if (rect.region === "modal") return choose(s, nav, Number(rect.id.slice(4)));
		if (rect.region === "place") return rect.act?.();
		s.sel[s.place] = rect.id; s.reveal = true;
		return expand ? rect.expand?.() : rect.act?.();
	}
	function input(data: string): boolean {
		if (!ctx || !tui) return false;
		frame(c(), nav, last.h);
		const dir = arrow(data), filter = filterOf(s), modal = s.modal;
		if (s.error) { if (matchesKey(data, Key.escape) || matchesKey(data, Key.enter)) dismissError(); else if (dir === "left" || dir === "right") s.error.top = Math.max(0, s.error.top + (dir === "left" ? -1 : 1) * Math.max(1, last.h - 4)); redraw(); return true; }
		if (modal?.kind === "form") formKey(s, nav, data);
		else if (isListModal(modal)) {
			if (modal.filter.typing) filterKey(modal.filter, data);
			else if (matchesKey(data, Key.escape) || data === "b") { if (modal.filter.query) modal.filter.query = ""; else close(); }
			else if (data === "f") modal.filter.typing = true;
			else if (dir) { const n = modalOptions(modal).length; if (n) s.modalSel = dir === "up" || dir === "down" ? (s.modalSel + (dir === "up" ? n - 1 : 1)) % n : Math.max(0, Math.min(n - 1, s.modalSel + (dir === "left" ? -1 : 1) * modal.rows)); }
			else if (matchesKey(data, Key.enter)) run(() => choose(s, nav, s.modalSel));
		} else if (matchesKey(data, Key.escape)) { if (!back()) return false; }
		else if (filter.typing && !modal) filterKey(filter, data);
		else if (data === "i" && !modal) toPrompt(true);
		else if (modal) {
			const n = modalOptions(modal).length;
			if (modal.kind === "ask" && (dir === "left" || dir === "right")) { modal.tab = Math.max(0, Math.min(modal.questions.length, modal.tab + (dir === "left" ? -1 : 1))); s.modalSel = 0; }
			else if (dir === "left" || dir === "right") s.scroll.modal = Math.max(0, (s.scroll.modal ?? 0) + (dir === "left" ? -1 : 1) * Math.max(1, last.h - 4));
			else if ((dir === "up" || dir === "down") && n) s.modalSel = (s.modalSel + (dir === "up" ? n - 1 : 1)) % n;
			else if (matchesKey(data, Key.enter)) run(() => choose(s, nav, s.modalSel));
			else if (data === "k" && modal.kind === "keys") close();
		} else if (data === "b") back();
		else if (data === "f" && listy(c())) filter.typing = true;
		else if (data === "k") askModal({ kind: "keys", here: s.legend });
		else if (data === "?") { if (s.ask) askModal(s.ask); else if (s.place === "task") run(() => answer()); }
		else if (dir) move(s, dir);
		else if (matchesKey(data, Key.enter) || matchesKey(data, Key.tab)) run(() => activate(s.rects.find((r) => r.region === "page" && r.id === s.sel[s.place]), matchesKey(data, Key.tab)));
		else if (/^[a-z0-9]$/.test(data)) {
			const place = PLACES.find(([, label]) => label[0].toLowerCase() === data);
			if (place) visit(place[0]);
			else { const option = s.navRects.find((r) => r.key === data); if (option) run(() => activate(option)); }
		}
		followNote(); redraw(); return true;
	}
	function filterKey(filter: { typing: boolean; query: string }, data: string) {
		if (matchesKey(data, Key.escape)) { filter.query = ""; filter.typing = false; }
		else if (matchesKey(data, Key.enter) || arrow(data) === "down" || arrow(data) === "up") filter.typing = false;
		else if (matchesKey(data, Key.backspace)) filter.query = [...filter.query].slice(0, -1).join("");
		else if (!/[\x00-\x1f\x7f]/.test(data)) filter.query += data;
	}
	function followNote() {
		const id = s.place === "notes" && s.sel.notes?.startsWith("open:") ? s.sel.notes.slice(5) : undefined;
		if (id && id !== followed) { followed = id; void shell.showNote(ctx!, id).catch(failed); }
		else if (!id && followed) { followed = undefined; void shell.clearHighlight().catch(failed); }
	}
	function mouse(event: TuiMouseEvent) {
		if (foreign || !shell.on) return undefined;
		if (s.error) {
			const rect = hit(s.rects.filter((r) => r.region === "modal"), event.x, event.y);
			if (event.type === "wheel") s.error.top = Math.max(0, s.error.top + (event.wheelDelta ?? 0));
			else if (event.type === "click" && event.button === "left") { if (rect?.id === "opt:0") dismissError(); else if (rect?.id === "modal-scroll") s.error.top = Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.error.end); }
			redraw(); return { handled: true };
		}
		if (s.prompt && event.type === "click") { toPrompt(false); if (s.place !== "talk") return { handled: true }; }
		if (event.type === "wheel") {
			const by = event.wheelDelta ?? 0;
			if (isListModal(s.modal)) listScroll(by);
			else if (s.modal) s.scroll.modal = Math.max(0, (s.scroll.modal ?? 0) + by);
			else if (listy(c()) || s.place === "notes") move(s, by < 0 ? "up" : "down");
			else { const side = s.scroll[`${scrollKey(c(), "side")}:left`], key = scrollKey(c(), side !== undefined && event.x >= side ? "side" : "main"); s.scroll[key] = Math.max(0, Math.min((s.scroll[key] ?? 0) + by, s.scroll[`${key}:end`] ?? 0)); }
			followNote(); redraw(); return { handled: true };
		}
		if (event.type !== "click" || event.button !== "left") return undefined;
		const rect = hit(s.rects.filter((r) => !s.modal || r.region === "modal"), event.x, event.y);
		if (rect?.id === "bar" && isListModal(s.modal)) listScroll(Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * (modalOptions(s.modal).length - s.modal.rows)) - s.modal.top);
		else if (rect?.id === "modal-scroll") s.scroll.modal = Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.scroll["modal:end"]);
		else if (rect?.id.startsWith("scroll:")) { const key = scrollKey(c(), rect.id.slice(7)); s.scroll[key] = Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * s.scroll[`${key}:end`]); }
		else if (rect?.id.startsWith("field:") && s.modal?.kind === "form") s.modal.field = Number(rect.id.slice(6)) as 0 | 1;
		else run(() => activate(rect, !!rect?.expand));
		followNote(); redraw(); return { handled: true };
	}
	function render(width: number) { if (!ctx || !tui) return []; last = { w: width, h: chatRows(tui, ctx.ui.getEditorText()) }; const lines = frame(c(width), nav, last.h); queueMicrotask(followNote); return lines; }
	function show() { activated = true; shell.on = true; shell.persist(); handle?.setHidden(false); toPrompt(true); sync(ctx!); redraw(); }
	function hide() { shell.on = false; s.chatScrollbar.setScrollbar("hidden"); shell.persist(); toPrompt(false); handle?.setHidden(true); sync(ctx!); redraw(); }
	function dispose() { s.chatScrollbar.setScrollbar("hidden"); s.pending?.cancel?.(); unsub?.(); unsub = undefined; restoreMouse?.(); restoreMouse = undefined; restoreLayout?.(); restoreLayout = undefined; restorePrompt?.(); restorePrompt = undefined; handle?.hide(); handle = undefined; if (timer) clearInterval(timer); timer = undefined; s.ask?.cancel?.(); tui = undefined; focusConnection = undefined; reportedNavigation = undefined; }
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
	return {
		attach(next: ExtensionContext) {
			dispose(); ctx = next; s = fresh(); foreign = false; followed = undefined; activated = false;
			if (!next.hasUI || next.mode !== "tui") return;
			next.ui.setWidget("pair-host", (t) => {
				tui = t;
				handle = t.showOverlay({ invalidate() {}, render, handleMouse: mouse }, { anchor: "top-left", row: 0, col: 0, width: "100%", nonCapturing: true });
				handle.setHidden(!shell.on);
				restoreLayout = watchLayout(t);
				restoreMouse = watchPromptMouse(t, () => { if (shell.on && !foreign) toPrompt(true); });
				return { invalidate() { redraw(); }, render: () => [], dispose };
			});
			restorePrompt = mutePrompt(next.ui, () => shell.on && !s.prompt && !foreign);
			unsub = next.ui.onTerminalInput((data) => {
				if (foreign || data === "\x1f") return undefined;
				if (s.pending?.cancel && matchesKey(data, Key.escape)) { toPrompt(false); return { consume: true }; }
				if (data === TOGGLE && activated) { if (shell.on) hide(); else show(); return { consume: true }; }
				if (!shell.on) return undefined;
				if (s.error) return input(data) ? { consume: true } : undefined;
				// Pi 1.3's matcher rejects modified Escape; its parser supports it.
				if (parseKey(data) === "shift+escape" && !s.modal) { toPrompt(false); return { consume: true }; }
				if (s.prompt) { setTimeout(redraw, 0); return undefined; }
				if (matchesKey(data, Key.escape) && !next.isIdle() && !s.modal && !filterOf(s).typing) return undefined;
				return input(data) ? { consume: true } : undefined;
			});
			timer = setInterval(() => { s.frame++; if (shell.on && (shell.runs.serving?.open || shell.runs.pending.length)) redraw(); }, 120); timer.unref();
			redraw();
		},
		dispose, refresh: redraw, error: failed,
		/** Permission reasons use Pi's real editor, without turning the answer into a model request. */
		promptInput(next: ExtensionContext, label: string, signal: AbortSignal): Promise<string | undefined> {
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
						setTimeout(() => { if (s === state && generation === shell.generation && s.pending === before.pending) next.ui.setEditorText(before.text); resolve(answer); redraw(); }, 0);
					} else resolve(answer);
					redraw();
				};
				const cancel = () => finish();
				const pending = { label, submit: (text: string) => finish(text), cancel };
				s.pending = pending; s.prompt = true; next.ui.setEditorText("");
				if (!shell.on) next.ui.setWidget("pair-permission-input", [next.ui.theme.fg("muted", safeText(label))]);
				signal.addEventListener("abort", cancel, { once: true }); if (signal.aborted) cancel(); redraw();
			});
		},
		dialog(active: boolean) { if (active) { promptBeforeDialog = s.prompt; s.prompt = true; } else s.prompt = promptBeforeDialog; foreign = active; redraw(); },
		get state() { return s; },
		home: () => shell.on && ctx ? home() : TALK,
		show, hide,
		sent,
		/** Page text is handled; ordinary prompt text remains Pi's input, with its captured home. */
		typed(text: string): boolean {
			if (!s.pending || text.trimStart().startsWith("/")) return false;
			const pending = s.pending; s.pending = undefined; toPrompt(false); run(() => pending.submit(text)); return true;
		},
		beforeWork(then: () => unknown, cancel: () => void): boolean { if (!shell.subject || styleChosen(shell.work(ctx!.cwd))) return false; run(() => withStyle(then)); if (s.style) s.style.cancel = cancel; return true; },
		replied(target: Home) { if (!shell.on || s.modal || s.error || pageKey(s.place, s.task) !== target.key || s.listing[s.place]) { s.unread.add(target.key); } redraw(); },
		async command(command: ExtensionCommandContext, args: string) {
			if (args.startsWith("--session ")) {
				if (!command.isIdle()) throw new Error("Finish or stop the model before opening another session.");
				const request = JSON.parse(args.slice(10)) as { id: string; last?: boolean; start?: boolean; initial?: string }, item = store.entryOf(command.cwd, request.id);
				if (!item) throw new Error("This subject is no longer in the Library.");
				if (request.last && item.sessions.length) return command.switchSession(item.sessions.at(-1)!, { withSession: async (next) => { await next.sendUserMessage("/pair", { expandPromptTemplates: true }); } });
				return command.newSession({ setup: async (manager) => { manager.appendCustomEntry(ENTRY, { on: true, subject: item.id }); }, withSession: async (next) => { await next.sendUserMessage(`/pair${request.start ? ` --start${request.initial ? ` ${JSON.stringify(request.initial)}` : ""}` : ""}`, { expandPromptTemplates: true }); } });
			}
			show();
			if ((args === "--start" || args.startsWith("--start ")) && shell.subject) {
				const item = shell.entry(command.cwd)!; startItem(item);
				if (item.onPlan) dispatch(shell.load(command.cwd).goal, { key: "plan", label: `Plan · ${item.title}`, place: "plan" }, "plan", { subject: item.id, step: "discuss" }, "Outline the plan");
				else if (args.startsWith("--start ")) { const initial: unknown = JSON.parse(args.slice(8)); if (typeof initial !== "string") throw new Error("Invalid work request."); withStyle(() => dispatch(initial)); }
				return;
			}
			if (args.trim()) {
				const item = store.entries(command.cwd).find((item) => item.onPlan && (item.id === `plan:${store.slug(args)}` || item.title.toLowerCase() === args.toLowerCase()));
				if (!item) throw new Error(`No plan called ${args}. Use New plan on Home.`);
				pick(item, "plan");
			} else go("home");
		},
	};
}
