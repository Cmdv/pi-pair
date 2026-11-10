/** Work library → task overview → full-width task conversation. */
import { approved } from "../../../core/plans/plan.ts";
import { blockState, historyFor } from "../../../core/work/history.ts";
import { WORK_TASK, workRecord, planRecord } from "../../../app/workspace/queries.ts";
import { eligibility } from "../../../core/work/lifecycle.ts";
import { SPIN, W, fitTo, wrap, safeText, type Status } from "../../theme/paint.ts";
import { Sheet, cards, chips, panel, section } from "../../components/sheet.ts";
import { ownsView, showsItem, subjectOf, workDetail, type Ctx, type Nav } from "../../shell/state.ts";
import { otherWork, workHeading } from "./preview.ts";
import { taskView, type Step } from "../../components/task-layout.ts";
import { taskFooter } from "../learning/page.ts";
import { setting } from "../settings/profile.ts";
import { placeList } from "../../components/library.ts";
import { cardsView, workCardsOf } from "./cards.ts";

export const workBusy = ({ ctx, shell }: Ctx) => !ctx.isIdle() || [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open) || shell.queue.length > 0;

export function workActions(c: Ctx): string[] {
	const { shell, ctx } = c, entry = subjectOf(c), task = shell.selectedTask(ctx.cwd);
	if (!entry || !ownsView(c)) return [];
	const navigation = entry.onPlan ? ["Choose task", "View plan"] : [];
	const work = shell.work(ctx.cwd), progress = work.progress[task?.id ?? WORK_TASK], model = shell.settings(ctx.cwd).driver === "model";
	const reports = historyFor(work, "work", task?.id).filter((item) => item.kind === "message" && item.who === "Model" && !item.workCard && item.report);
	// Model-driven Work has Changes beside the conversation, not a duplicate action/shortcut.
	const changes = !model && shell.reviewBatches(ctx.cwd).some((batch) => batch.slices.length || batch.saved?.files.length);
	const review = model ? [] : reports.length ? ["Review changes"] : changes ? ["View changes"] : [];
	if (workBusy(c)) return [...(changes ? ["View changes"] : []), ...navigation];
	if (task?.done) return [...review, "Reopen task", ...navigation];
	if (task && !approved(task)) return ["View task plan", ...navigation];
	const record = workRecord(ctx.cwd, entry.id), context = record.contexts[record.selectedContextId], plan = entry.onPlan ? planRecord(ctx.cwd, entry.id) : undefined;
	const unavailable = eligibility(record, { ...context, participates: true }, plan, model ? "implement" : "guide");
	// Follow-up turns may be paused without undoing an earlier task handback. This exposes
	// the user's acceptance action only; saved reports never grant model/tool authority.
	const handedBack = progress?.outcome === "ready" || reports.some((item) => item.report?.status === "implemented");
	const finish = task ? ["Mark task complete"] : ["More", "Finish work"], continuation = task ? ["Continue"] : [];
	const block = blockState(work, task?.id), resolve = block && !block.resolved ? ["Mark blocker resolved"] : [];
	// What unblocks the Work comes first, then reviewing, then finishing.
	if (unavailable) return [...(record.status === "paused" ? ["Resume work"] : record.status === "finished" ? ["Reopen work"] : plan?.closed ? ["Reopen plan"] : []), ...review, ...(handedBack && task ? finish : []), ...navigation];
	if (resolve.length) return [...resolve, ...review, ...continuation, ...(handedBack ? finish : []), ...navigation];
	if (!progress?.started && !handedBack) return ["Write first prompt", ...navigation];
	if (handedBack) return [...(!model ? ["Review changes"] : []), ...continuation, ...finish, ...navigation];
	if (model) return [...continuation, ...navigation];
	return [...(workCardsOf(c).some((card) => card.kind === "guidance" && !card.done) ? ["Check my changes"] : []),
		...review, ...continuation, ...finish, ...navigation];
}
/** The prompt dock owns this status; it must not scroll away with the conversation. */
export function workStatus(c: Ctx): string | undefined {
	const { shell, ctx, s } = c, entry = subjectOf(c);
	if (!entry || !ownsView(c) || !workDetail(c)) return undefined;
	const task = shell.selectedTask(ctx.cwd), work = shell.work(ctx.cwd), block = blockState(work, task?.id);
	const waiting = entry.open && !work.progress[task?.id ?? WORK_TASK]?.started && !shell.page(ctx.cwd, "work").some((item) => item.kind === "said" || item.kind === "request");
	const status = waiting ? "ready" : shell.label(ctx.cwd) ?? "not started";
	return block && status !== "working" && status !== "done" ? block.resolved ? `${status} · blocker resolved` : "blocked" : status;
}
export type TaskState = "done" | "current" | "open" | "locked";
/** Learning Work follows plan order: earlier tasks are done or current, later ones wait (Skip ahead opens one). Without learning nothing waits. */
export function taskStates(c: Pick<Ctx, "shell" | "ctx">): { task: ReturnType<Ctx["shell"]["load"]>["tasks"][number]; state: TaskState }[] {
	const { shell, ctx } = c, entry = shell.entry(ctx.cwd);
	if (entry?.kind !== "work" || !entry.onPlan) return [];
	const plan = shell.load(ctx.cwd);
	const record = workRecord(ctx.cwd, entry.id), learning = record.profile.learning.enabled;
	const contexts = new Map(Object.values(record.contexts).flatMap((context) => context.binding.kind === "plan-task" ? [[context.binding.taskId, context] as const] : []));
	const done = (task: (typeof plan.tasks)[number]) => task.done || contexts.get(task.id)?.progress === "finished";
	const begun = (task: (typeof plan.tasks)[number]) => !!contexts.get(task.id) && contexts.get(task.id)!.progress !== "idle";
	const current = plan.tasks.find((task) => !done(task) && begun(task) && task.id === shell.selection) ?? plan.tasks.find((task) => !done(task) && approved(task));
	// Learning follows the Plan's order: untouched tasks after the current one wait, greyed, until it is done or the user skips ahead.
	const at = current ? plan.tasks.indexOf(current) : -1;
	return plan.tasks.map((task, i) => ({ task, state: done(task) ? "done" : task === current ? "current" : learning && at >= 0 && i > at && !begun(task) && task.id !== shell.selection ? "locked" : "open" }));
}
/** Where a task stands in the accepted learning route, if any. */
export function focusOf(c: Pick<Ctx, "shell" | "ctx">, taskId: string) {
	const entry = c.shell.entry(c.ctx.cwd); if (entry?.kind !== "work") return undefined;
	const context = Object.values(workRecord(c.ctx.cwd, entry.id).contexts).find((item) => item.binding.kind === "plan-task" && item.binding.taskId === taskId);
	return context?.focus ? { focus: context.focus, targets: context.targets } : undefined;
}
/** What the Next card offers: the current task, and whether it has begun. */
export function nextUp(c: Pick<Ctx, "shell" | "ctx">) {
	const { shell, ctx } = c, entry = shell.entry(ctx.cwd), current = taskStates(c).find((item) => item.state === "current")?.task;
	if (!current || entry?.kind !== "work") return undefined;
	const record = workRecord(ctx.cwd, entry.id), context = Object.values(record.contexts).find((item) => item.binding.kind === "plan-task" && item.binding.taskId === current.id);
	const learning = record.profile.learning.enabled && context?.focus !== "build", begun = !!context && context.progress !== "idle";
	return { task: current, learning, begun, targets: context?.focus === "learn" ? context.targets : [], action: begun ? "Continue task" : learning ? "Start learning" : "Start task" };
}
/** The route is asked for once, before the first task, and only for Works with Learning On. */
export function routeState(c: Pick<Ctx, "shell" | "ctx">) {
	const entry = c.shell.entry(c.ctx.cwd); if (entry?.kind !== "work") return undefined;
	const record = workRecord(c.ctx.cwd, entry.id); if (!record.profile.learning.enabled) return undefined;
	const plan = record.planId ? planRecord(c.ctx.cwd, record.planId) : undefined, route = record.route;
	const working = [c.shell.runs.serving, ...c.shell.runs.pending].some((run) => run?.open && run.scope.route && run.scope.workId === record.id);
	return { record, route, plan, working, stale: route?.status === "accepted" && !!plan && route.planRevision !== plan.revision };
}
/** Route targets read as a list: models end each piece with a full stop, which joins badly. */
const piece = (target: string) => target.trim().replace(/[.;,]+$/, "");
const writes = (targets: string[]) => `You'll write: ${targets.map(piece).join("; ")}`;
export const MANAGE = ["Finish work", "Pause work", "Resume work", "Reopen work", "Detach plan", "Delete work"];
function taskOverview(c: Ctx, nav: Nav): Sheet {
	const { p, w, shell, ctx } = c, entry = subjectOf(c)!, plan = shell.load(ctx.cwd), sheet = new Sheet();
	const states = taskStates(c), done = states.filter((item) => item.state === "done").length, total = plan.tasks.length, next = nextUp(c);
	workHeading(c, sheet, nav);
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
			...(route?.stale ? wrap(p.fg("warning", "The Plan changed since your learning route was accepted."), inner.w - 2).map((line) => ` ${line}`) : []), ""]);
		if (!workBusy(c) && entry.open) chips(inner, card, [next.action, ...(route?.stale ? ["Update route"] : [])], (label) => nav.work(label), { id: "next" });
	} else card.add([` ${p.fg("success", total ? "All tasks are complete." : "No tasks yet.")}`, ...wrap(p.fg("muted", total ? "Finish the work from Manage…, or reopen a task to keep going." : "Add tasks in Plan first."), inner.w - 2).map((line) => ` ${line}`)]);
	panel(c, sheet, next?.learning ? "Next · Learning" : "Next", card);
	return start(taskList(c, sheet, nav, states));
}
/** `waiting` says why every task is greyed: the route has not been chosen yet, or is being worked out. */
function taskList(c: Ctx, sheet: Sheet, nav: Nav, states: ReturnType<typeof taskStates>, waiting?: "route" | "working"): Sheet {
	const { w, shell, ctx } = c, entry = subjectOf(c)!, plan = shell.load(ctx.cwd);
	sheet.add([section(c, "Tasks", plan.goal ? safeText(plan.goal) : "")]);
	cards(c, sheet, states.map(({ task, state }) => {
		const running = [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === entry.id && run.scope.task === task.id && ["work", "guide", "feedback"].includes(run.purpose));
		const queued = shell.queue.items.some((item) => item.task === task.id && ["work", "guide", "feedback"].includes(shell.purposeFor(ctx.cwd, item.home)));
		const status: Status = state === "done" ? { glyph: "✓", word: "done", tone: "success" }
			: !approved(task) ? { glyph: "○", word: "needs approval in Plan", tone: "warning" }
			: running ? { glyph: SPIN[c.s.frame % 10], word: "working", tone: "warning" }
			: queued ? { glyph: "⏳", word: "queued", tone: "warning" }
			: state === "current" ? { glyph: "▶", word: shell.label(ctx.cwd, task) ?? "next", tone: "accent" }
			: state === "locked" ? { glyph: "○", word: waiting ? "after the route" : "later", tone: "dim" }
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
	chips(c, sheet.fixed, ["View plan", "Manage…", "Back"], (label) => label === "Back" ? nav.back() : label === "Manage…" ? manage(c, nav) : nav.work(label), { plain: true, keys: { Back: ctx.isIdle() ? "esc" : "b" } });
	return sheet;
}
/** Before the first task: ask for a route, show it being worked out, or review the proposal. */
function routePanel(c: Ctx, sheet: Sheet, nav: Nav, state: NonNullable<ReturnType<typeof routeState>>) {
	const { p, s, shell, ctx } = c, inner = { ...c, w: c.w - 4 }, card = new Sheet(), say = (text: string, tone: "text" | "muted" | "dim" = "muted") => card.add(wrap(p.fg(tone, safeText(text)), inner.w - 2).map((line) => ` ${line}`));
	const draft = state.route?.status === "draft" ? state.route : undefined, busy = workBusy(c);
	if (state.working) {
		say(`${SPIN[s.frame % 10]} Working out your learning route…`, "text");
		const last = shell.page(ctx.cwd, "route").filter((item) => item.kind === "said" && item.who === "Model").at(-1);
		if (last) say(last.text.split("\n").filter((line) => line.trim()).slice(-3).join(" "));
		say("Answer its questions as they appear. Nothing changes until you accept the route.", "dim");
	} else if (!draft) {
		say("Before the first task, work out what you want to learn across the whole plan.", "text");
		say("Pair asks a few questions about what you already know, then proposes your goals and, for each task, whether you learn by writing it or it is built for you. Nothing changes until you accept it.");
		card.add([""]);
		if (!busy) chips(inner, card, ["Work out my route", "Skip route"], (label) => nav.work(label), { id: "next" });
	} else {
		// Bullets hang so wrapped lines stay under their text, not under the bullet.
		const bullets = (items: string[], indent: number, tone: "text" | "muted") => { for (const item of items) card.add(wrap(p.fg(tone, safeText(item)), Math.max(8, inner.w - indent - 3)).map((line, i) => `${" ".repeat(indent)}${i ? "  " : p.fg("muted", "· ")}${line}`)); };
		const heading = (text: string) => card.add([` ${p.bold(p.fg("text", text))}`]);
		say("Check it, switch any task between Learn and Build, then accept. Nothing starts until you open a task.");
		if (state.plan && draft.planRevision !== state.plan.revision) say("The Plan changed since this route was proposed. Ask again for a fresh one.", "text");
		if (draft.basis) {
			const lines = wrap(p.fg("muted", safeText(draft.basis)), inner.w - 3), shown = lines.slice(0, 4);
			card.add([""]); heading("What Pair heard"); card.add(shown.map((line, i) => ` ${line}${i === 3 && lines.length > 4 ? p.fg("muted", "…") : ""}`));
		}
		if (draft.goals.length) { card.add([""]); heading("Your goals"); bullets(draft.goals.map(piece), 1, "text"); }
		// Learn/Build sit in one column just after the longest task name, so each choice reads with its task.
		const tasks = shell.load(ctx.cwd).tasks, title = (id: string) => `${id}  ${tasks.find((task) => task.id === id)?.name ?? "Removed task"}`, TOGGLE = 18;
		const longest = Math.max(0, ...draft.tasks.map((item) => W(safeText(title(item.taskId))))), column = inner.w - TOGGLE >= 40 ? Math.min(inner.w - TOGGLE, Math.max(20, longest + 5)) : 4;
		if (draft.tasks.length) { card.add([""]); heading("Tasks"); say("Learn: you write it, step by step. Build: made for you."); }
		for (const item of draft.tasks) {
			const focus = s.routeFocus?.[item.taskId] ?? item.focus;
			card.add([""]);
			setting(inner, card, column > 4 ? fitTo(safeText(title(item.taskId)), column - 4).trimEnd() : title(item.taskId), `route:${item.taskId}`, ["Learn", "Build"], focus === "learn" ? 0 : 1, (i) => { s.routeFocus = { ...s.routeFocus, [item.taskId]: i ? "build" : "learn" }; }, undefined, undefined, column);
			if (focus === "build") say("   Made for you; no learning path unless you ask.");
			else if (!item.targets.length) say("   You write it; the details come when it starts.");
			else bullets(item.targets.map(piece), 4, "muted");
		}
		if (draft.targets.length) { card.add([""]); heading("You'll write"); bullets(draft.targets.map(piece), 1, "muted"); }
		// The decision stays in view above the footer however long the review is.
		if (!busy) chips(c, sheet.aboveFooter = new Sheet(), ["Accept route", "Ask again", "Skip route"], (label) => nav.work(label), { id: "next" });
	}
	panel(c, sheet, draft && !state.working ? "Your learning route" : "Next · Learning route", card);
}
/** A later task, read-only: what it asks for, and an explicit way past the order. */
function preview(c: Ctx, nav: Nav, task: ReturnType<Ctx["shell"]["load"]>["tasks"][number], waiting?: "route" | "working") {
	if (waiting) return nav.modal({ kind: "choice", title: `Task ${task.id} · ${task.name}`,
		text: [task.text, "", waiting === "working" ? "Pair is working out your learning route. Tasks open once you accept or skip it." : "Tasks open once you choose how to learn this work: Work out my route, or Skip route to go task by task."].join("\n"),
		options: [...(waiting === "route" && !workBusy(c) ? ["Work out my route", "Skip route"].map((label): [string, () => unknown] => [label, () => nav.work(label)]) : []), ["Back", () => {}]] });
	const earlier = taskStates(c).filter((item) => item.state !== "done" && Number(item.task.id) < Number(task.id)).map((item) => `${item.task.id} · ${item.task.name}`);
	nav.modal({ kind: "choice", title: `Task ${task.id} · ${task.name}`, text: [task.text, "", earlier.length ? `Comes after: ${earlier.join(", ")}.` : "", "Learning follows the plan's order so each task builds on the last. Skipping ahead is fine; nothing is sent until you start."].filter((line, i, all) => line || all[i - 1]).join("\n"),
		options: [["Skip ahead to this task", () => nav.workTask(task.id)], ["Back", () => {}]] });
}
/** Lifecycle actions live behind one menu so the overview's footer stays about the work. */
export function manage(c: Ctx, nav: Nav) {
	const entry = subjectOf(c)!, busy = workBusy(c);
	const route = routeState(c), learning = route?.record.profile.learning.enabled && !busy;
	const labels = [...(learning ? [route?.route?.status === "accepted" ? "Update route" : "Work out my route"] : []), ...(!busy ? [entry.status === "open" ? "Finish work" : entry.status === "paused" ? "Resume work" : "Reopen work", ...(entry.status === "paused" ? ["Finish work"] : []), ...(entry.status === "open" ? ["Pause work"] : []), ...(entry.planId ? ["Detach plan"] : [])] : []), "Delete work"];
	nav.modal({ kind: "choice", title: "Manage work", text: busy ? "Finish or stop the model to change this work's state." : "Finishing never changes the Plan. Learning can continue; reopen Work for further implementation.", options: [...labels.map((label): [string, () => unknown] => [label, () => nav.work(label)]), ["Back", () => {}]] });
}
export function workPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "work");
	if (!ownsView(c)) return otherWork(c, nav);
	if (subjectOf(c)?.onPlan && !c.s.workTask) return taskOverview(c, nav);
	// A request's cards open like a Learning step; otherwise the conversation, with the card panel beside it.
	const cards = cardsView(c, nav);
	if (cards) return taskView(c, nav, "work", cards.step, cards.footer, cards.content);
	return taskView(c, nav, "work", workStep(c, nav), taskFooter(c, nav, "work"));
}
/** The step bar outside Learning: where the task stands and what moves it on. */
function workStep(c: Ctx, nav: Nav): Step {
	const { p, shell, ctx } = c, entry = subjectOf(c)!, task = entry.onPlan ? shell.selectedTask(ctx.cwd) : undefined;
	const actions = workActions(c).filter((label) => label !== "Choose task" && label !== "View plan");
	const labels = actions.flatMap((label) => label === "Write first prompt" && task ? ["Start task", label] : [label]);
	const waiting = workStatus(c) === "ready", busy = workBusy(c);
	// The conversation already shows live activity; don't repeat it in a Now dock.
	const lines = busy ? [] : waiting ? task ? [p.fg("text", "Nothing has been sent yet."), p.fg("muted", "Start task sends the task brief to the model, or write your own first prompt.")]
		: [p.fg("success", "Work is set up. Your profile is saved."), p.fg("muted", "Write your first prompt to begin the work conversation. Nothing has been sent to the model yet.")]
		: [p.fg("text", safeText(workStatus(c) ?? shell.label(ctx.cwd, task) ?? (task?.done ? "Done" : "In progress")))];
	return { title: "Now", lines, labels, act: (label) => nav.work(label) };
}
