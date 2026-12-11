/** Plan's list, task cards, and the task's text beside its conversation. */
import { approved, findTask, initialOutlineReady, openQuestions, paragraphs, workable, type Plan, type Task } from "../../../core/plans/plan.ts";
import { entries, projectEntries, planTalk as savedPlanTalk } from "../../../app/workspace/queries.ts";
import type { Said } from "../../../app/conversation.ts";
import { SPIN, W, fitTo, wrap, safeText, type Status } from "../../theme/paint.ts";
import { paletteFor } from "../../theme/palette.ts";
import { taskLabel } from "../../../app/requests/task-status.ts";
import type { ActionPanel } from "../../components/action-panel.ts";
import { Sheet, chips, hot, section, statusText, NEW_WORK_KEY, NEW_WORK_HINT } from "../../components/sheet.ts";
import { isOn, ownsView, planOf, subjectOf, showsItem, viewSnapshot, type Ctx, type Nav } from "../../shell/state.ts";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { openTalk } from "../../components/task-layout.ts";
import { workBusy } from "../work/page.ts";
import { outlineActivity, taskActivityStrip } from "./activity.ts";
import { briefBlock } from "./brief.ts";
import { planQuestionBlock } from "./questions.ts";
import { planActivity } from "../../conversation/activity.ts";
import { workspaceColumns, workspaceList, wideTalkLeft, foldedPanel, centreHeading, centreFocused, ruledHeading, sideWidth, shortTaskName } from "../../components/workspace-layout.ts";
import { isLabel, stateMark } from "../../components/status.ts";

/** An introduction to an empty discussion, not a notice to append after someone's message. */
function emptyPlanChat(c: Ctx, task?: Task): string {
	const item = subjectOf(c)!, topic = task ? `task ${task.id}` : "the plan";
	const intro = `Talk about ${topic} ${item.open ? "here" : "in Pi"}.`;
	const state = [!ownsView(c) && "Preview", !item.open && "Plan finished", item.used && "Plan in use"].filter(Boolean).join(" · ");
	const guidance = !item.open ? "Prompts open Pi, not Plan drafting. Reopen before editing; New task can reopen only this Plan after confirmation."
		: item.used ? "Task edits and new drafts are shared with linked Works. Accept new tasks before starting them in a Work."
		: `Pair can ${task ? "reword the task" : "add and reword tasks"}, ask you questions or look through the code to answer.`;
	return [intro, state, guidance].filter(Boolean).join("\n\n");
}
/** A live, pre-task decision stays actionable even when the Plan conversation is folded. */
function waitingPlanAsk(c: Ctx) {
	if (!ownsView(c)) return;
	const ask = c.s.ask, run = c.shell.runs.serving;
	// The first outline may be sent from the New Plan flow before the Plan page becomes its message home.
	return ask && (ask.home.key === "plan" || run?.scope.step === "outline" && run.scope.subject === subjectOf(c)?.id) ? ask : undefined;
}
function planClarification(c: Ctx, nav: Nav, sheet: Sheet, width: number): void {
	const ask = waitingPlanAsk(c);
	if (!ask) return;
	const q = ask.questions[ask.tab] ?? ask.questions[0];
	sheet.add(["", section({ ...c, w: width }, "Clarification waiting", "Answer before the outline continues"),
		...wrap(c.p.fg("text", safeText(q.question)), width - 4).map((line) => `  ${line}`)]);
	chips({ ...c, w: width }, sheet, ["Questions"], () => nav.modal(ask), { id: "clarification", keys: { Questions: "?" }, plain: true });
	sheet.add(wrap(c.p.fg("dim", "Submit answers sends your choices to Pair."), width - 4).map((line) => `  ${line}`));
}

/** The task list and title share these labels. A version you accepted stays Accepted even if a later update failed; that failure
 * and its recovery controls remain available without holding Activity open. */
export function taskStatus(c: Ctx, task: Task, outlining = false): Status {
	const subject = subjectOf(c)?.id;
	const live = [c.shell.runs.serving, ...c.shell.runs.pending].some((run) => run?.open && run.scope.subject === subject && (run.scope.task === task.id || outlining && run.scope.step === "outline"));
	if (live) return { glyph: SPIN[c.s.frame % SPIN.length], word: "Drafting…", tone: "workTeal" };
	if (approved(task)) return { glyph: "✓", word: "Accepted", tone: "success" };
	const activity = planActivity({ ...c, s: { ...c.s, place: "task", task: task.id } });
	if (activity.error) return { glyph: "!", word: "Interrupted", tone: "error" };
	const open = openQuestions(task).length, pending = Object.keys(task.pendingAnswers ?? {}).length;
	if (open) return { glyph: "●", word: `${open} to answer`, tone: "warning" };
	if (pending) return { glyph: "●", word: `${pending} not submitted`, tone: "warning" };
	return !task.text.trim() || !task.brief?.trim() ? { glyph: "○", word: "Not drafted", tone: "muted" } : { glyph: "◆", word: "Ready to accept", tone: "accent" };
}
function canChangeOrder(c: Ctx, plan: Plan) {
	return ownsView(c) && c.shell.entry(c.ctx.cwd)?.kind === "plan" && !plan.closed && initialOutlineReady(plan) && plan.tasks.length > 1 && !workBusy(c) && !c.shell.checking;
}
function changeOrder(c: Ctx, nav: Nav, plan: Plan) {
	const id = subjectOf(c)!.id, order = [...plan.tasks];
	const modal: ActionPanel & { helpTopic: "dialog:plan-order" } = { kind: "action-panel", helpTopic: "dialog:plan-order", title: "Change task order", caption: "Select a task, then move it up or down. Only Save order changes the Plan.", selected: Math.max(0, order.findIndex(t => t.id === c.s.task)), items: [], closeLabel: "Cancel" };
	function move(from: number, delta: number) {
		const to = from + delta, task = order[from];
		order.splice(from, 1); order.splice(to, 0, task); modal.selected = to;
		// Keep the button focused for repeated moves, unless the task has reached that end.
		c.s.modalSel = order[to + delta] ? order.length + (delta < 0 ? 0 : 1) : to;
		c.s.reveal = true; refresh();
	}
	function refresh() {
		modal.items = order.map((task, i) => ({
			label: `${i + 1}. ${task.name}`,
			detail: `Task ${task.id} · Position ${i + 1} of ${order.length}. Saving updates every linked Work and stops older Plan requests. IDs, approvals and progress stay the same.`,
			buttons: [-1, 1].map(delta => ({ label: delta < 0 ? "Move up" : "Move down", keepOpen: true, disabled: !order[i + delta], run: () => move(i, delta) })),
		}));
		modal.footer = [{ label: "Save order", disabled: order.every((t, i) => t.id === plan.tasks[i].id), run: () => c.shell.reorderPlan(c.ctx, order.map(t => t.id), id, plan.revision).catch(nav.error) }];
	}
	refresh(); nav.modal(modal);
}
export function planPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) throw new Error("Choose a Plan on Home first.");
	const plan = planOf(c);
	if (!plan.tasks.some((task) => task.id === c.s.task)) c.s.task = plan.tasks[0]?.id;
	if (c.s.task) {
		// Land on the displayed row, but keep the Plan-wide prompt until you browse another task or open one.
		if (!c.s.sel.plan && workspaceColumns(c).listW) { c.s.sel.plan = `ptask:${c.s.task}`; c.s.listFocus = true; }
		return taskPage(c, nav);
	}
	const sheet = new Sheet(), cols = workspaceColumns(c, true, planTalk(c));
	sheet.add([c.p.bold(c.p.fg("pageHeading", "Goal")), ...wrap(c.p.fg("text", safeText(plan.goal)), cols.centre - 2), "", c.p.fg("muted", "No tasks yet. Discuss the Plan in the prompt.")]);
	outlineActivity({ ...c, w: cols.centre }, nav, sheet);
	planClarification(c, nav, sheet, cols.centre);
	attachPlanPanels(c, nav, sheet);
	planFooter(c, nav, sheet);
	return sheet;
}
function planFooter(c: Ctx, nav: Nav, sheet: Sheet): void {
	const { shell, ctx } = c, entry = subjectOf(c)!, plan = planOf(c), outlining = !initialOutlineReady(plan), left = { ...c, w: Math.max(1, c.w - 2) };
	sheet.fixed = new Sheet();
	const busy = workBusy(c) || shell.checking, create = "New work";
	const addTask = (before?: string) => {
		const origin = shell.subject, generation = shell.generation, owner = shell.entry(ctx.cwd);
		if (!owner || (owner.kind === "plan" ? owner.id !== entry.id : owner.planId !== entry.id)) throw new Error("Open this Plan or a linked Work before requesting additions.");
		if (before && !plan.tasks.some((task) => task.id === before)) throw new Error("The chosen insertion point is no longer in this Plan.");
		const originBinding = shell.runtime(ctx.cwd).capture({ owner: owner.kind === "work" ? { kind: "work", workId: owner.id } : { kind: "plan", planId: owner.id }, operation: "progress" });
		nav.modal({ kind: "form", purpose: "task", context: `Plan · ${plan.title}${before ? ` · Before task ${before}` : ""}`,
			name: nav.newInput(), goal: nav.newInput(), field: 0, error: "", done: (name, text) => {
				if (origin !== shell.subject || generation !== shell.generation) throw new Error("The current item changed while preparing additions. Make a fresh explicit request.");
				shell.runtime(ctx.cwd).validate(originBinding);
				nav.close();
				return shell.dispatch(ctx, `Add the requested task as an unaccepted draft for later clarification and Accept. Use the supplied name and description. Place the draft ${before ? `before task ${before}` : "at the end"} using pair_add_tasks${before ? ` with before: "${before}"` : " without before"}. Preserve existing Plan and Work state:\n${JSON.stringify({ name, text }, null, 2)}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan", subject: entry.id }, "plan", { subject: entry.id, planId: entry.id, step: "append", appendRevision: plan.revision, appendBefore: before ?? "" }, `Add task · ${name}\n\n${text}`);
			} });
	};
	const owner = shell.entry(ctx.cwd);
	const canReorder = canChangeOrder(c, plan);
	const placeTask = () => nav.modal({ kind: "choice", helpTopic: "dialog:task-position", title: "Place new task", text: "Choose the position for new draft tasks; existing tasks stay unchanged.", options: plan.tasks.map((task) => [`Before ${task.id} · ${task.name}`, () => addTask(task.id)] as [string, () => void]) });
	const askReorder = () => nav.type("Reorder Plan tasks", (text) => {
		if (shell.subject !== entry.id || shell.load(ctx.cwd, entry.id).revision !== plan.revision) throw new Error("The Plan changed while preparing the reorder. Make a fresh request.");
		shell.dispatch(ctx, `Reorder Plan tasks as explicitly requested; preserve IDs, content, approval and Work context:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan", subject: entry.id }, "plan", { subject: entry.id, planId: entry.id, step: "reorder" }, `Reorder tasks · ${text}`);
	});
	const canAdd = !outlining && (owner?.kind === "plan" && owner.id === entry.id || owner?.kind === "work" && owner.planId === entry.id);
	const manage = () => nav.manage(entry, [
		...(canAdd && plan.tasks.length ? [{ label: "Place new task", detail: "Insert a new draft before an existing task. Choose its position, then enter its name and description.", buttons: [{ label: "Choose position…", run: placeTask }] }] : []),
		...(canReorder ? [{ label: "Reorder with Pair", detail: "Describe the sequence you want in a message to Pair. To move tasks yourself, use Change order on the Plan page.", buttons: [{ label: "Describe order…", run: askReorder }] }] : []),
	]);
	const labels = [
		...(!plan.closed && !busy ? ["Edit plan"] : []),
		...(canAdd ? ["New task"] : []),
		...(canReorder ? ["Change order"] : []),
		...(!busy && !plan.closed && workable(plan) ? [create] : []),
		"Manage Plan",
	];
	chips(left, sheet.fixed, labels, (label) => label === "Edit plan" ? (nav.go("plan", true, true), nav.openItem(entry)) : label === "Manage Plan" ? manage() : label === "New task" ? addTask() : label === "Change order" ? changeOrder(c, nav, plan) : nav.work(label),
		{ pageBar: true, keys: { [create]: NEW_WORK_KEY, "Edit plan": "e", "New task": "n", "Change order": "c", "Manage Plan": "m" }, plain: true });
}
export const planTalk = (c: Pick<Ctx, "s">) => c.s.planChat ?? true;
/** Project saved Plan discussion into a read-only conversation; this never changes the Pi session owner. */
export function savedPlanConversation(c: Ctx, planId: string): Ctx {
	const page = (cwd: string, key: string): Said[] => savedPlanTalk(cwd, planId, key.startsWith("task:") ? key.slice(5) : undefined)
		.map((item) => ({ id: item.id, time: item.time, who: item.who, text: item.text, kind: "said" as const,
			home: { key, place: key.startsWith("task:") ? "task" as const : "plan" as const, label: key, subject: planId },
			...(item.id.endsWith(":question") ? { question: true as const } : {}) }));
	const values: Record<PropertyKey, unknown> = { page, subject: planId, runs: { serving: undefined, pending: [] }, queue: { for: () => [] } };
	const shell = new Proxy(c.shell, {
		get(_target, property) {
			if (property in values) return values[property];
			throw new Error(`Unavailable in a saved Plan conversation: ${String(property)}`);
		},
		set() { throw new Error("A saved Plan conversation cannot change the current item."); },
	});
	return { ...c, shell };
}
function attachPlanPanels(c: Ctx, nav: Nav, sheet: Sheet, task?: Task): void {
	const cols = workspaceColumns(c, true, planTalk(c)), plan = planOf(c), entry = subjectOf(c)!;
	if (cols.listW) { sheet.rail = workspaceList({ ...c, w: cols.listW }, nav, plan.tasks.map((row) => { const status = taskStatus(c, row, !initialOutlineReady(plan)); return {
		id: `ptask:${row.id}`, name: `${row.id} ${shortTaskName(row.name)}`, glyph: status.glyph || "○", status: status.word, tone: status.tone, current: row.id === task?.id,
		act: () => { showTask(c, row.id); c.s.listFocus = false; nav.go("task", true, true); },
	}; }), cols.list === "rail"); sheet.railW = cols.listW; }
	if (cols.compact) sheet.head = [c.p.fg("key", "[   Chat ]")];
	if (cols.sideW) {
		sheet.split = cols.split;
		const view = ownsView(c) ? c : savedPlanConversation(c, entry.id);
		const left = sheet.wideTalkLeft = wideTalkLeft(c, cols, "planChat");
		const width = left !== undefined ? c.w - left : cols.side ? cols.sideW : sideWidth(c.w);
		const talk = openTalk(view, nav, ["plan", ...(task ? [`task:${task.id}`] : [])], width, null, "Plan chat", emptyPlanChat(c, task), undefined, cols.side ? "planChat" : undefined);
		// Folding changes the width, not the transcript's vertical layout: the rail mirrors the open panel's rows without their text.
		sheet.side = cols.side ? talk : foldedPanel(c, nav, talk);
	}
}
/** Opens another of the Plan's tasks on the task page, from its top. */
export function showTask(c: Pick<Ctx, "s">, id: string) {
	const { s } = c;
	s.task = id; if (s.routes?.plan) s.routes.plan.taskId = id;
	delete s.scroll["task:main"]; delete s.scroll["task:side"]; delete s.scroll["task:side:fixed"];
}
export const taskPanels = (c: Pick<Ctx, "s" | "w">, talk = planTalk(c)) => workspaceColumns(c, true, talk);
export function taskPage(c: Ctx, nav: Nav): Sheet {
	const { p, s } = c, plan = planOf(c), task = findTask(plan, s.task ?? ""), sheet = new Sheet(), entry = subjectOf(c)!;
	if (!task) { sheet.add([` ${p.fg("warning", "This task is no longer in the plan.")}`]); return sheet; }
	const outlining = !initialOutlineReady(plan), readOnly = !!s.previewProject || !entry.open || outlining;
	const cols = workspaceColumns(c, true, planTalk(c)), lw = cols.centre;
	attachPlanPanels(c, nav, sheet, task);
	const compact = (c.h ?? 30) <= 14, status = p.bold(statusText(c, taskStatus(c, task, outlining))), focused = centreFocused(c);
	// The task's name, its rule and its state share one heading row; a narrow centre moves the state beneath it.
	const title = shortTaskName(task.name);
	sheet.sticky = W(status) + 12 <= lw ? [centreHeading(c, title, lw, focused, status)]
		: [centreHeading(c, title, lw, focused), ...(status && !compact ? [` ${truncateToWidth(status, Math.max(1, lw - 2), "…")}`] : [])];
	// Fresh paragraphs get a thin green edge and one dim line after the text, never a competing message/background fill.
	const bar = p.fg("controlFocus", "▌"), edge = p.fg("success", "▐");
	if (!task.text) sheet.add([` ${p.fg("dim", readOnly ? "No task text saved." : "No text yet: talk about the task in the prompt.")}`, ""]);
	for (const [i, para] of paragraphs(task.text).entries()) {
		const id = `para:${task.id}:${i}`, fresh = !approved(task) && task.fresh?.includes(i);
		const mark = isOn(c, id) ? bar : fresh ? edge : " ";
		sheet.add(wrap(p.fg("text", safeText(para)), Math.max(1, lw - 1)).map(line => mark + line), id);
		sheet.add([""]);
	}
	if (!approved(task) && task.fresh?.length) sheet.add([`${edge}${p.italic(p.fg("dim", "new since you last looked"))}`, ""]);
	planQuestionBlock({ ...c, w: lw }, nav, sheet, task);
	if (outlining) planClarification(c, nav, sheet, lw);
	taskActivityStrip({ ...c, w: lw }, nav, sheet, task);
	briefBlock({ ...c, w: lw }, nav, sheet, plan, task);
	linkedWorks(c, nav, sheet, plan, task, lw);
	planFooter(c, nav, sheet);
	return sheet;
}
/** Each linked Work's own state for this task, from the same inputs as that Work's task list; never the Plan's Accepted flag.
 * Opening one is presentation only: the Plan, its approval and any running request stay as they are. */
function linkedWorks(c: Ctx, nav: Nav, sheet: Sheet, plan: Plan, task: Task, width: number): void {
	const { p, s } = c, entry = subjectOf(c)!, records = viewSnapshot(c)?.works ?? {}, fill = paletteFor(c.t).focus;
	const linked = (entry.project ? projectEntries(c.ctx.cwd, entry.project.id) : entries(c.ctx.cwd)).filter((work) => work.kind === "work" && work.planId === entry.id);
	sheet.add(["", ` ${ruledHeading(c, "Works doing this task", Math.max(1, width - 1))}`]);
	if (!linked.length) {
		const text = plan.closed ? "None." : workable(plan) ? `None yet: ${hot(c, NEW_WORK_HINT, 1, "dim")} starts a Work from this Plan.` : "None yet. A Work can start from this Plan once every task is accepted.";
		sheet.add(wrap(p.fg("dim", text), Math.max(1, width - 2)).map((line) => ` ${line}`));
		return;
	}
	for (const work of linked) {
		const record = records[work.id], label = record ? taskLabel(record, task, c.shell.runs) : "Not started", mark = stateMark(isLabel(label) ? label : "Not started", s.frame);
		const id = `linked-work:${work.id}`, on = isOn(c, id), suffix = ` · ${work.learning ? "Learning" : "Build"} · `;
		const name = truncateToWidth(safeText(work.title), Math.max(1, width - 5 - W(suffix) - W(mark.word)), "…");
		const line = `${p.fg("controlFocus", on ? "▌" : " ")}${p.bold(p.fg(mark.tone, mark.glyph))} ${p.bold(p.fg("text", name))}${p.fg("muted", suffix)}${p.fg(mark.tone, mark.word)}`;
		sheet.add([on && p.active ? p.surface(fitTo(line, width), width, fill) : line], id, () => nav.pick(work));
	}
}
