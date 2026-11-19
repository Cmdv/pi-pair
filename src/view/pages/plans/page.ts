/** Plan's list, task cards, and the task's text beside its conversation. */
import { approved, changedSinceApproval, findTask, initialOutlineReady, openQuestions, paragraphs, stateOf, workable, type Plan, type Task } from "../../../core/plans/plan.ts";
import { entries } from "../../../app/workspace/queries.ts";
import { unreadKey } from "../../../app/requests/routing.ts";
import { W, fitTo, spread, wrap, safeText, type Status } from "../../theme/paint.ts";
import { Sheet, back, cards, chips, section, statusText } from "../../components/sheet.ts";
import { isOn, ownsView, planOf, subjectOf, readOnlyPlan, showsItem, type Ctx, type Nav } from "../../shell/state.ts";
import { addItem, placeList } from "../../components/library.ts";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { openTalk, talkRail, talkToggle } from "../../components/task-layout.ts";
import { scrollKey } from "../../shell/navigation.ts";
import { paletteFor } from "../../theme/palette.ts";
import { workBusy } from "../work/page.ts";
import { liveActivity, mountActivity } from "../../conversation/activity.ts";
import type { PlanningNotice } from "../../../app/plans/recovery.ts";

/** Approval belongs to the Plan; delivery progress belongs to each independent Work. */
function approvalProgress(c: Ctx, plan: Plan, w: number): string[] {
	const count = plan.tasks.filter((task) => task.done || approved(task)).length;
	const label = c.p.fg("muted", `${count} of ${plan.tasks.length} approved`), meter = c.p.meter(count, plan.tasks.length, 10);
	return (W(label) + 11 <= w - 2 ? [`${label} ${meter}`] : [...wrap(label, w - 2), meter]).map((line) => ` ${line}`);
}
function planNotice(c: Ctx): string[] {
	const item = subjectOf(c)!;
	const notice = !item.open ? "Plan closed" : item.used ? "Plan in use" : !ownsView(c) ? "Preview" : undefined;
	return notice ? wrap(c.p.fg("dim", notice), c.w - 2).map((line) => ` ${line}`) : [];
}
/** A live, pre-task decision stays actionable even when the Plan conversation is folded. */
function waitingPlanAsk(c: Ctx) {
	if (!ownsView(c)) return;
	const ask = c.s.ask, run = c.shell.runs.serving;
	// The first outline may be sent from the New Plan flow before the Plan page becomes its message home.
	return ask && (ask.home.key === "plan" || run?.scope.step === "outline" && run.scope.subject === subjectOf(c)?.id) ? ask : undefined;
}
function planningRecovery(c: Ctx, nav: Nav, sheet: Sheet, plan: Plan, width: number, task?: Task): void {
	const id = subjectOf(c)?.id;
	if (!id) return;
	const notice: PlanningNotice | undefined = c.shell.planningRecovery.get(c.ctx.cwd, id, task?.id)
		?? (!task || !initialOutlineReady(plan) ? c.shell.planningRecovery.get(c.ctx.cwd, id) : undefined);
	if (!notice) return;
	const scope = notice.task ? plan.tasks.find((item) => item.id === notice.task) : undefined;
	const drafts = plan.tasks.filter((item) => item.text.trim()).length, answers = plan.tasks.reduce((count, item) => count + item.questions.filter((q) => q.answer !== undefined).length, 0);
	const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
	const saved = scope ? `task name and ${scope.text.trim() ? "draft text" : "no draft text yet"}; ${count(scope.questions.filter((q) => q.answer !== undefined).length, "recorded answer")}`
		: `${count(plan.tasks.length, "task")}, ${count(drafts, "draft text")}, ${count(answers, "recorded answer")}; Plan goal`;
	const operation = notice.kind === "outline" ? "Initial outlining" : notice.task ? `Task ${notice.task} drafting` : "Plan drafting";
	const destination = notice.kind === "outline" ? task ? "Return to this Plan and use its prompt" : "Use this Plan's prompt" : notice.task ? "Use this task's prompt" : "Use this Plan's prompt";
	const cue = `${ownsView(c) ? destination : "Activate this Plan, then use its prompt"} to request a fresh continuation. Nothing retries automatically.`;
	sheet.add(["", ...wrap(c.p.fg("warning", `⚠ ${notice.kind === "outline" ? "Initial outline incomplete · " : ""}${operation} ${notice.reason === "failed" ? "failed" : "stopped"} · Saved: ${saved}`), width - 2).map((line) => ` ${line}`),
		...wrap(c.p.fg("dim", cue), width - 2).map((line) => ` ${line}`)]);
	chips({ ...c, w: width }, sheet, ["Details", "Dismiss"], (label) => {
		if (label === "Dismiss") { c.shell.planningRecovery.dismiss(c.ctx.cwd, id, notice.task); c.redraw(); return; }
		nav.modal({ kind: "choice", title: `${operation} · ${notice.reason}`, reading: true,
			text: `${notice.detail}\n\nSaved: ${saved}.\n\n${cue}\nDismissing this notice does not change saved work or grant request authority.`, options: [["Close", () => {}]] });
	}, { id: `recovery:${notice.task ?? "plan"}`, plain: true });
}
function planClarification(c: Ctx, nav: Nav, sheet: Sheet, width: number): void {
	const ask = waitingPlanAsk(c);
	if (!ask) return;
	const q = ask.questions[ask.tab] ?? ask.questions[0];
	sheet.add(["", section({ ...c, w: width }, "Clarification waiting", "Answer before the outline continues"),
		...wrap(c.p.fg("text", safeText(q.question)), width - 4).map((line) => `  ${line}`)]);
	chips({ ...c, w: width }, sheet, ["Answer clarification"], () => nav.modal(ask), { id: "clarification", keys: { "Answer clarification": "?" }, plain: true });
	sheet.add(wrap(c.p.fg("dim", "Selections stay local until Send answers. Closing or skipping makes no decision."), width - 4).map((line) => `  ${line}`));
}

export function taskStatus(c: Ctx, task: Task, outlining = false): Status {
	const own = ownsView(c), run = own ? c.shell.runs.serving ?? c.shell.runs.pending[0] : undefined, queued = own ? c.shell.queue.items.filter((item) => item.task === task.id || item.home.key === `task:${task.id}`).length : 0;
	const drafting = stateOf(task) === "drafting", planning = run?.purpose === "plan";
	if (run?.open && run.scope.task === task.id && (!planning || !run.planWritten.has(task.id))) return {
		glyph: "○", word: `${drafting ? "drafting" : "working"}${queued ? ` · ⏳ ${queued} queued` : ""}`, tone: "warning" };
	if (drafting && run?.open && planning && run.scope.subject === c.shell.subject && (!run.scope.task || run.scope.task === task.id)) return { glyph: "○", word: "drafting", tone: "warning" };
	if (queued) return { glyph: "⏳", word: `${queued} queued`, tone: "warning" };
	if (own && c.s.unread.has(unreadKey({ key: `task:${task.id}`, subject: subjectOf(c)?.id }))) return { glyph: "●", word: "new reply", tone: "notice" };
	if (task.done || approved(task)) return { glyph: "✓", word: "task approved", tone: "success" };
	if (changedSinceApproval(task)) return { glyph: "○", word: "changed · Accept again", tone: "muted" };
	if (outlining && !drafting) return { glyph: "○", word: "draft saved · outlining", tone: "muted" };
	return drafting ? { glyph: "○", word: "waiting for draft", tone: "muted" } : { glyph: "○", word: "ready to discuss", tone: "accent" };
}
/** A task card's status and question count: a task that is only waiting to be discussed says how many questions wait for you
 * instead, and every card says how many you answered (or that it has none). */
function taskCard(c: Ctx, task: Task, outlining: boolean): { status: Status; note: string } {
	const { p } = c, status = taskStatus(c, task, outlining), open = openQuestions(task).length, answered = task.questions.length - open;
	if (outlining) return { status, note: "" };
	const ask = !!open && status.word === "ready to discuss", dot = p.fg("dim", " · ");
	const note = !task.questions.length ? p.fg("dim", "no questions") : [open && !ask ? p.fg("warning", `${plural(open)} to answer`) : "", answered ? p.fg("dim", `${answered} answered`) : ""].filter(Boolean).join(dot);
	return { status: ask ? { glyph: "", word: `${plural(open)} to answer`, tone: "warning" } : status, note };
}
export function planPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "plan");
	const { p, s, w, shell, ctx } = c, entry = subjectOf(c)!, plan = planOf(c), sheet = new Sheet(), own = ownsView(c), talk = planTalk(c);
	const lw = !own ? w : !talk ? w - FOLDED : w >= 80 ? w - Math.floor(w * 0.36) - 2 : w, left = { ...c, w: lw };
	const linked = entries(ctx.cwd).filter((item) => item.kind === "work" && item.planId === entry.id), outlining = !initialOutlineReady(plan);
	const readOnly = readOnlyPlan(c);
	const working = own && [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === entry.id && run.scope.step === "outline");
	const recovery = shell.planningRecovery.get(ctx.cwd, entry.id);
	const phase = waitingPlanAsk(c) && outlining ? "Waiting for your clarification before continuing the initial outline."
		: working ? "Outlining the initial task set…" : "Initial outline incomplete · Ask Pair to continue from this Plan.";
	sheet.add([...(outlining ? [] : approvalProgress(c, plan, lw)), ...planNotice(left), "",
		...wrap(p.fg("muted", safeText(plan.goal)), lw - 2).map((line) => ` ${line}`), "",
		...((outlining && !recovery || plan.initialOutline === "ready") ? [...wrap(p.fg(outlining ? "warning" : "accent", outlining ? phase : "Initial task set ready · Open a task to discuss its draft."), lw - 2).map((line) => ` ${line}`), ""] : [])]);
	planningRecovery(c, nav, sheet, plan, lw);
	if (outlining) planClarification(c, nav, sheet, lw);
	sheet.add([section(left, "Tasks", outlining ? plan.tasks.length ? "Open to browse drafts" : "" : "Enter opens a task")]);
	if (!plan.tasks.length && !outlining && !liveActivity(c)) sheet.add([` ${p.fg("muted", "No tasks yet. Ask Pair to outline them in the prompt.")}`, ""]);
	cards(c, sheet, plan.tasks.map((task) => ({ id: `task:${task.id}`, title: `${task.id}  ${task.name}`, ...taskCard(c, task, outlining), text: "",
		act: () => { s.task = task.id; if (outlining) s.prompt = false; if (s.routes?.plan) s.routes.plan.taskId = task.id; nav.go("task"); } })), lw - 1);
	if (!outlining || linked.length) {
		sheet.add(["", section(left, "Linked work", String(linked.length))]);
		if (!linked.length) sheet.add([` ${p.fg("dim", "No linked work yet.")}`]);
		for (const item of linked) addItem(left, sheet, nav, item, lw, "plan");
	}
	sheet.fixed = new Sheet();
	const busy = workBusy(c) || shell.checking, start = linked.length ? "Start another work item" : "Start work";
	const addTask = () => {
		const origin = shell.subject, generation = shell.generation, owner = shell.entry(ctx.cwd);
		const originBinding = entry.used && owner ? shell.runtime(ctx.cwd).capture({ owner: owner.kind === "work" ? { kind: "work", workId: owner.id } : { kind: "plan", planId: owner.id }, operation: "progress" }) : undefined;
		if (entry.used && plan.closed) ctx.ui.notify("Adding complete tasks will disclose and reopen only this Plan, not any Work or implementation scope.", "info");
		nav.type("Add task", (text) => {
			if (origin !== shell.subject || generation !== shell.generation) throw new Error("The originating session changed while preparing additions. Make a fresh explicit request.");
			if (originBinding) shell.runtime(ctx.cwd).validate(originBinding);
			if (entry.used) shell.dispatch(ctx, `Append only complete, approved additions for this explicit request. Preserve all existing Plan and Work state:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan", subject: entry.id }, "plan", { subject: entry.id, planId: entry.id, step: "append", appendRevision: plan.revision }, `Add task · ${text}`);
			else shell.dispatch(ctx, `Add a task for this request, then draft its text and any open questions:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan" }, "plan", { subject: shell.subject, step: "discuss" }, `Add task · ${text}`);
		});
	};
	const canAdd = !outlining && (!readOnly || entry.used && !!shell.entry(ctx.cwd));
	const more = () => {
		const options: [string, () => unknown][] = [["View plan file", () => nav.work("Show plan file")]];
		// Used-Plan additions retain their separate, explicit reopen disclosure.
		if (plan.closed && canAdd) options.push(["Add task", addTask]);
		if (!plan.closed && !busy) options.push(["Close plan", () => nav.work("Close plan")]);
		if (!linked.length && !busy) options.push(["Delete plan", () => nav.work("Delete plan")]);
		nav.modal({ kind: "choice", title: "Plan actions", text: "", options, keys: { "View plan file": "v", "Add task": "a", "Close plan": "e", "Delete plan": "d" } });
	};
	const labels = [
		...(!busy ? plan.closed ? ["Reopen plan"] : workable(plan) ? [start] : [] : []),
		...(!plan.closed && !entry.used && !ownsView(c) && !busy ? ["Edit plan"] : []),
		...(!plan.closed && canAdd ? ["Add task"] : []),
		"More…", "Back",
	];
	chips(left, sheet.fixed, labels, (label) => label === "Edit plan" ? nav.openItem(entry) : label === "Back" ? nav.back() : label === "More…" ? more() : label === "Add task" ? addTask() : nav.work(label),
		{ keys: { [start]: "s", "Edit plan": "e", "Add task": "a", "Reopen plan": "r", Back: "b", "More…": "m" }, plain: true });
	if (own) attachTalk(c, nav, sheet, "plan", lw, w >= 80 ? w - Math.floor(w * 0.36) - 2 : w, EMPTY());
	mountActivity(c, sheet, nav);
	return sheet;
}
/** A Plan's and its tasks' conversation starts folded and opens only when you ask (] or a click on its rail); the choice holds
 * on every Plan page until you leave Pair. */
export const planTalk = (c: Pick<Ctx, "s">) => c.s.planChat ?? false;
/** Columns a folded conversation's rail takes from the page. */
const FOLDED = 3;
/** What an empty conversation is for. */
const EMPTY = (task?: Task) => task
	? `Talk about task ${task.id} here. Pair can reword the task, ask you questions or look through the code to answer. It won't change your files.`
	: "Talk about the plan here. Pair can add and reword tasks, ask you questions or look through the code to answer. It won't change your files.";
/** The page's conversation: beside the page (`left` wide) where it fits, else below it; folded by ] to a rail of message blocks
 * at the right edge, laid out where its messages sit when open (`opened` is the page's width then). */
function attachTalk(c: Ctx, nav: Nav, sheet: Sheet, key: string, left: number, opened: number, empty: string, below = c.w): void {
	const { s } = c;
	if (!planTalk(c)) {
		const side = opened < c.w ? { top: s.scroll[scrollKey(c, "side")], end: s.scroll[`${scrollKey(c, "side")}:end`] } : {};
		sheet.side = talkRail(c, nav, [key], null, opened < c.w ? c.w - opened : c.w, side, true); sheet.split = left; return;
	}
	if (left < c.w) { sheet.side = openTalk(c, nav, [key], c.w - left, null, "Conversation", empty); sheet.split = left; return; }
	// Below the page (`below` wide), the ] keeps to the rail's column.
	const talk = openTalk(c, nav, [key], below, null, "Conversation", empty), toggle = talkToggle(c, nav, below, false, "Conversation"), y = sheet.lines.length + 1;
	sheet.add(["", toggle.line, ...talk.sticky.slice(1), ...talk.lines]); sheet.take(talk, 0, y + talk.sticky.length, below);
	sheet.rects.push({ ...toggle.rect, y });
}
const plural = (n: number) => `${n} question${n === 1 ? "" : "s"}`;
/** The one fixed place under a task's text that says what comes next: the questions waiting for you (one Answer walks them all),
 * else Accept once the outline and brief read right. Learning's Now line does the same job. */
function taskDock(c: Ctx, nav: Nav, dock: Sheet, task: Task, w: number, busy: boolean, links: (into: Sheet, w: number) => void) {
	const { p, s } = c, open = openQuestions(task), ask = s.ask?.home.key === `task:${task.id}` ? s.ask : undefined;
	const recorded = task.questions.filter((q) => q.answer !== undefined).length;
	const left = open.length + (ask?.questions.length ?? 0), head = (label: string) => `${p.bold(p.fg("accent", label))}  `;
	const line = (label: string, text: string, extra = "") => dock.add(["", ...wrap(text, Math.max(8, w - W(label) - W(extra) - 4))
		.map((part, i) => ` ${i ? " ".repeat(W(label) + 2) : head(label)}${p.fg("text", part)}${i ? "" : extra}`)]);
	// Saved research and the full brief are available in readers beside the action, or beneath it where space is tight.
	const button = (label: string, key: string, act: () => void) => {
		chips({ ...c, w }, dock, [label], act, { id: "dock", keys: { [label]: key }, bordered: true });
		const rect = dock.rects.at(-1)!, end = rect.x + rect.w + 2, beside = new Sheet();
		links(beside, Math.max(1, w - end));
		if (beside.lines.length === 1 && end + W(beside.lines[0].trimEnd()) <= w) {
			dock.lines[rect.y + 1] = `${truncateToWidth(dock.lines[rect.y + 1], end, "")}${beside.lines[0]}`; dock.take(beside, end, rect.y + 1, w - end);
		} else { const below = new Sheet(), y = dock.lines.length; links(below, w); dock.add(below.lines); dock.take(below, 0, y, w); }
	};
	if (busy) { line("Next", "Pair is refining this task's outline and brief. Review the saved draft after the request finishes."); links(dock, w); return; }
	if (left) {
		const dots = `  ${[...Array(recorded).fill(p.fg("success", "●")), ...Array(left).fill(p.fg("dim", "○"))].join("")}`;
		line("For you", recorded ? `${recorded} recorded · ${plural(left)} left` : `${plural(left)} to answer`, dots);
		const label = recorded ? `Answer ${plural(left)}` : `Answer question${left === 1 ? "" : "s"}`, first = ask ? ask.questions[0]?.question : open[0]?.q;
		// The first question, so you know what Answer opens.
		if (first) { const lines = wrap(`Next: ${safeText(first)}`, w - 4); dock.add((lines.length > 2 ? [lines[0], truncateToWidth(lines.slice(1).join(" "), w - 4, "…")] : lines).map((part) => ` ${p.fg("dim", part)}`)); }
		return button(label, "?", () => ask ? nav.modal(ask) : nav.answer());
	}
	if (approved(task)) { links(dock, w); return; }
	if (!task.text.trim() || !task.brief?.trim()) { line("Next", "Save the task outline and implementation brief, then review both before Accept."); links(dock, w); return; }
	line("Next", recorded ? `${recorded} answer${recorded === 1 ? "" : "s"} recorded · Review them, the outline and brief before Accept.` : "Review the outline and implementation brief, then Accept.");
	if (recorded) chips({ ...c, w }, dock, ["Review saved answers"], () => {
		const answers = task.questions.map((q) => q.answer === undefined ? null : { answer: q.answer, typed: false });
		nav.modal({ kind: "ask", saved: true, reviewOnly: true, title: "Saved task answers", home: { key: `task:${task.id}`, label: task.name, place: "task" },
			questions: task.questions.map((q) => ({ label: q.id, question: q.q, options: q.options })), tab: 0, answers: [...answers], recorded: answers, done: () => {} });
	}, { id: "review-answers", keys: { "Review saved answers": "v" }, plain: true });
	button("Accept", "a", () => nav.approve());
}
/** Opens another of the Plan's tasks on the task page, from its top. */
export function showTask(c: Pick<Ctx, "s">, id: string) {
	const { s } = c;
	s.task = id; if (s.routes?.plan) s.routes.plan.taskId = id;
	delete s.scroll["task:main"]; delete s.scroll["task:side"]; delete s.scroll["task:side:fixed"];
}
/** A task page's list of the Plan's tasks, left of the task; [ folds it to a rail of numbers, and it folds on its own where the
 * task's text would get too narrow beside it. */
const TASKS = { min: 22, max: 30 }, TEXT = 36, RAIL = 5;
/** An open conversation beside a task takes 40% of what the task list leaves: the task's text keeps the larger share. */
const talkWidth = (w: number, list: number) => Math.max(32, Math.floor((w - list - 2) * 0.4));
export function taskPanels(c: Pick<Ctx, "s" | "w">, talk = planTalk(c)): { list: "open" | "rail"; listW: number } {
	const { w, s } = c, listW = Math.min(TASKS.max, Math.max(TASKS.min, Math.floor(w * 0.22))), chat = talk && w >= 80 ? talkWidth(w, listW) + 2 : FOLDED;
	return { list: !s.foldTasks && listW + 2 + TEXT + chat <= w ? "open" : "rail", listW };
}
function taskColumn(c: Ctx, nav: Nav, sheet: Sheet, plan: Plan, open: Task, folded: boolean) {
	const { p } = c, w = Math.max(3, c.w), key = p.bold(p.fg("key", "["));
	sheet.sticky = [folded ? ` ${key}` : `${fitTo(` ${p.bold(p.fg("pageHeading", "Tasks"))}`, w - 2)}${key}`, ""];
	sheet.stickyRects = [{ id: "fold:cards", x: folded ? 1 : w - 2, y: 0, w: 1, h: 1, region: "page", mouseOnly: true, act: () => nav.fold("cards") }];
	for (const task of plan.tasks) {
		const id = `ptask:${task.id}`, here = task.id === open.id, on = isOn(c, id), status = taskStatus(c, task, !initialOutlineReady(plan));
		// The open task is marked blue; the keyboard's place amber, as everywhere.
		const mark = on ? p.fg("controlFocus", "▌") : here ? p.fg("muted", "▌") : " ", act = () => { if (!here) showTask(c, task.id); };
		if (folded) { sheet.add([`${mark}${p.fg(status.tone, [...status.glyph][0] ?? "○")} ${p.fg(here ? "text" : "muted", task.id)}`], id, act); sheet.rects.at(-1)!.current = here; sheet.add([""]); continue; }
		const asks = openQuestions(task).length, lead = `${p.fg(status.tone, status.glyph)} ${p.fg(here ? "text" : "muted", task.id)} `, hang = " ".repeat(W(lead)), room = Math.max(4, w - 2 - W(lead));
		sheet.add([...wrap(safeText(task.name), room).slice(0, 2).map((line, i) => `${mark}${i ? hang : lead}${here ? p.bold(p.fg("text", line)) : p.fg("text", line)}`),
			`${mark}${hang}${asks && status.word === "ready to discuss" ? p.fg("warning", truncateToWidth(`${asks} to answer`, room, "…")) : p.fg("dim", truncateToWidth(status.word, room, "…"))}`], id, act);
		sheet.rects.at(-1)!.current = here;
		sheet.add([""]);
	}
}
export function taskPage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w, shell, ctx } = c, plan = planOf(c), task = findTask(plan, s.task ?? ""), sheet = new Sheet();
	if (!task) { sheet.add([` ${p.fg("warning", "This task is no longer in the plan.")}`]); back(c, sheet, nav, [], () => {}); return sheet; }
	const outlining = !initialOutlineReady(plan), own = ownsView(c), talk = own && !outlining && planTalk(c), readOnly = readOnlyPlan(c) || !!task.done || outlining;
	// The Plan's tasks sit in a list left of the task (or a rail of numbers), the conversation right of it (or a rail of messages).
	const list = taskPanels(c), railW = list.list === "open" ? list.listW : RAIL, opened = w >= 80 ? w - talkWidth(w, railW) - 2 : w;
	const full = !own || outlining ? w : talk ? opened : w - FOLDED, lw = full - railW - 2;
	const rail = new Sheet(); taskColumn({ ...c, w: railW }, nav, rail, plan, task, list.list === "rail"); sheet.rail = rail; sheet.railW = railW;
	const title = p.fg("pageHeading", safeText(task.name)), status = liveActivity(c) ? "" : statusText(c, taskStatus(c, task, outlining));
	const heading = W(title) + W(status) + 3 <= lw ? [spread(` ${title}`, `${status} `, lw)] : [...wrap(title, lw - 2).map((line) => ` ${line}`), ` ${status}`];
	sheet.sticky = [...(outlining ? [] : approvalProgress(c, plan, lw)), ...planNotice({ ...c, w: lw }), "", ...heading, ""];
	if (outlining) {
		sheet.add([...wrap(p.fg("warning", "Initial task set incomplete · Browse this draft now; discuss or answer it when the set is ready."), lw - 4).map((line) => `  ${line}`), ""]);
		planClarification(c, nav, sheet, lw);
	}
	planningRecovery(c, nav, sheet, plan, lw, task);
	// Each paragraph is a place for the arrows, marked by the same bar as a chosen message, a cell clear of the text; the
	// paragraphs the model's last change wrote sit on a light green band, edged like a message, until it changes the text again.
	const bar = p.fg("controlFocus", "▌"), changed = paletteFor(c.t).changed, edge = c.t.style("▐", { fg: changed });
	if (!task.text) sheet.add([`    ${p.fg("dim", readOnly ? "No task text saved." : "No text yet: talk about the task in the prompt.")}`, ""]);
	for (const [i, para] of paragraphs(task.text).entries()) {
		const id = `para:${task.id}:${i}`, mark = isOn(c, id) ? bar : " ", fresh = !task.done && !approved(task) && task.fresh?.includes(i);
		sheet.add(wrap(p.fg("text", safeText(para)), lw - 6).map((line) => fresh ? ` ${mark}${edge}${p.surface(` ${line}`, lw - 4, changed)}` : ` ${mark}  ${line}`), id);
		sheet.add([""]);
	}
	const drafting = ownsView(c) && [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === subjectOf(c)?.id && run.scope.task === task.id);
	const queuedDraft = ownsView(c) && shell.queue.items.some((item) => item.task === task.id);
	if (task.questions.length) sheet.add([section({ ...c, w: lw }, "Questions & answers", `${task.questions.length - openQuestions(task).length} recorded · ${openQuestions(task).length} outstanding`), "",
		...task.questions.flatMap((q) => [...wrap(p.bold(p.fg("text", safeText(`${q.id} · ${q.q}`))), lw - 4).map((line) => `  ${line}`),
			...q.options.flatMap((option) => wrap(p.fg("muted", safeText(`• ${option}`)), lw - 6).map((line) => `    ${line}`)),
			...wrap(p.fg("muted", safeText(q.answer ?? "Not answered")), lw - 4).map((line) => `  ${line}`), ""])]);
	if (task.brief?.trim()) sheet.add([section({ ...c, w: lw }, "Implementation brief", readOnly || plan.closed ? "Saved brief" : "Review before Accept"), "",
		...paragraphs(task.brief).flatMap((para) => [...wrap(p.fg("text", safeText(para)), lw - 4).map((line) => `  ${line}`), ""])]);
	const next = plan.tasks.length > 1 ? ["Next task"] : [];
	const entry = subjectOf(c)!, canAnswerPreview = !outlining && !own && !s.previewProject && !entry.used && entry.open && !task.done && openQuestions(task).length > 0;
	const answerLabel = `Answer question${openQuestions(task).length === 1 ? "" : "s"}`;
	const labels = canAnswerPreview ? [answerLabel, ...next] : readOnly || plan.closed ? next : ["Ask", ...next];
	sheet.fixed = new Sheet();
	// Under the task's text, level with it: what comes next, then the task's research and brief.
	const dock = new Sheet(), dockW = lw;
	const references = ([["Research", task.research], ["Implementation brief", task.brief]] as const).filter(([, text]) => text?.trim());
	// Level with the dock's "Next": chips start one column in, so their row is drawn one column to the left.
	const links = (into: Sheet, width: number) => {
		if (!references.length) return;
		const row = new Sheet(), y = into.lines.length;
		chips({ ...c, w: width + 1 }, row, references.map(([title]) => title), (title) => {
			const text = references.find(([label]) => label === title)?.[1];
			if (text) nav.modal({ kind: "choice", title, text, reading: true, options: [["Close", () => {}]], keys: { Close: "esc" } });
		}, { id: "reference", keys: { Research: "r", "Implementation brief": "e" }, plain: true });
		into.add(row.lines.map((line) => line.slice(1))); into.take(row, -1, y, width);
	};
	if (own && !readOnly && !plan.closed) taskDock(c, nav, dock, task, dockW, drafting || queuedDraft, links); else links(dock, dockW);
	if (dock.lines.length) sheet.aboveFooter = dock;
	back({ ...c, w: full }, sheet.fixed, nav, labels, (label) => label === answerLabel ? nav.answer() : label === "Ask" ? nav.type(`Task ${task.id} · ${task.name}`, (text) => shell.dispatch(ctx, text, { key: `task:${task.id}`, label: `Task ${task.id} · ${task.name}`, place: "task" }, "plan", { subject: shell.subject, task: task.id, step: "discuss" }))
		: (() => { showTask(c, plan.tasks[(plan.tasks.indexOf(task) + 1) % plan.tasks.length].id); s.sel.task = undefined; })(),
	dock.rects.flatMap((r) => r.key ? [r.key] : [])); // The footer's letters never repeat the dock's (Accept keeps a, so Ask takes s).
	if (own && !outlining) attachTalk(c, nav, sheet, `task:${task.id}`, full, opened, EMPTY(task), lw);
	mountActivity(c, sheet, nav);
	return sheet;
}
