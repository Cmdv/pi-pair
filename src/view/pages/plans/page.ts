/** Plan's list, task cards, and the task's text beside its conversation. */
import { approved, changedSinceApproval, findTask, initialOutlineReady, openQuestions, paragraphs, stateOf, workable, type Plan, type Task } from "../../../core/plans/plan.ts";
import { planImpact } from "../../../app/workspace-runtime.ts";
import { entries, snapshot, planTalk as savedPlanTalk } from "../../../app/workspace/queries.ts";
import type { Said } from "../../../app/conversation.ts";
import { unreadKey } from "../../../app/requests/routing.ts";
import { W, fitTo, spread, wrap, safeText, type Status } from "../../theme/paint.ts";
import { Sheet, back, cards, chips, section, statusText } from "../../components/sheet.ts";
import { isOn, ownsView, planOf, subjectOf, readOnlyPlan, showsItem, type Ctx, type Nav } from "../../shell/state.ts";
import { addItem, placeList } from "../../components/library.ts";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { openTalk, talkRail, talkToggle } from "../../components/task-layout.ts";
import { scrollKey } from "../../shell/navigation.ts";
import { paletteFor } from "../../theme/palette.ts";
import { manageMenu } from "../../components/dialog.ts";
import { workBusy } from "../work/page.ts";
import { liveActivity, mountActivity, openActivityError, planTaskActivity } from "../../conversation/activity.ts";
import type { PlanningNotice } from "../../../app/plans/recovery.ts";

/** Approval belongs to the Plan; delivery progress belongs to each independent Work. */
function approvalProgress(c: Ctx, plan: Plan, w: number): string[] {
	const count = plan.tasks.filter((task) => task.done || approved(task)).length;
	const label = c.p.fg("muted", `${count} of ${plan.tasks.length} approved`), meter = c.p.meter(count, plan.tasks.length, 10);
	return (W(label) + 11 <= w - 2 ? [`${label} ${meter}`] : [...wrap(label, w - 2), meter]).map((line) => ` ${line}`);
}
function planNotice(c: Ctx): string[] {
	const item = subjectOf(c)!, preview = !ownsView(c);
	const lifecycle = [!item.open ? "Plan closed" : "", item.used ? "Plan in use" : ""].filter(Boolean).join(" · ");
	const destination = preview ? !item.open ? "Submitting a prompt asks you to choose a Pi session, then opens Pi."
		: "Submitting a Plan prompt asks you to choose a Pi session before discussion."
		: !item.open ? "Prompts open Pi, not Plan drafting." : "";
	const limits = !item.open ? "Reopen before editing; Add task can reopen only this Plan after confirmation."
		: item.used ? "Task revisions and draft additions are shared immediately with linked Works; new tasks need Accept before Work can start them."
		: preview ? "Browsing alone does not edit this Plan." : "";
	const notice = [preview ? "Preview · Pi session unchanged" : "", lifecycle, destination, limits].filter(Boolean).join(" · ");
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
	sheet.add(wrap(c.p.fg("dim", "Selections stay local until Submit answers. Cancel skips the questions."), width - 4).map((line) => `  ${line}`));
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
	const { p, s, w, shell, ctx } = c, entry = subjectOf(c)!, plan = planOf(c), sheet = new Sheet(), own = ownsView(c), reply = passivePlanReply(c, entry.id, "plan"), talk = planTalk(c);
	const lw = !own && !reply ? w : !talk ? w - FOLDED : w >= 80 ? w - Math.floor(w * 0.36) - 2 : w, left = { ...c, w: lw };
	const linked = entries(ctx.cwd).filter((item) => item.kind === "work" && item.planId === entry.id), outlining = !initialOutlineReady(plan);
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
	const busy = workBusy(c) || shell.checking, create = "Create new work";
	const addTask = (before?: string) => {
		const origin = shell.subject, generation = shell.generation, owner = shell.entry(ctx.cwd);
		if (!owner || (owner.kind === "plan" ? owner.id !== entry.id : owner.planId !== entry.id)) throw new Error("Open this Plan or a linked Work before requesting additions.");
		if (before && !plan.tasks.some((task) => task.id === before)) throw new Error("The chosen insertion point is no longer in this Plan.");
		const originBinding = shell.runtime(ctx.cwd).capture({ owner: owner.kind === "work" ? { kind: "work", workId: owner.id } : { kind: "plan", planId: owner.id }, operation: "progress" });
		nav.type(before ? `Add before task ${before}` : "Add task", (text) => {
			if (origin !== shell.subject || generation !== shell.generation) throw new Error("The originating session changed while preparing additions. Make a fresh explicit request.");
			shell.runtime(ctx.cwd).validate(originBinding);
			shell.dispatch(ctx, `Add only the requested tasks as drafts for later clarification and Accept. Place the batch ${before ? `before task ${before}` : "at the end"} using pair_add_tasks${before ? ` with before: "${before}"` : " without before"}. Preserve existing Plan and Work state:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan", subject: entry.id }, "plan", { subject: entry.id, planId: entry.id, step: "append", appendRevision: plan.revision, appendBefore: before ?? "" }, `Add task · ${text}`);
		});
	};
	const owner = shell.entry(ctx.cwd);
	const canReorder = own && owner?.kind === "plan" && owner.id === entry.id && !plan.closed && !outlining && plan.tasks.length > 1 && !busy;
	const placeTask = () => nav.modal({ kind: "choice", title: "Place new task", text: "Choose the position for new draft tasks; existing tasks stay unchanged.", options: plan.tasks.map((task) => [`Before ${task.id} · ${task.name}`, () => addTask(task.id)] as [string, () => void]) });
	const reorder = () => nav.modal({ kind: "choice", title: "Move which task?", text: "Moving changes the saved sequence in every linked Work. Task IDs, acceptance and started contexts remain unchanged; older Work requests stop.", options: plan.tasks.map((task) => [`${task.id} · ${task.name}`, () => {
		nav.modal({ kind: "choice", title: `Move task ${task.id} where?`, text: "Select its new position in the Plan.", options: [...plan.tasks.filter((next) => next.id !== task.id).map((next) => [`Before ${next.id} · ${next.name}`, () => {
			const order = plan.tasks.map((item) => item.id).filter((id) => id !== task.id), at = order.indexOf(next.id);
			order.splice(at, 0, task.id); void shell.reorderPlan(ctx, order, entry.id, plan.revision).catch(nav.error);
		}] as [string, () => void]), ["At end", () => { const order = plan.tasks.map((item) => item.id).filter((id) => id !== task.id); order.push(task.id); void shell.reorderPlan(ctx, order, entry.id, plan.revision).catch(nav.error); }]] });
	}] as [string, () => void]) });
	const askReorder = () => nav.type("Reorder Plan tasks", (text) => {
		if (shell.subject !== entry.id || shell.load(ctx.cwd, entry.id).revision !== plan.revision) throw new Error("The Plan changed while preparing the reorder. Make a fresh request.");
		shell.dispatch(ctx, `Reorder Plan tasks as explicitly requested; preserve IDs, content, approval and Work context:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan", subject: entry.id }, "plan", { subject: entry.id, planId: entry.id, step: "reorder" }, `Reorder tasks · ${text}`);
	});
	const canAdd = !outlining && (owner?.kind === "plan" && owner.id === entry.id || owner?.kind === "work" && owner.planId === entry.id);
	const manage = () => {
		const { cwd } = ctx, generation = shell.generation, sessionItem = shell.subject, state = snapshot(cwd)!, token = { planId: entry.id, revision: plan.revision };
		const impact = planImpact(state, entry.id), linked = Object.values(state.works).filter((work) => work.planId === entry.id);
		const detail = [entry.title, ...(linked.length ? ["Linked Works:", ...linked.map((work) => `${work.title} (${work.status === "open" ? "open · active" : work.status}, ${work.id})`), "Finishing changes only the Plan. Linked Works can continue eligible implementation without reopening it."] : [])].join("\n");
		nav.modal(manageMenu("Plan", detail, own, busy, !!plan.closed, false, (action) => {
			if (ctx.cwd !== cwd || shell.generation !== generation || shell.subject !== sessionItem || subjectOf(c)?.id !== entry.id) throw new Error("Session or displayed Plan changed. Open Manage Plan again.");
			shell.requireIdle(ctx);
			if (action === "Leave" || action === "Delete") return nav.work(action === "Leave" ? action : "Delete plan");
			return shell.runtime(cwd).closePlan(token, action === "Finish", impact);
		}));
	};
	// Keep editing tools reachable without mixing them into lifecycle management.
	chips(left, sheet, ["View plan file", ...(canAdd && plan.tasks.length ? ["Place new task…"] : []), ...(canReorder ? ["Reorder with Pair…"] : [])],
		(label) => label === "View plan file" ? nav.work("Show plan file") : label === "Place new task…" ? placeTask() : askReorder(), { noKeys: true });
	const labels = [
		...(!busy && !plan.closed && workable(plan) ? [create] : []),
		...(!plan.closed && !ownsView(c) && !busy ? ["Edit plan"] : []),
		...(canAdd ? ["Add task"] : []),
		...(canReorder ? ["Reorder tasks"] : []),
		"Manage Plan", "Back",
	];
	chips(left, sheet.fixed, labels, (label) => label === "Edit plan" ? nav.openItem(entry) : label === "Back" ? nav.back() : label === "Manage Plan" ? manage() : label === "Add task" ? addTask() : label === "Reorder tasks" ? reorder() : nav.work(label),
		{ keys: { [create]: "c", "Edit plan": "e", "Add task": "a", "Reorder tasks": "o", Back: "b", "Manage Plan": "m" }, plain: true });
	if (own || reply) attachTalk(reply ? savedPlanConversation(c, entry.id) : c, nav, sheet, "plan", lw, w >= 80 ? w - Math.floor(w * 0.36) - 2 : w, EMPTY(entry));
	mountActivity(c, sheet, nav);
	return sheet;
}
/** A Plan's and its tasks' conversation starts folded and opens only when you ask (] or a click on its rail); the choice holds
 * on every Plan page until you leave Pair. */
export const planTalk = (c: Pick<Ctx, "s">) => c.s.planChat ?? false;
/** Columns a folded conversation's rail takes from the page. */
const FOLDED = 3;
/** Only an explicit return to a saved Plan reply shows its conversation in passive browsing. */
const passivePlanReply = (c: Ctx, planId: string, key: string) => !ownsView(c) && !c.s.previewProject
	&& c.s.openReply?.subject === planId && c.s.openReply.key === key && c.s.openReply.place === c.s.place;
/** Project saved Plan discussion into a read-only conversation; this never changes the Pi session owner. */
function savedPlanConversation(c: Ctx, planId: string): Ctx {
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
		set() { throw new Error("A saved Plan conversation cannot change the active session."); },
	});
	return { ...c, shell };
}
/** What an empty conversation is for. */
const EMPTY = (entry: { open: boolean; used?: boolean }, task?: Task) => {
	const topic = task ? `task ${task.id}` : "the plan";
	if (!entry.open) return `Talk about ${topic} in Pi. This Plan is closed; Add task can reopen only this Plan after confirmation.`;
	if (entry.used) return `Talk about ${topic} here. Its definitions and saved order are shared with linked Works; only changed tasks need Accept again. A Plan-level reorder keeps task IDs and acceptance.`;
	return `Talk about ${topic} here. Pair can ${task ? "reword the task" : "add and reword tasks"}, ask you questions or look through the code to answer. It won't change your files.`;
};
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
/** Ids of this task's answers saved since Pair last saw them; they wait for Submit answers. */
const unsentAnswers = (c: Ctx, task: Task) => ownsView(c) ? Object.keys(c.s.answered?.[`${c.shell.subject}:${task.id}`] ?? {}) : [];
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
/** A task's operational cue follows its text and scrolls with it; no padded Activity or Next dock hides the draft. */
function taskGuidance(c: Ctx, nav: Nav, sheet: Sheet, task: Task, w: number, busy: boolean, readOnly: boolean, outlining: boolean) {
	const { p, s } = c, open = openQuestions(task), ask = s.ask?.home.key === `task:${task.id}` ? s.ask : undefined;
	const recorded = task.questions.length - open.length, pending = open.length + (ask?.questions.length ?? 0) + unsentAnswers(c, task).length;
	const activity = planTaskActivity(c), queued = ownTaskQueue(c, task);
	const operation = activity.failure ? `⚠ ${activity.failure} failed${activity.text ? ` · ${activity.text}` : ""}` : queued && !activity.text ? `${queued} queued` : busy ? `Drafting · ${activity.text ?? "Working…"}`
		: pending ? "" : outlining ? "Initial outline incomplete · browse only" : approved(task) ? "Accepted"
		: readOnly ? "" : !task.text.trim() || !task.brief?.trim() ? "Draft outline and brief before Accept"
		: changedSinceApproval(task) ? "Changed · review and Accept again" : "Review outline and brief, then Accept";
	if (operation) sheet.add(["", ` ${p.fg(activity.failure ? "warning" : "muted", truncateToWidth(`${queued && activity.text ? `${queued} queued · ` : ""}${operation}`, Math.max(1, w - 2), "…"))}`]);
	const labels = [
		...(!busy && !readOnly && !outlining && !open.length && !unsentAnswers(c, task).length && !approved(task) && task.text.trim() && task.brief?.trim() ? ["Accept"] : []),
		...(recorded ? ["Review saved answers"] : []),
		...(activity.items.length ? ["Activity details"] : []), ...(activity.failure ? ["Error details"] : []),
	];
	if (!labels.length) return;
	chips({ ...c, w }, sheet, labels, (label) => {
		if (label === "Accept") return nav.approve();
		if (label === "Review saved answers") {
			// Saved answers stay editable until the task is accepted; then (or while drafting) they are only shown, since a change would revise accepted work.
			if (!busy && !readOnly && !outlining && !task.done && !approved(task)) return nav.answer(undefined, "review");
			const answers = task.questions.map((q) => q.answer === undefined ? null : { answer: q.answer, typed: !q.options.includes(q.answer) });
			return nav.modal({ kind: "ask", saved: true, reviewOnly: true, title: "Saved task answers", home: { key: `task:${task.id}`, label: task.name, place: "task" },
				questions: task.questions.map((q) => ({ label: q.id, question: q.q, options: q.options })), tab: task.questions.length, answers: [...answers], recorded: answers, done: () => {} });
		}
		if (label === "Error details") return openActivityError(c, nav);
		nav.modal({ kind: "choice", title: "Task activity", reading: true, text: activity.items.map((item) => `${item.text}${item.state === "error" ? " · failed" : item.state === "cancelled" ? " · stopped" : ""}`).join("\n"), options: [["Close", () => {}]] });
	}, { id: "task-guidance", keys: { Accept: "a", "Review saved answers": "v", "Activity details": "g", "Error details": "d" }, plain: true, focusable: true });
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
	const { p, s, w, shell } = c, plan = planOf(c), task = findTask(plan, s.task ?? ""), sheet = new Sheet(), entry = subjectOf(c)!;
	if (!task) { sheet.add([` ${p.fg("warning", "This task is no longer in the plan.")}`]); back(c, sheet, nav, [], () => {}); return sheet; }
	const outlining = !initialOutlineReady(plan), own = ownsView(c), reply = passivePlanReply(c, entry.id, `task:${task.id}`);
	const talk = (own || reply) && !outlining && planTalk(c), readOnly = readOnlyPlan(c) || !!task.done || outlining;
	// The Plan's tasks sit in a list left of the task (or a rail of numbers), the conversation right of it (or a rail of messages).
	const list = taskPanels(c), railW = list.list === "open" ? list.listW : RAIL, opened = w >= 80 ? w - talkWidth(w, railW) - 2 : w;
	const full = !own && !reply || outlining ? w : talk ? opened : w - FOLDED, lw = full - railW - 2;
	const rail = new Sheet(); taskColumn({ ...c, w: railW }, nav, rail, plan, task, list.list === "rail"); sheet.rail = rail; sheet.railW = railW;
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
		const id = `para:${task.id}:${i}`, mark = isOn(c, id) ? bar : " ", fresh = !task.done && !approved(task) && task.fresh?.includes(i);
		sheet.add(wrap(p.fg("text", safeText(para)), lw - 6).map((line) => fresh ? ` ${mark}${edge}${p.surface(` ${line}`, lw - 4, changed)}` : ` ${mark}  ${line}`), id);
		sheet.add([""]);
	}
	const drafting = ownsView(c) && [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === subjectOf(c)?.id && run.scope.task === task.id);
	const queuedDraft = ownTaskQueue(c, task) > 0;
	taskGuidance(c, nav, sheet, task, lw, drafting || queuedDraft, readOnly || !!plan.closed, outlining);
	if (outlining) planClarification(c, nav, sheet, lw);
	planningRecovery(c, nav, sheet, plan, lw, task);
	const references = ([ ["Research", task.research] ] as const).filter(([, text]) => text?.trim());
	if (references.length) chips({ ...c, w: lw }, sheet, references.map(([title]) => title), (title) => {
		const text = references.find(([label]) => label === title)?.[1];
		if (text) nav.modal({ kind: "choice", title, text, reading: true, options: [["Close", () => {}]] });
	}, { id: "reference", keys: { Research: "r" }, plain: true, focusable: true });
	if (task.brief?.trim()) sheet.add([section({ ...c, w: lw }, "Implementation brief", readOnly || plan.closed ? "Saved brief" : "Review before Accept"), "",
		...paragraphs(task.brief).flatMap((para) => [...wrap(p.fg("text", safeText(para)), lw - 4).map((line) => `  ${line}`), ""])]);
	const ask = own && s.ask?.home.key === `task:${task.id}` ? s.ask : undefined;
	const canAnswerPreview = !outlining && !own && !s.previewProject && entry.open && !task.done;
	const canAnswer = !outlining && !task.done && !plan.closed && (ask ? own : !drafting && !queuedDraft && (own && !readOnly || canAnswerPreview));
	taskQuestionCue(c, nav, sheet, task, lw, canAnswer, compact);
	sheet.fixed = new Sheet();
	back({ ...c, w: full }, sheet.fixed, nav, [], () => {});
	if ((own || reply) && !outlining) attachTalk(reply ? savedPlanConversation(c, entry.id) : c, nav, sheet, `task:${task.id}`, full, opened, EMPTY(entry, task), lw);
	return sheet;
}
