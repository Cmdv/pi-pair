/** Work library → task overview → full-width task conversation. */
import { approved } from "../../../core/plans/plan.ts";
import type { PlanRecord, WorkRecord } from "../../../core/storage/model.ts";
import { blockState, currentOutcome, historyFor, nextStepsAfter } from "../../../core/work/history.ts";
import { WORK_TASK, contextTask } from "../../../app/workspace/queries.ts";
import { eligibility } from "../../../core/work/lifecycle.ts";
import { SPIN, W, fitTo, wrap, safeText, type Status } from "../../theme/paint.ts";
import { Sheet, cards, chips, panel, section } from "../../components/sheet.ts";
import { foreignWork, ownsView, showsItem, subjectOf, workDetail, hasTaskWorkflow, type Ctx, type Nav } from "../../shell/state.ts";
import { workHeading } from "./preview.ts";
import { actualShell, isPresentation, presentWork, presentedPlan, presentedRecord } from "../../shell/presentation.ts";
import { taskView, type Step } from "../../components/task-layout.ts";
import { taskFooter } from "../learning/page.ts";
import { setting } from "../settings/profile.ts";
import { placeList } from "../../components/library.ts";
import { cardsView, workCardsOf } from "./cards.ts";
import { mountActivity } from "../../conversation/activity.ts";

export const workBusy = ({ ctx, shell }: Ctx) => !ctx.isIdle() || [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open) || shell.queue.length > 0;

export function workActions(c: Ctx, busy = workBusy(c)): string[] {
	const { shell, ctx } = c, entry = subjectOf(c), task = shell.selectedTask(ctx.cwd);
	if (!entry || !ownsView(c) && !isPresentation(shell)) return [];
	const record = presentedRecord(shell, ctx.cwd, entry.id), hasTasks = entry.onPlan || !!record.outline?.length;
	const navigation = [...(hasTasks ? ["Choose task"] : []), ...(entry.onPlan ? ["View plan"] : [])];
	const work = shell.work(ctx.cwd), progress = work.progress[task?.id ?? WORK_TASK], model = shell.settings(ctx.cwd).driver === "model";
	const reports = historyFor(work, "work", task?.id).filter((item) => item.kind === "message" && item.who === "Model" && !item.workCard && item.report);
	// Model-driven Work has Changes beside the conversation, not a duplicate action/shortcut.
	const changes = !model && shell.reviewBatches(ctx.cwd).some((batch) => batch.slices.length || batch.saved?.files.length);
	const review = model ? [] : reports.length ? ["Review changes"] : changes ? ["View changes"] : [];
	if (busy) return [...(changes ? ["View changes"] : []), ...navigation];
	if (task?.done) return [...review, "Reopen task", ...navigation];
	if (entry.onPlan && task && !approved(task)) return ["View task plan", ...navigation];
	const context = record.contexts[record.selectedContextId], plan = entry.onPlan ? presentedPlan(shell, ctx.cwd, entry.id) : undefined;
	const unavailable = eligibility(record, { ...context, participates: true }, plan, model ? "implement" : "guide");
	// Follow-up turns may be paused without undoing an earlier task handback. This exposes
	// the user's acceptance action only; saved reports never grant model/tool authority.
	const handedBack = progress?.outcome === "ready" || reports.some((item) => item.report?.status === "implemented");
	const finish = task ? ["Complete task"] : ["More", openTaskWarning(record, plan) ? "Finish Work…" : "Finish Work"], continuation = task ? ["Continue"] : [];
	const block = blockState(work, task?.id), resolve = block && !block.resolved ? ["Mark blocker resolved"] : [];
	// What unblocks the Work comes first, then reviewing, then finishing.
	if (unavailable) return [...(record.status === "paused" ? ["Resume work"] : record.status === "finished" ? ["Reopen work"] : []), ...review, ...(handedBack && task ? finish : []), ...navigation];
	if (resolve.length) return [...resolve, ...review, ...continuation, ...(handedBack ? finish : []), ...navigation];
	if (!progress?.started && !handedBack) return [...(task ? ["Start task"] : []), ...navigation];
	if (handedBack) return [...(!model ? ["Review changes"] : []), ...continuation, ...finish, ...navigation];
	if (model) return [...continuation, ...navigation];
	return [...(workCardsOf(c).some((card) => card.kind === "guidance" && !card.done) ? ["Check my changes"] : []),
		...review, ...continuation, ...finish, ...navigation];
}
/** Activity owns this status; it must not scroll away with the conversation. */
export function workStatus(c: Ctx): string | undefined {
	const { shell, ctx, s } = c, entry = subjectOf(c);
	if (!entry || !ownsView(c) && !isPresentation(shell) || !workDetail(c)) return undefined;
	const task = shell.selectedTask(ctx.cwd), work = shell.work(ctx.cwd), block = blockState(work, task?.id);
	const waiting = entry.open && !work.progress[task?.id ?? WORK_TASK]?.started && !shell.page(ctx.cwd, "work").some((item) => item.kind === "said" || item.kind === "request");
	const status = waiting ? "ready" : shell.label(ctx.cwd) ?? "not started";
	return block && status !== "working" && status !== "done" ? block.resolved ? `${status} · blocker resolved` : "blocked" : status;
}
export type TaskState = "done" | "current" | "open" | "locked";
/** Use the same completion state for the overview, Finish button and confirmation. */
function taskProgress(record: WorkRecord) {
	const progress = new Map(Object.values(record.contexts).map((context) => [contextTask(context), context.progress]));
	return {
		done: (task: { id: string; done?: boolean }) => task.done || progress.get(task.id) === "finished",
		begun: (task: { id: string }) => (progress.get(task.id) ?? "idle") !== "idle",
	};
}
export function openTaskWarning(record: WorkRecord, plan?: PlanRecord): string | undefined {
	const { done } = taskProgress(record), names = (plan?.tasks ?? record.outline ?? []).filter((task) => !done(task)).map((task) => task.name);
	if (names.length) return `${new Intl.ListFormat("en").format(names)} ${names.length === 1 ? "isn't" : "aren't"} done.`;
}
/** Learning Work follows plan order: earlier tasks are done or current, later ones wait (Skip ahead opens one). Without learning nothing waits. */
export function taskStates(c: Pick<Ctx, "shell" | "ctx">): { task: ReturnType<Ctx["shell"]["load"]>["tasks"][number]; state: TaskState }[] {
	const { shell, ctx } = c, entry = shell.entry(ctx.cwd);
	if (entry?.kind !== "work") return [];
	const plan = shell.load(ctx.cwd);
	const record = presentedRecord(shell, ctx.cwd, entry.id), learning = record.profile.learning.enabled;
	const { done, begun } = taskProgress(record);
	const current = plan.tasks.find((task) => !done(task) && begun(task) && task.id === shell.selection) ?? plan.tasks.find((task) => !done(task) && (!entry.onPlan || approved(task)));
	// Learning follows the task source's order: untouched later tasks wait until the current one is done or the user skips ahead.
	const at = current ? plan.tasks.indexOf(current) : -1;
	return plan.tasks.map((task, i) => ({ task, state: done(task) ? "done" : task === current ? "current" : learning && at >= 0 && i > at && !begun(task) && task.id !== shell.selection ? "locked" : "open" }));
}
/** Where a task stands in the accepted learning route, if any. */
export function focusOf(c: Pick<Ctx, "shell" | "ctx">, taskId: string) {
	const entry = c.shell.entry(c.ctx.cwd); if (entry?.kind !== "work") return undefined;
	const context = Object.values(presentedRecord(c.shell, c.ctx.cwd, entry.id).contexts).find((item) => contextTask(item) === taskId);
	return context?.focus ? { focus: context.focus, targets: context.targets } : undefined;
}
/** What the Next card offers: the current task, and whether it has begun. */
export function nextUp(c: Pick<Ctx, "shell" | "ctx">) {
	const { shell, ctx } = c, entry = shell.entry(ctx.cwd), current = taskStates(c).find((item) => item.state === "current")?.task;
	if (!current || entry?.kind !== "work") return undefined;
	const record = presentedRecord(shell, ctx.cwd, entry.id), context = Object.values(record.contexts).find((item) => contextTask(item) === current.id);
	const learning = record.profile.learning.enabled && context?.focus !== "build", begun = !!context && context.progress !== "idle";
	return { task: current, learning, begun, targets: context?.focus === "learn" ? context.targets : [], action: begun ? "Continue task" : learning ? "Start learning" : "Start task" };
}
/** The route is asked for once, before the first task, and only for Works with Learning On. */
export function routeState(c: Pick<Ctx, "shell" | "ctx">) {
	const entry = c.shell.entry(c.ctx.cwd); if (entry?.kind !== "work") return undefined;
	const record = presentedRecord(c.shell, c.ctx.cwd, entry.id); if (!record.profile.learning.enabled) return undefined;
	const plan = record.planId ? presentedPlan(c.shell, c.ctx.cwd, record.planId) : undefined, route = record.route;
	const working = [c.shell.runs.serving, ...c.shell.runs.pending].some((run) => run?.open && run.scope.route && run.scope.workId === record.id);
	return { record, route, plan, working, stale: route?.status === "accepted" && !!plan && route.planRevision !== plan.revision };
}
/** Route targets read as a list: models end each piece with a full stop, which joins badly. */
const piece = (target: string) => target.trim().replace(/[.;,]+$/, "");
const writes = (targets: string[]) => `You'll write: ${targets.map(piece).join("; ")}`;
export const learningControls = (c: Ctx): string[] => subjectOf(c)?.profile?.learning.enabled && subjectOf(c)?.open ? ["Edit learning"] : [];
function taskOverview(c: Ctx, nav: Nav): Sheet {
	const { p, w, shell, ctx } = c, entry = subjectOf(c)!, plan = shell.load(ctx.cwd), sheet = new Sheet();
	const states = taskStates(c), done = states.filter((item) => item.state === "done").length, total = plan.tasks.length, next = nextUp(c);
	workHeading(c, sheet, nav);
	const goal = presentedRecord(shell, ctx.cwd, entry.id).intent?.trim() || plan.goal;
	if (goal) sheet.add([section(c, "Goal"), ...wrap(p.fg("text", safeText(goal)), Math.max(1, w - 2)).map((line) => ` ${line}`), ""]);
	mountActivity(c, sheet, nav);
	// With nothing selected yet the cursor starts on the first task card (Enter only opens it; nothing is sent),
	// or the topmost box below the heading when the route review hides the cards.
	const top = sheet.rects.length, start = (out: Sheet) => { if (!c.s.sel.work) c.s.sel.work = (out.rects.find((rect) => rect.id.startsWith("work-task:")) ?? out.rects[top])?.id; return out; };
	sheet.add([` ${p.fg("text", `${total ? Math.round(done / total * 100) : 0}% complete`)}  ${p.meter(done, total, 10)}  ${p.fg("muted", `${done} of ${total} tasks`)}`, ""]);
	const card = new Sheet(), inner = { ...c, w: w - 4 }, route = routeState(c);
	const untouched = !states.some((item) => item.state === "done") && !Object.values(route?.record.contexts ?? {}).some((context) => context.progress !== "idle");
	// Until the route is settled (worked out and accepted, or skipped) every task waits; the review itself lists them.
	if (route && entry.open && (route.working || route.route?.status === "draft" || !route.route && untouched)) {
		routePanel(c, sheet, nav, route);
		if (!route.working && route.route?.status === "draft") return start(overviewFooter(c, sheet, nav));
		return start(taskList(c, sheet, nav, states.map((item) => item.state === "done" ? item : { ...item, state: "locked" as const }), route.working ? "working" : "route"));
	}
	if (next) {
		card.add([` ${p.bold(p.fg("text", safeText(`Task ${next.task.id} · ${next.task.name}`)))}`,
			...wrap(p.fg("muted", safeText(next.task.text.split("\n")[0] ?? "")), inner.w - 2).slice(0, 2).map((line) => ` ${line}`),
			...(next.targets.length ? wrap(p.fg("text", safeText(writes(next.targets))), inner.w - 2).map((line) => ` ${line}`) : []),
			...(next.learning && !next.begun ? wrap(p.fg("dim", "Teaching, practice and checks happen inside the task. Nothing is sent until you start."), inner.w - 2).map((line) => ` ${line}`) : []),
			...(route?.stale ? wrap(p.fg("warning", "The Plan changed since your learning setup was accepted."), inner.w - 2).map((line) => ` ${line}`) : []), ""]);
		if (!workBusy(c) && entry.open) chips(inner, card, [next.action], (label) => nav.work(label), { id: "next", keys: { [next.action]: next.begun ? "n" : "s" } });
	} else card.add([` ${p.fg("success", total ? "All tasks are complete." : "No tasks yet.")}`, ...wrap(p.fg("muted", total ? "Finish the work from Manage Work, or reopen a task to keep going." : entry.onPlan ? "Add tasks in Plan first." : "Work out a small outline from your goal first."), inner.w - 2).map((line) => ` ${line}`)]);
	panel(c, sheet, next?.learning ? "Next · Learning" : "Next", card);
	return start(taskList(c, sheet, nav, states));
}
/** `waiting` says why every task is greyed: the route has not been chosen yet, or is being worked out. */
function taskList(c: Ctx, sheet: Sheet, nav: Nav, states: ReturnType<typeof taskStates>, waiting?: "route" | "working"): Sheet {
	const { w, shell, ctx } = c, entry = subjectOf(c)!;
	if (!states.length) return overviewFooter(c, sheet, nav);
	sheet.add([section(c, "Tasks")]);
	cards(c, sheet, states.map(({ task, state }) => {
		const running = [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === entry.id && run.scope.task === task.id && ["work", "guide", "feedback"].includes(run.purpose));
		const queued = shell.queue.items.some((item) => item.task === task.id && ["work", "guide", "feedback"].includes(shell.purposeFor(ctx.cwd, item.home)));
		const status: Status = state === "done" ? { glyph: "✓", word: "done", tone: "success" }
			: entry.onPlan && !approved(task) ? { glyph: "○", word: "needs approval in Plan", tone: "warning" }
			: running ? { glyph: SPIN[c.s.frame % 10], word: "working", tone: "warning" }
			: queued ? { glyph: "⏳", word: "queued", tone: "warning" }
			: state === "current" ? { glyph: "▶", word: shell.label(ctx.cwd, task) ?? "next", tone: "accent" }
			: state === "locked" ? { glyph: "○", word: waiting ? "after learning setup" : "later", tone: "dim" }
			: { glyph: "○", word: shell.label(ctx.cwd, task) ?? "not started", tone: "muted" };
		const act = state === "locked" ? () => preview(c, nav, task, waiting) : () => nav.workTask(task.id);
		const focus = focusOf(c, task.id), text = focus?.focus === "learn" && focus.targets.length ? writes(focus.targets) : focus?.focus === "build" ? `Build · ${task.text}` : task.text;
		return { id: `work-task:${task.id}`, title: `${task.id}  ${task.name}`, status, text, act, muted: state === "locked", current: state === "current" };
	}), w - 1);
	return overviewFooter(c, sheet, nav);
}
function overviewFooter(c: Ctx, sheet: Sheet, nav: Nav): Sheet {
	const { ctx } = c;
	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, [...(subjectOf(c)?.onPlan ? ["View plan"] : []), ...learningControls(c), "Manage Work", "Back"], (label) => label === "Back" ? nav.back() : label === "Manage Work" ? manage(c, nav) : nav.work(label), { plain: true, disabled: workBusy(c) ? ["Edit learning"] : [], keys: { "Edit learning": "e", "Manage Work": "m", Back: ctx.isIdle() ? "esc" : "b" } });
	return sheet;
}
/** Before the first task: ask for a route, show it being worked out, or review the proposal. */
function routePanel(c: Ctx, sheet: Sheet, nav: Nav, state: NonNullable<ReturnType<typeof routeState>>) {
	const { p, s, shell, ctx } = c, inner = { ...c, w: c.w - 4 }, card = new Sheet(), say = (text: string, tone: "text" | "muted" | "dim" = "muted") => card.add(wrap(p.fg(tone, safeText(text)), inner.w - 2).map((line) => ` ${line}`));
	const draft = state.route?.status === "draft" ? state.route : undefined, busy = workBusy(c);
	if (state.working) {
		say(`${SPIN[s.frame % 10]} Working out your learning setup…`, "text");
		const last = shell.page(ctx.cwd, "route").filter((item) => item.kind === "said" && item.who === "Model").at(-1);
		if (last) say(last.text.split("\n").filter((line) => line.trim()).slice(-3).join(" "));
		say("Answer its questions as they appear. Nothing changes until you accept the learning setup.", "dim");
	} else if (!draft) {
		say(state.plan ? "Before the first task, work out what you want to learn across the whole plan." : "Turn your goal into a small task outline and choose what to learn or build.", "text");
		say("Pair can ask questions to clarify your goal and reasoning, then proposes a small outline and which tasks use teaching/practice or are built for you. Nothing changes until you accept it.");
		card.add([""]);
		if (!busy) chips(inner, card, ["Set up learning", ...(state.plan || state.record.outline?.length ? ["Skip setup"] : [])], (label) => nav.work(label), { id: "next", keys: { "Set up learning": "s", "Skip setup": "t" } });
	} else {
		// Bullets hang so wrapped lines stay under their text, not under the bullet.
		const bullets = (items: string[], indent: number, tone: "text" | "muted") => { for (const item of items) card.add(wrap(p.fg(tone, safeText(item)), Math.max(8, inner.w - indent - 3)).map((line, i) => `${" ".repeat(indent)}${i ? "  " : p.fg("muted", "· ")}${line}`)); };
		const heading = (text: string) => card.add([` ${p.bold(p.fg("pageHeading", text))}`]);
		say("Check it, switch any task between Learn and Build, then accept. Nothing starts until you open a task.");
		if (state.plan && draft.planRevision !== state.plan.revision) say("The Plan changed since this learning setup was proposed. Ask again for a fresh one.", "text");
		if (draft.basis) {
			const lines = wrap(p.fg("muted", safeText(draft.basis)), inner.w - 3), shown = lines.slice(0, 4);
			card.add([""]); heading("What Pair heard"); card.add(shown.map((line, i) => ` ${line}${i === 3 && lines.length > 4 ? p.fg("muted", "…") : ""}`));
		}
		if (draft.goals.length) { card.add([""]); heading("Your goals"); bullets(draft.goals.map(piece), 1, "text"); }
		// Learn/Build sit in one column just after the longest task name, so each choice reads with its task.
		const tasks = shell.load(ctx.cwd).tasks, title = (id: string) => `${id}  ${draft.tasks.find((task) => task.taskId === id)?.name ?? tasks.find((task) => task.id === id)?.name ?? "Removed task"}`, TOGGLE = 18;
		const longest = Math.max(0, ...draft.tasks.map((item) => W(safeText(title(item.taskId))))), column = inner.w - TOGGLE >= 40 ? Math.min(inner.w - TOGGLE, Math.max(20, longest + 5)) : 4;
		if (draft.tasks.length) { card.add([""]); heading("Tasks"); say("Learn: shared teaching and practice. Build: made for you."); }
		for (const item of draft.tasks) {
			const focus = s.routeFocus?.[item.taskId] ?? item.focus;
			card.add([""]);
			setting(inner, card, column > 4 ? fitTo(safeText(title(item.taskId)), column - 4).trimEnd() : title(item.taskId), `route:${item.taskId}`, ["Learn", "Build"], focus === "learn" ? 0 : 1, (i) => { s.routeFocus = { ...s.routeFocus, [item.taskId]: i ? "build" : "learn" }; }, undefined, undefined, column);
			if (focus === "build") say("   Made for you; no learning path unless you ask.");
			else if (!item.targets.length) say("   Teaching and practice; no coding target required.");
			else bullets(item.targets.map(piece), 4, "muted");
		}
		if (draft.targets.length) { card.add([""]); heading("You'll write"); bullets(draft.targets.map(piece), 1, "muted"); }
		// The decision stays in view above the footer however long the review is.
		if (!busy) chips(c, sheet.aboveFooter = new Sheet(), ["Accept setup", "Ask again", ...(state.plan || state.record.outline?.length ? ["Skip setup"] : [])], (label) => nav.work(label), { id: "next", keys: { "Accept setup": "a", "Ask again": "g", "Skip setup": "t" } });
	}
	panel(c, sheet, draft && !state.working ? "Review learning setup" : "Next · Learning setup", card);
}
/** A later task, read-only: what it asks for, and an explicit way past the order. */
function preview(c: Ctx, nav: Nav, task: ReturnType<Ctx["shell"]["load"]>["tasks"][number], waiting?: "route" | "working") {
	if (waiting) return nav.modal({ kind: "choice", title: `Task ${task.id} · ${task.name}`,
		text: [task.text, "", waiting === "working" ? "Pair is working out your learning setup. Tasks open once you accept or skip it." : "Tasks open once you choose what to learn: Set up learning, or Skip setup to go task by task."].join("\n"),
		options: [...(waiting === "route" && !workBusy(c) ? ["Set up learning", "Skip setup"].map((label): [string, () => unknown] => [label, () => nav.work(label)]) : []), ["Back", () => {}]] });
	const ordered = taskStates(c), position = ordered.findIndex((item) => item.task.id === task.id);
	const earlier = ordered.slice(0, position).filter((item) => item.state !== "done").map((item) => `${item.task.id} · ${item.task.name}`);
	nav.modal({ kind: "choice", title: `Task ${task.id} · ${task.name}`, text: [task.text, "", earlier.length ? `Comes after: ${earlier.join(", ")}.` : "", "Learning normally follows the Plan's saved order. You may start an eligible task out of order; nothing is sent until you start."].filter((line, i, all) => line || all[i - 1]).join("\n"),
		options: [["Skip ahead to this task", () => nav.workTask(task.id)], ["Back", () => {}]] });
}
/** Lifecycle actions live behind one menu so the overview's footer stays about the work. */
export function manage(c: Ctx, nav: Nav) {
	const entry = subjectOf(c)!, shell = actualShell(c.shell), busy = workBusy({ ...c, shell });
	const record = presentedRecord(c.shell, c.ctx.cwd, entry.id), plan = entry.planId ? presentedPlan(c.shell, c.ctx.cwd, entry.planId) : undefined;
	const actions: [string, string][] = [];
	if (!foreignWork(c) && shell.subject === entry.id) actions.push(["Leave", "Leave"]);
	actions.push(entry.status === "finished" ? ["Reopen", "Reopen work"] : [openTaskWarning(record, plan) ? "Finish…" : "Finish", "Finish Work"], ["Delete…", "Delete work"]);
	if (entry.status === "paused") actions.push(["Resume Work", "Resume work"]);
	if (entry.planId) actions.push(["Detach Plan", "Detach plan"]);
	nav.modal({ kind: "choice", title: "Manage Work", layout: "actions", disabled: busy ? actions.map(([label]) => label) : [],
		text: busy ? "Finish or stop the model before changing this Work." : `Manage ${entry.title}. Leaving keeps the Work saved.`,
		options: [...actions.map(([label, action]): [string, () => unknown] => [label, () => nav.work(action)]), ["Cancel", () => {}]] });
}
export function workPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "work");
	if (!ownsView(c)) c = presentWork(c);
	if (!c.s.workTask && hasTaskWorkflow(c)) return taskOverview(c, nav);
	// A request's cards open like a Learning step; otherwise the conversation, with the card panel beside it.
	const cards = cardsView(c, nav);
	const step = cards?.step ?? workStep(c, nav), work = c.shell.work(c.ctx.cwd), task = c.shell.selectedTask(c.ctx.cwd), available = workActions(c);
	const report = historyFor(work, "work", task?.id).findLast((entry) => entry.report);
	// Suggestions belong to this context/handback, not an old card, a completed task or unavailable work.
	if (report && (!report.workCard || report.workCard === cards?.content.card) && !task?.done && subjectOf(c)!.open
		&& !available.some((label) => ["Resume work", "Reopen work", "View task plan"].includes(label))) {
		step.nextSteps = nextStepsAfter(work, task?.id, report.id, report.report?.nextSteps);
	}
	return taskView(c, nav, "work", step, cards?.footer ?? taskFooter(c, nav, "work"), cards?.content);
}
/** Next offers real choices; the prompt already shows the current status. */
function workStep(c: Ctx, nav: Nav): Step {
	const { p, shell, ctx } = c, entry = subjectOf(c)!, task = shell.selectedTask(ctx.cwd);
	const allowed = workActions(c), actions = workActions(c, false).filter((label) => label !== "Choose task" && label !== "View plan");
	const review = (label: string) => label === "Review changes" || label === "View changes";
	const labels = [...actions.filter((label) => !review(label)), ...actions.filter(review)];
	const waiting = workStatus(c) === "ready", busy = workBusy(c), has = (label: string) => allowed.includes(label);
	const text = has("Resume work") ? "Choose Resume work before sending another prompt."
		: has("Reopen work") ? "Choose Reopen work if you want to make more changes."
		: has("View task plan") ? "Open View task plan and Accept its outline and brief before starting."
		: has("Reopen task") ? "Choose another task, or Reopen task to make more changes."
		: has("Mark blocker resolved") ? "Resolve the reported obstacle, then Mark blocker resolved before continuing. Ask here if you need help."
		: has("Start task") ? "Choose Start task to send its brief, or write your own first prompt."
		: waiting ? "Write your first prompt to begin the work conversation."
		: has("Check my changes") ? "Write and save your code, then Check my changes. Ask here if you are stuck."
		: has("Finish Work") || has("Finish Work…") || has("Complete task") ? `Review the changes. Send another prompt for adjustments, or choose ${task ? "Complete task" : "Finish Work"} if you are satisfied.`
		: has("Continue") ? "Choose Continue or send another prompt to keep working."
		: "Send another prompt to continue the work conversation.";
	const work = shell.work(ctx.cwd), report = historyFor(work, "work", task?.id).findLast((item) => item.report && !item.workCard);
	const handover = report && currentOutcome(work, task?.id, report.id);
	const decision = ["Resume work", "Reopen work", "View task plan", "Reopen task", "Start task", "Check my changes"].some(has);
	// Ordinary conversation (including an idle/aborted turn) needs no repeated reminder to prompt again.
	const lines = busy || !handover && !decision ? [] : [p.fg("text", text)];
	return { title: "Next", lines, labels, disabled: labels.filter((label) => !allowed.includes(label)),
		keys: { "Start task": "s", Continue: "n", "Complete task": "c", "Finish Work": "f", "Finish Work…": "f" }, act: (label) => nav.work(label === "Finish Work…" ? "Finish Work" : label) };
}
