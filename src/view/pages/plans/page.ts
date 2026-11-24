/** Plan's list, task cards, and the task's text beside its conversation. */
import { approved, changedSinceApproval, findTask, initialOutlineReady, openQuestions, paragraphs, stateOf, workable, type Plan, type Task } from "../../../core/plans/plan.ts";
import { planImpact } from "../../../app/workspace-runtime.ts";
import { entries, snapshot, projectEntries, planTalk as savedPlanTalk } from "../../../app/workspace/queries.ts";
import type { Said } from "../../../app/conversation.ts";
import { unreadKey } from "../../../app/requests/routing.ts";
import { W, fitTo, spread, wrap, safeText, type Status } from "../../theme/paint.ts";
import { Sheet, back, cards, chips, section, statusText } from "../../components/sheet.ts";
import { isOn, ownsView, planOf, subjectOf, readOnlyPlan, showsItem, viewSnapshot, type Ctx, type Nav } from "../../shell/state.ts";
import { addItem } from "../../components/library.ts";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { openTalk } from "../../components/task-layout.ts";
import { scrollKey } from "../../shell/navigation.ts";
import { paletteFor } from "../../theme/palette.ts";
import { manageMenu } from "../../components/dialog.ts";
import { workBusy } from "../work/page.ts";
import { liveActivity, mountActivity } from "../../conversation/activity.ts";
import { taskActivityStrip } from "./activity.ts";
import { workspaceColumns, workspaceList, foldedPanel } from "../../components/workspace-layout.ts";

function planNotice(c: Ctx): string {
	const item = subjectOf(c)!, preview = !ownsView(c);
	const lifecycle = [!item.open ? "Plan closed" : "", item.used ? "Plan in use" : ""].filter(Boolean).join(" · ");
	const destination = preview ? !item.open ? "Submit a prompt to discuss this Plan in Pi."
		: "Submit a prompt to start discussing this Plan."
		: !item.open ? "Prompts open Pi, not Plan drafting." : "";
	const limits = !item.open ? "Reopen before editing; New task can reopen only this Plan after confirmation."
		: item.used ? "Task revisions and draft additions are shared immediately with linked Works; new tasks need Accept before Work can start them."
		: preview ? "Browsing alone does not edit this Plan." : "";
	const notice = [preview ? "Preview · current item unchanged" : "", lifecycle, destination, limits].filter(Boolean).join(" · ");
	return notice;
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
	chips({ ...c, w: width }, sheet, ["Answer clarification"], () => nav.modal(ask), { id: "clarification", keys: { "Answer clarification": "?" }, plain: true });
	sheet.add(wrap(c.p.fg("dim", "Selections stay local until Submit answers. Cancel skips the questions."), width - 4).map((line) => `  ${line}`));
}

export function taskStatus(c: Ctx, task: Task, outlining = false): Status {
	const own = ownsView(c), run = own ? c.shell.runs.serving : undefined, queued = own ? c.shell.queue.items.filter((item) => item.task === task.id || item.home.key === `task:${task.id}`).length : 0;
	const drafting = stateOf(task) === "drafting", planning = run?.purpose === "plan";
	if (run?.open && run.scope.task === task.id && (!planning || !run.planWritten.has(task.id))) return {
		glyph: "○", word: `${drafting ? "drafting" : "working"}${queued ? ` · ◌ Queued (${queued})` : ""}`, tone: "warning" };
	if (drafting && run?.open && planning && run.scope.subject === c.shell.subject && (!run.scope.task || run.scope.task === task.id)) return { glyph: "○", word: "drafting", tone: "warning" };
	if (queued) return { glyph: "◌", word: queued === 1 ? "Queued" : `Queued (${queued})`, tone: "muted" };
	if (own && c.s.unread.has(unreadKey({ key: `task:${task.id}`, subject: subjectOf(c)?.id }))) return { glyph: "●", word: "new reply", tone: "notice" };
	if (approved(task)) return { glyph: "✓", word: "accepted", tone: "success" };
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
function canChangeOrder(c: Ctx, plan: Plan) {
	return ownsView(c) && c.shell.entry(c.ctx.cwd)?.kind === "plan" && !plan.closed && initialOutlineReady(plan) && plan.tasks.length > 1 && !workBusy(c) && !c.shell.checking;
}
function changeOrder(c: Ctx, nav: Nav, plan: Plan) {
	const id = subjectOf(c)!.id;
	nav.modal({ kind: "choice", title: "Move which task?", text: "Moving changes the saved sequence in every linked Work. Task IDs, acceptance and started contexts remain unchanged; older Work requests stop.", options: plan.tasks.map((task) => [`${task.id} · ${task.name}`, () => {
		const others = plan.tasks.filter((row) => row.id !== task.id);
		const move = (before?: string) => {
			const order = others.map((row) => row.id);
			order.splice(before ? order.indexOf(before) : order.length, 0, task.id);
			return c.shell.reorderPlan(c.ctx, order, id, plan.revision).catch(nav.error);
		};
		nav.modal({ kind: "choice", title: `Move task ${task.id} where?`, text: "Select its new position in the Plan.", options: [...others.map((row) => [`Before ${row.id} · ${row.name}`, () => move(row.id)] as [string, () => void]), ["At end", () => move()]] });
	}] as [string, () => void]) });
}
export function planPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) throw new Error("Choose a Plan on Home first.");
	const plan = planOf(c);
	if (!plan.tasks.some((task) => task.id === c.s.task)) c.s.task = plan.tasks[0]?.id;
	if (c.s.task) return taskPage(c, nav);
	const sheet = new Sheet(), cols = workspaceColumns(c, true, planTalk(c));
	sheet.add([...wrap(c.p.fg("text", safeText(plan.goal)), cols.centre - 2), "", c.p.fg("muted", "No tasks yet. Discuss the Plan in the prompt.")]);
	planClarification(c, nav, sheet, cols.centre);
	attachPlanPanels(c, nav, sheet);
	planFooter(c, nav, sheet); mountActivity(c, sheet, nav);
	return sheet;
}
function planFooter(c: Ctx, nav: Nav, sheet: Sheet): void {
	const { shell, ctx } = c, entry = subjectOf(c)!, plan = planOf(c), own = ownsView(c), outlining = !initialOutlineReady(plan), left = { ...c, w: Math.max(1, c.w - 2) };
	sheet.fixed = new Sheet();
	const busy = workBusy(c) || shell.checking, create = "Start work";
	const addTask = (before?: string) => {
		const origin = shell.subject, generation = shell.generation, owner = shell.entry(ctx.cwd);
		if (!owner || (owner.kind === "plan" ? owner.id !== entry.id : owner.planId !== entry.id)) throw new Error("Open this Plan or a linked Work before requesting additions.");
		if (before && !plan.tasks.some((task) => task.id === before)) throw new Error("The chosen insertion point is no longer in this Plan.");
		const originBinding = shell.runtime(ctx.cwd).capture({ owner: owner.kind === "work" ? { kind: "work", workId: owner.id } : { kind: "plan", planId: owner.id }, operation: "progress" });
		nav.type(before ? `Add before task ${before}` : "Add task", (text) => {
			if (origin !== shell.subject || generation !== shell.generation) throw new Error("The current item changed while preparing additions. Make a fresh explicit request.");
			shell.runtime(ctx.cwd).validate(originBinding);
			shell.dispatch(ctx, `Add only the requested tasks as drafts for later clarification and Accept. Place the batch ${before ? `before task ${before}` : "at the end"} using pair_add_tasks${before ? ` with before: "${before}"` : " without before"}. Preserve existing Plan and Work state:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan", subject: entry.id }, "plan", { subject: entry.id, planId: entry.id, step: "append", appendRevision: plan.revision, appendBefore: before ?? "" }, `Add task · ${text}`);
		});
	};
	const owner = shell.entry(ctx.cwd);
	const canReorder = canChangeOrder(c, plan);
	const placeTask = () => nav.modal({ kind: "choice", title: "Place new task", text: "Choose the position for new draft tasks; existing tasks stay unchanged.", options: plan.tasks.map((task) => [`Before ${task.id} · ${task.name}`, () => addTask(task.id)] as [string, () => void]) });
	const askReorder = () => nav.type("Reorder Plan tasks", (text) => {
		if (shell.subject !== entry.id || shell.load(ctx.cwd, entry.id).revision !== plan.revision) throw new Error("The Plan changed while preparing the reorder. Make a fresh request.");
		shell.dispatch(ctx, `Reorder Plan tasks as explicitly requested; preserve IDs, content, approval and Work context:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan", subject: entry.id }, "plan", { subject: entry.id, planId: entry.id, step: "reorder" }, `Reorder tasks · ${text}`);
	});
	const canAdd = !outlining && (owner?.kind === "plan" && owner.id === entry.id || owner?.kind === "work" && owner.planId === entry.id);
	const manage = () => {
		const { cwd } = ctx, generation = shell.generation, sessionItem = shell.subject, state = snapshot(cwd)!, token = { planId: entry.id, revision: plan.revision };
		const impact = planImpact(state, entry.id), linked = Object.values(state.works).filter((work) => work.planId === entry.id);
		const detail = [entry.title, ...(linked.length ? ["Linked Works stay unchanged:", ...linked.map((work) => `- ${work.title}`),
			`${plan.closed ? "Reopen the Plan to edit its guide again." : "Finish the Plan to put its guide away."} Each Work keeps its completed tasks and learning evidence and can carry on.`] : [])].join("\n");
		nav.modal(manageMenu("Plan", detail, own, busy, !!plan.closed, false, (action) => {
			if (ctx.cwd !== cwd || shell.generation !== generation || shell.subject !== sessionItem || subjectOf(c)?.id !== entry.id) throw new Error("The current item or displayed Plan changed. Open Manage Plan again.");
			shell.requireIdle(ctx);
			if (action === "Leave" || action === "Delete") return nav.work(action === "Leave" ? action : "Delete plan");
			return shell.runtime(cwd).closePlan(token, action === "Finish", impact);
		}));
	};
	// Keep editing tools reachable without mixing them into lifecycle management.
	chips(left, sheet, ["View plan file", ...(canAdd && plan.tasks.length ? ["Place new task…"] : []), ...(canReorder ? ["Reorder with Pair…"] : [])],
		(label) => label === "View plan file" ? nav.work("Show plan file") : label === "Place new task…" ? placeTask() : askReorder(), { noKeys: true });
	const labels = [
		...(!plan.closed && !busy ? ["Edit plan"] : []),
		...(canAdd ? ["New task"] : []),
		...(canReorder ? ["Change order"] : []),
		...(!busy && !plan.closed && workable(plan) ? [create] : []),
		"Manage Plan", "Options", "Back",
	];
	chips(left, sheet.fixed, labels, (label) => label === "Options" ? nav.go("options") : label === "Edit plan" ? (nav.go("plan", true, true), nav.openItem(entry)) : label === "Back" ? nav.back() : label === "Manage Plan" ? manage() : label === "New task" ? addTask() : label === "Change order" ? changeOrder(c, nav, plan) : nav.work(label),
		{ keys: { [create]: "s", "Edit plan": "e", "New task": "n", "Change order": "c", Back: "b", "Manage Plan": "m", Options: "o" }, plain: true });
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
/** What an empty conversation is for. */
const EMPTY = (entry: { open: boolean; used?: boolean }, task?: Task) => {
	const topic = task ? `task ${task.id}` : "the plan";
	if (!entry.open) return `Talk about ${topic} in Pi. This Plan is closed; New task can reopen only this Plan after confirmation.`;
	if (entry.used) return `Talk about ${topic} here. Its definitions and saved order are shared with linked Works; only changed tasks need Accept again. A Plan-level reorder keeps task IDs and acceptance.`;
	return `Talk about ${topic} here. Pair can ${task ? "reword the task" : "add and reword tasks"}, ask you questions or look through the code to answer. It won't change your files.`;
};
function attachPlanPanels(c: Ctx, nav: Nav, sheet: Sheet, task?: Task): void {
	const cols = workspaceColumns(c, true, planTalk(c)), plan = planOf(c), entry = subjectOf(c)!;
	if (cols.listW) { sheet.rail = workspaceList({ ...c, w: cols.listW }, nav, plan.tasks.map((row) => { const status = taskStatus(c, row, !initialOutlineReady(plan)); return {
		id: `ptask:${row.id}`, name: `${row.id}  ${row.name}`, glyph: status.glyph || "○", status: status.word, current: row.id === task?.id,
		act: () => { showTask(c, row.id); c.s.listFocus = false; nav.go("task", true, true); },
	}; }), cols.list === "rail"); sheet.railW = cols.listW; }
	if (cols.compact) sheet.head = [c.p.fg("key", "Tasks [   Chat ]")];
	if (cols.sideW) {
		sheet.split = cols.split;
		const view = ownsView(c) ? c : savedPlanConversation(c, entry.id);
		sheet.side = cols.side ? openTalk(view, nav, ["plan", ...(task ? [`task:${task.id}`] : [])], cols.sideW, null, "Plan chat", EMPTY(entry, task), planNotice(c)) : foldedPanel(c, nav, "Chat");
	}
}
const plural = (n: number) => `${n} question${n === 1 ? "" : "s"}`;
/** Ids of this task's answers saved since Pair last saw them; they wait for Submit answers. */
const unsentAnswers = (c: Ctx, task: Task) => Object.keys(c.s.answered?.[`${subjectOf(c)?.id}:${task.id}`] ?? {});
const ownTaskQueue = (c: Ctx, task: Task) => c.shell.queue.items.filter((item) => ownsView(c) && item.task === task.id && item.home.subject === c.shell.subject).length;
/** The next decision sits immediately under the task title, not in a detached bottom dock.
 * Bound its height so even a short screen leaves room to read the task text. */
function taskQuestionCue(c: Ctx, nav: Nav, sheet: Sheet, task: Task, w: number, eligible: boolean, compact: boolean) {
	const ask = ownsView(c) && c.s.ask?.home.key === `task:${task.id}` ? c.s.ask : undefined;
	const saved = openQuestions(task), liveIndex = ask ? Math.min(ask.tab, ask.questions.length - 1) : -1;
	const live = ask?.questions[liveIndex], question = live?.question ?? saved[0]?.q, id = live?.label ?? saved[0]?.id;
	if (!question || !id) return unsentCue(c, nav, sheet, task, w, eligible);
	const pending = saved.length + (ask?.questions.length ?? 0), room = Math.max(1, w - 4);
	const label = `Question ${id}${pending > 1 ? ` · ${pending} to answer` : ""}`;
	sheet.sticky.push(` ${c.p.bold(c.p.fg("warning", label))}`);
	const lines = wrap(safeText(question).replace(/\s+/g, " ").trim(), room), max = compact ? 1 : 2;
	for (const line of lines.length > max ? [...lines.slice(0, max - 1), truncateToWidth(lines.slice(max - 1).join(" "), room, "…")] : lines)
		sheet.sticky.push(`  ${c.p.bold(c.p.fg("text", line))}`);
	if (eligible && (!!ask || !ownTaskQueue(c, task))) {
		const action = new Sheet();
		chips({ ...c, w }, action, ["Answer question"], () => {
			if (!ask) return nav.answer();
			ask.tab = liveIndex; nav.modal(ask);
		},
			{ id: "task-question", keys: { "Answer question": "?" }, focusable: true });
		const y = sheet.sticky.length;
		sheet.sticky.push(...action.lines);
		sheet.stickyRects.push(...action.rects.map((rect) => ({ ...rect, y: rect.y + y })));
	}
}
/** Every question is answered, but some answers wait for Submit answers: say so where the question was, with the way to send them. */
function unsentCue(c: Ctx, nav: Nav, sheet: Sheet, task: Task, w: number, eligible: boolean) {
	const unsent = unsentAnswers(c, task).length;
	if (!unsent || !eligible || ownTaskQueue(c, task)) return;
	sheet.sticky.push(` ${c.p.bold(c.p.fg("warning", `${unsent} answer${unsent === 1 ? "" : "s"} not submitted yet`))}`);
	const action = new Sheet(), y = sheet.sticky.length;
	chips({ ...c, w }, action, ["Review answers"], () => nav.answer(undefined, "review"), { id: "task-question", keys: { "Review answers": "?" }, focusable: true });
	sheet.sticky.push(...action.lines);
	sheet.stickyRects.push(...action.rects.map((rect) => ({ ...rect, y: rect.y + y })));
}
/** Draft decisions scroll with the task. Execution feedback belongs to the fixed strip. */
function taskGuidance(c: Ctx, nav: Nav, sheet: Sheet, task: Task, w: number, busy: boolean, readOnly: boolean, outlining: boolean) {
	const { p, s } = c, open = openQuestions(task), ask = s.ask?.home.key === `task:${task.id}` ? s.ask : undefined;
	const recorded = task.questions.length - open.length, pending = open.length + (ask?.questions.length ?? 0) + unsentAnswers(c, task).length;
	const operation = busy || pending ? "" : outlining ? "Initial outline incomplete · browse only" : approved(task) ? "Accepted"
		: readOnly ? "" : !task.text.trim() || !task.brief?.trim() ? "Draft outline and brief before Accept"
		: changedSinceApproval(task) ? "Changed · review and Accept again" : "Review outline and brief, then Accept";
	if (operation) sheet.add(["", ` ${p.fg("muted", truncateToWidth(operation, Math.max(1, w - 2), "…"))}`]);
	const labels = [
		...(!busy && !readOnly && !outlining && !open.length && !unsentAnswers(c, task).length && !approved(task) && task.text.trim() && task.brief?.trim() ? ["Accept"] : []),
		...(recorded ? ["Review saved answers"] : []),
	];
	if (!labels.length) return;
	chips({ ...c, w }, sheet, labels, (label) => {
		if (label === "Accept") return nav.approve();
		if (label === "Review saved answers") {
			// Saved answers stay editable until the task is accepted; then (or while drafting) they are only shown, since a change would revise accepted work.
			if (!busy && !readOnly && !outlining && !approved(task)) return nav.answer(undefined, "review");
			const answers = task.questions.map((q) => q.answer === undefined ? null : { answer: q.answer, typed: !q.options.includes(q.answer) });
			return nav.modal({ kind: "ask", saved: true, reviewOnly: true, title: "Saved task answers", home: { key: `task:${task.id}`, label: task.name, place: "task" },
				questions: task.questions.map((q) => ({ label: q.id, question: q.q, options: q.options })), tab: task.questions.length, answers: [...answers], recorded: answers, done: () => {} });
		}
	}, { id: "task-guidance", keys: { Accept: "a", "Review saved answers": "v" }, plain: true, focusable: true });
}
/** Opens another of the Plan's tasks on the task page, from its top. */
export function showTask(c: Pick<Ctx, "s">, id: string) {
	const { s } = c;
	s.task = id; if (s.routes?.plan) s.routes.plan.taskId = id;
	delete s.scroll["task:main"]; delete s.scroll["task:side"]; delete s.scroll["task:side:fixed"];
}
export const taskPanels = (c: Pick<Ctx, "s" | "w">, talk = planTalk(c)) => workspaceColumns(c, true, talk);
export function taskPage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w, shell } = c, plan = planOf(c), task = findTask(plan, s.task ?? ""), sheet = new Sheet(), entry = subjectOf(c)!;
	if (!task) { sheet.add([` ${p.fg("warning", "This task is no longer in the plan.")}`]); back(c, sheet, nav, [], () => {}); return sheet; }
	const outlining = !initialOutlineReady(plan), own = ownsView(c), readOnly = !!s.previewProject || !entry.open || outlining;
	const cols = workspaceColumns(c, true, planTalk(c)), lw = cols.centre;
	attachPlanPanels(c, nav, sheet, task);
	const compact = (c.h ?? 30) <= 14, title = p.fg("pageHeading", safeText(task.name));
	const hasQuestion = !!openQuestions(task).length || !!(own && s.ask?.home.key === `task:${task.id}`);
	const status = hasQuestion || liveActivity(c) ? "" : statusText(c, taskStatus(c, task, outlining));
	const heading = W(title) + W(status) + 3 <= lw ? [spread(` ${title}`, `${status} `, lw)]
		: [` ${truncateToWidth(title, Math.max(1, lw - 2), "…")}`, ...(status && !compact ? [` ${truncateToWidth(status, Math.max(1, lw - 2), "…")}`] : [])];
	sheet.sticky = heading;
	// Each paragraph is a place for the arrows, marked by the same bar as a chosen message, a cell clear of the text; the
	// paragraphs the model's last change wrote sit on a light green band, edged like a message, until it changes the text again.
	const bar = p.fg("controlFocus", "▌"), changed = paletteFor(c.t).changed, edge = c.t.style("▐", { fg: changed });
	if (!task.text) sheet.add([`    ${p.fg("dim", readOnly ? "No task text saved." : "No text yet: talk about the task in the prompt.")}`, ""]);
	for (const [i, para] of paragraphs(task.text).entries()) {
		const id = `para:${task.id}:${i}`, mark = isOn(c, id) ? bar : " ", fresh = !approved(task) && task.fresh?.includes(i);
		sheet.add(wrap(p.fg("text", safeText(para)), lw - 6).map((line) => fresh ? ` ${mark}${edge}${p.surface(` ${line}`, lw - 4, changed)}` : ` ${mark}  ${line}`), id);
		sheet.add([""]);
	}
	const drafting = ownsView(c) && [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === subjectOf(c)?.id && run.scope.task === task.id);
	const queuedDraft = ownTaskQueue(c, task) > 0;
	const ask = own && s.ask?.home.key === `task:${task.id}` ? s.ask : undefined;
	const canAnswerPreview = !outlining && !own && !s.previewProject && entry.open;
	const canAnswer = !outlining && !plan.closed && (ask ? own : !drafting && !queuedDraft && (own && !readOnly || canAnswerPreview));
	const questions = new Sheet(); taskQuestionCue(c, nav, questions, task, lw, canAnswer, compact);
	const questionY = sheet.lines.length; sheet.add(questions.sticky); sheet.rects.push(...questions.stickyRects.map((rect) => ({ ...rect, y: rect.y + questionY })));
	if (outlining) planClarification(c, nav, sheet, lw);
	if (s.place === "plan" || outlining) mountActivity(c, sheet, nav);
	else taskActivityStrip(c, nav, sheet, task);
	const research = task.research?.trim();
	if (research) chips({ ...c, w: lw }, sheet, ["Findings"], () => nav.modal({ kind: "choice", title: "Research", text: research, reading: true, options: [["Close", () => {}]] }),
		{ id: "reference", keys: { Findings: "f" }, plain: true, focusable: true });
	if (task.brief?.trim()) sheet.add([section({ ...c, w: lw }, "Implementation brief", readOnly || plan.closed ? "Saved brief" : "Review before Accept"), "",
		...paragraphs(task.brief).flatMap((para) => [...wrap(p.fg("text", safeText(para)), lw - 4).map((line) => `  ${line}`), ""])]);
	taskGuidance(c, nav, sheet, task, lw, drafting || queuedDraft, readOnly || !!plan.closed, outlining);
	const records = viewSnapshot(c)?.works ?? {}, linked = (entry.project ? projectEntries(c.ctx.cwd, entry.project.id) : entries(c.ctx.cwd)).filter((work) => work.kind === "work" && work.planId === entry.id);
	if (linked.length) {
		sheet.add(["", section({ ...c, w: lw }, "Works doing this task")]);
		for (const work of linked) {
			const record = records[work.id], context = record && Object.values(record.contexts).find((context) => context.binding.kind !== "work" && context.binding.taskId === task.id);
			const live = c.shell.runs.serving, running = live?.open && live.scope.workId === work.id && live.scope.task === task.id;
			const status = record?.completedTasks?.includes(task.id) ? "Done" : running ? "Running" : context?.progress === "handed-back" || context?.progress === "finished" ? "Ready for review" : context?.progress === "interrupted" ? "Interrupted" : context?.progress === "active" ? "Waiting for you" : "Not started";
			sheet.add(wrap(c.p.fg("text", safeText(`${work.title} · ${work.learning ? "Learning" : "Build"} · ${status}`)), lw - 3).map((line) => ` ${line}`), `linked-work:${work.id}`, () => nav.pick(work));
		}
	}
	planFooter(c, nav, sheet);
	return sheet;
}
