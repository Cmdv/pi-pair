/** A task list, task workspace and task-specific side panel. */
import { taskCompleted, type Label } from "../../../core/work/status.ts";
import { approved } from "../../../core/plans/plan.ts";
import type { PlanRecord, WorkRecord } from "../../../core/storage/model.ts";
import { currentOutcome, historyFor, nextStepsAfter } from "../../../core/work/history.ts";
import { WORK_TASK, contextTask } from "../../../app/workspace/queries.ts";
import { eligibility } from "../../../core/work/lifecycle.ts";
import { SPIN, W, fitTo, wrap, safeText, type Status } from "../../theme/paint.ts";
import { Sheet, chips } from "../../components/sheet.ts";
import { foreignWork, ownsView, showsItem, subjectOf, workDetail, type Ctx, type Nav } from "../../shell/state.ts";
import { actualShell, isPresentation, presentWork, presentedPlan, presentedRecord } from "../../shell/presentation.ts";
import { taskView, type Step } from "../../components/task-layout.ts";
import { taskFooter } from "../learning/page.ts";
import { pickSetting } from "../settings/profile.ts";
import { manageMenu } from "../../components/dialog.ts";
import { conversation } from "../../conversation/conversation.ts";
import { cardsView, workCardsOf } from "./cards.ts";
import { workspaceColumns } from "../../components/workspace-layout.ts";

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
	if (busy && !canStartElsewhere(c)) return [...(changes ? ["View changes"] : []), ...navigation];
	if (busy) return [...(task && !taskCompleted(record, task.id) && !progress?.started && entry.open && (!entry.onPlan || approved(task)) ? ["Start task"] : []), ...navigation];
	if (record.status === "finished") return ["Reopen work", ...review, ...navigation];
	if (taskCompleted(record, task?.id)) return [...review, "Reopen task", ...(!openTaskWarning(record, entry.onPlan ? presentedPlan(shell, ctx.cwd, entry.id) : undefined) ? ["Finish Work"] : []), ...navigation];
	if (entry.onPlan && task && !approved(task)) return ["View task plan", ...navigation];
	const context = record.contexts[record.selectedContextId], plan = entry.onPlan ? presentedPlan(shell, ctx.cwd, entry.id) : undefined;
	const unavailable = eligibility(record, { ...context, participates: true }, plan, model ? "implement" : "guide");
	// An earlier task handback keeps acceptance available; it never grants model/tool authority.
	const handedBack = progress?.outcome === "ready" || reports.some((item) => item.report?.status === "implemented");
	const finish = task ? ["Complete task"] : [openTaskWarning(record, plan) ? "Finish Work…" : "Finish Work"];
	if (unavailable) return [...review, ...(handedBack && task ? finish : []), ...navigation];
	if (!progress?.started && !handedBack) return [...(task ? ["Start task"] : []), ...navigation];
	if (handedBack) return [...(!model ? ["Review changes"] : []), ...finish, ...navigation];
	if (model) return navigation;
	return [...(workCardsOf(c).some((card) => card.kind === "guidance" && !card.done) ? ["Check my changes"] : []), ...review, ...finish, ...navigation];
}
/** Activity owns this status; it must not scroll away with the conversation. */
export function workStatus(c: Ctx): string | undefined {
	if (!workDetail(c) || !isPresentation(c.shell) && !ownsView(c)) return undefined;
	return c.shell.label(c.ctx.cwd);
}
/** Only Start gets an explicit interrupt choice. Browsing itself cannot change execution. */
export function canStartElsewhere(c: Ctx) {
	const shell = actualShell(c.shell), run = shell.runs.serving, target = c.s.browseTask;
	return !!target && !foreignWork(c) && !!run?.open && shell.subject === target.workId && run.scope.workId === target.workId && target.id !== run.scope.task && !shell.queue.length && !shell.runs.pending.some((item) => item.open);
}
const stateMarks: Record<Label, [string, Status["tone"]]> = {
	"Not started": ["○", "dim"], Next: ["▸", "accent"], Queued: ["◌", "muted"], Running: ["⠸", "workTeal"],
	"Waiting for you": ["●", "controlFocus"], Interrupted: ["!", "error"], "Ready for review": ["◆", "selection"], Done: ["✓", "success"],
};
export function taskMark(label: Label, frame: number, reason = ""): Status {
	const [glyph, tone] = stateMarks[label];
	return { word: label + reason, tone, glyph: label === "Running" ? SPIN[frame % SPIN.length] : glyph };
}
export type TaskState = "done" | "current" | "open" | "locked";
/** Use the same completion state for the overview, Finish button and confirmation. */
function taskProgress(record: WorkRecord) {
	const progress = new Map(Object.values(record.contexts).map((context) => [contextTask(context), context.progress]));
	return {
		done: (task: { id: string }) => taskCompleted(record, task.id),
		begun: (task: { id: string }) => (progress.get(task.id) ?? "idle") !== "idle",
	};
}
export function openTaskWarning(record: WorkRecord, plan?: PlanRecord): string | undefined {
	const { done } = taskProgress(record), names = (plan?.tasks ?? record.outline ?? []).filter((task) => !done(task)).map((task) => task.name);
	if (names.length) return `${new Intl.ListFormat("en").format(names)} ${names.length === 1 ? "isn't" : "aren't"} done.`;
}
/** Learning suggests Plan order; every task remains available for passive browsing. */
export function taskStates(c: Pick<Ctx, "shell" | "ctx">): { task: ReturnType<Ctx["shell"]["load"]>["tasks"][number]; state: TaskState }[] {
	const { shell, ctx } = c, entry = shell.entry(ctx.cwd);
	if (entry?.kind !== "work") return [];
	const plan = shell.load(ctx.cwd);
	const record = presentedRecord(shell, ctx.cwd, entry.id), learning = record.profile.learning.enabled;
	const { done, begun } = taskProgress(record);
	const current = plan.tasks.find((task) => !done(task) && begun(task) && task.id === shell.selection) ?? plan.tasks.find((task) => !done(task) && (!entry.onPlan || approved(task)));
	// The task source's order informs the suggested start, never whether a task can be browsed.
	const at = current ? plan.tasks.indexOf(current) : -1;
	return plan.tasks.map((task, i) => ({ task, state: done(task) ? "done" : task === current ? "current" : learning && at >= 0 && i > at && !begun(task) && task.id !== shell.selection ? "locked" : "open" }));
}
/** Where a task stands in the accepted learning route, if any. */
export function focusOf(c: Pick<Ctx, "shell" | "ctx">, taskId: string) {
	const entry = c.shell.entry(c.ctx.cwd); if (entry?.kind !== "work") return undefined;
	const context = Object.values(presentedRecord(c.shell, c.ctx.cwd, entry.id).contexts).find((item) => contextTask(item) === taskId);
	return context?.focus ? { focus: context.focus, targets: context.targets } : undefined;
}
/** The suggested explicit start action, and whether its task has begun. */
export function nextUp(c: Pick<Ctx, "shell" | "ctx">) {
	const { shell, ctx } = c, entry = shell.entry(ctx.cwd), current = taskStates(c).find((item) => item.state === "current")?.task;
	if (!current || entry?.kind !== "work") return undefined;
	const record = presentedRecord(shell, ctx.cwd, entry.id), context = Object.values(record.contexts).find((item) => contextTask(item) === current.id);
	const learning = record.profile.learning.enabled && context?.focus !== "build", begun = !!context && context.progress !== "idle";
	return { task: current, learning, begun, targets: context?.focus === "learn" ? context.targets : [], action: begun ? undefined : learning ? "Start learning" : "Start task" };
}
/** The route is asked for once, before the first task, and only for Works with Learning On. */
export function routeState(c: Pick<Ctx, "shell" | "ctx">) {
	const entry = c.shell.entry(c.ctx.cwd); if (entry?.kind !== "work") return undefined;
	const record = presentedRecord(c.shell, c.ctx.cwd, entry.id); if (!record.profile.learning.enabled) return undefined;
	const plan = record.planId ? presentedPlan(c.shell, c.ctx.cwd, record.planId) : undefined, route = record.route;
	const working = [c.shell.runs.serving, ...c.shell.runs.pending].some((run) => run?.open && run.scope.route && run.scope.workId === record.id);
	const failure = actualShell(c.shell).conversation.failure(["route"], { subject: record.id, workId: record.id, contextId: record.selectedContextId, planId: record.planId, task: contextTask(record.contexts[record.selectedContextId]) }, c.ctx.cwd);
	return { record, route, plan, working, failure: !working && route?.status !== "accepted" ? failure : undefined, stale: route?.status === "accepted" && !!plan && route.planRevision !== plan.revision };
}
/** Route targets read as a list: models end each piece with a full stop, which joins badly. */
const piece = (target: string) => target.trim().replace(/[.;,]+$/, "");
const writes = (targets: string[]) => `You'll write: ${targets.map(piece).join("; ")}`;
export const learningControls = (c: Ctx): string[] => subjectOf(c)?.profile?.learning.enabled && subjectOf(c)?.open ? ["Edit learning"] : [];
function setupPage(c: Ctx, nav: Nav): Sheet {
	const frame = c; c = { ...c, w: workspaceColumns(c, false).centre };
	const body = new Sheet(), state = routeState(c), busy = workBusy(c), entry = subjectOf(c)!;
	if (state) routePanel(c, body, nav, state);
	const chat = conversation(c, nav, "route", c.w, undefined, "Discuss what you want to learn in the prompt.");
	const y = body.lines.length; body.add(["", ...chat.lines]); body.take(chat, 0, y + 1, c.w);
	const labels = !entry.open || state?.working ? [] : state?.route?.status === "draft" ? ["Accept setup", "Try again", "Skip setup"] : [state?.failure ? "Try again" : "Set up learning", ...(state?.plan || state?.record.outline?.length ? ["Skip setup"] : [])];
	const step: Step = { title: "Learning setup", lines: [], labels, disabled: busy ? labels : [], keys: { "Accept setup": "a", "Set up learning": "s", "Try again": "t", "Skip setup": "" }, act: (label) => nav.work(label) };
	return taskView(frame, nav, "work", step, taskFooter(c, nav, "work"), { title: "Learning setup", body: (_left, into) => { into.add(body.lines); into.take(body, 0, 0, c.w); }, setup: true });
}
export function goalProgress(c: Ctx): { title: string; text: string; reading: true } {
	if (!ownsView(c)) c = presentWork(c);
	const record = presentedRecord(c.shell, c.ctx.cwd, subjectOf(c)!.id), plan = c.shell.load(c.ctx.cwd), selected = c.s.workTask ? c.shell.selectedTask(c.ctx.cwd) : undefined;
	const profile = record.profile, lines = [record.intent?.trim() || plan.goal, "", "Profile", `${profile.driver === "model" ? "Model drives" : "You drive"} · Learning ${profile.learning.enabled ? "On" : "Off"}`];
	if (plan.tasks.length) lines.push("", record.planId ? `Plan: ${plan.title}` : "No plan", `${plan.tasks.filter((task) => taskCompleted(record, task.id)).length} of ${plan.tasks.length} tasks done`, ...(selected ? ["", `Task ${selected.id} · ${selected.name}`, selected.text, ...(selected.brief ? ["", "Brief", selected.brief] : [])] : []));
	return { title: "Goal & progress", text: lines.join("\n"), reading: true };
}
/** Before the first task: ask for a route, show it being worked out, or review the proposal. */
function routePanel(c: Ctx, sheet: Sheet, nav: Nav, state: NonNullable<ReturnType<typeof routeState>>) {
	const { p, s, shell, ctx } = c, inner = { ...c, w: c.w - 4 }, card = new Sheet(), say = (text: string, tone: "text" | "muted" | "dim" = "muted") => card.add(wrap(p.fg(tone, safeText(text)), inner.w - 2).map((line) => ` ${line}`));
	const draft = state.route?.status === "draft" ? state.route : undefined, busy = workBusy(c);
	if (state.failure) {
		card.add(wrap(p.fg("error", "Learning setup didn't finish. Your saved goal and setup chat are kept. Try again continues from them."), inner.w - 2));
		chips(inner, card, ["Details"], () => { const detail = actualShell(shell).conversation.inspectFailure(state.failure!.id, state.failure!.scope, ctx.cwd); if (detail) nav.modal({ kind: "choice", title: "Learning setup · Details", text: detail.text, reading: true, options: [["Close", () => {}]] }); }, { keys: { Details: "d" } });
		card.add([""]);
	}
	if (state.working) {
		say(`${SPIN[s.frame % 10]} Working out your learning setup…`, "text");
		const last = shell.page(ctx.cwd, "route").filter((item) => item.kind === "said" && item.who === "Model").at(-1);
		if (last) say(last.text.split("\n").filter((line) => line.trim()).slice(-3).join(" "));
		say("Answer its questions as they appear. Nothing changes until you accept the learning setup.", "dim");
	} else if (state.route?.status === "accepted") {
		say(state.stale ? "The Plan changed since you accepted this learning setup. Use Edit learning to review your choices." : "Learning setup accepted. Choose a task to begin, or use Edit learning to change your choices.", "text");
		for (const goal of state.route.goals) say(`· ${goal}`);
		card.add([""]);
		const tasks = shell.load(ctx.cwd).tasks;
		for (const item of state.route.tasks) say(`${item.taskId} · ${tasks.find((task) => task.id === item.taskId)?.name ?? "Removed task"} · ${item.focus === "learn" ? "Learn" : "Build"}`);
	} else if (!draft) {
		say(state.plan ? "Before the first task, work out what you want to learn across the whole plan." : "Turn your goal into a small task outline and choose what to learn or build.", "text");
		say("Pair can ask questions to clarify your goal and reasoning, then proposes a small outline and which tasks use teaching/practice or are built for you. Nothing changes until you accept it.");
		card.add([""]);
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
			pickSetting(inner, card, column > 4 ? fitTo(safeText(title(item.taskId)), column - 4).trimEnd() : title(item.taskId), `route:${item.taskId}`, ["Learn", "Build"], focus === "learn" ? 0 : 1, (i) => { s.routeFocus = { ...s.routeFocus, [item.taskId]: i ? "build" : "learn" }; }, undefined, undefined, column);
			if (focus === "build") say("   Made for you; no learning path unless you ask.");
			else if (!item.targets.length) say("   Teaching and practice; no coding target required.");
			else bullets(item.targets.map(piece), 4, "muted");
		}
		if (draft.targets.length) { card.add([""]); heading("You'll write"); bullets(draft.targets.map(piece), 1, "muted"); }
	}
	sheet.add(card.lines); sheet.take(card, 0, sheet.lines.length - card.lines.length, c.w);
}
/** A command opens task-list discussion separately from task delivery and Learning. */
export function taskListPage(c: Ctx, nav: Nav): Sheet {
	if (!ownsView(c)) c = presentWork(c);
	const sheet = conversation(c, nav, ["work", "learn"], c.w, null, "Discuss changes to the task list in the prompt.", true,
		"This is task-list discussion, not task delivery. New Plan tasks still require an explicit addition request; existing Plan changes belong in its Plan discussion.");
	sheet.head = [` ${c.p.bold(c.p.fg("pageHeading", "Task-list changes"))}`];
	sheet.chat = true; sheet.bottom = true; sheet.fixed = new Sheet();
	chips({ ...c, w: c.w - 2 }, sheet.fixed, ["Goal & progress", "Back"], (label) => label === "Back" ? nav.back() : nav.work(label), { id: "foot", plain: true, keys: { "Goal & progress": "g", Back: "b" } });
	return sheet;
}
/** Lifecycle actions live behind one shared menu. */
export function manage(c: Ctx, nav: Nav) {
	const entry = subjectOf(c)!, shell = actualShell(c.shell), busy = workBusy({ ...c, shell });
	const record = presentedRecord(c.shell, c.ctx.cwd, entry.id), plan = entry.planId ? presentedPlan(c.shell, c.ctx.cwd, entry.planId) : undefined;
	nav.modal(manageMenu("Work", entry.title, !foreignWork(c) && shell.subject === entry.id, busy, entry.status === "finished", !!openTaskWarning(record, plan),
		(action) => nav.work(({ Leave: "Leave", Finish: "Finish Work", Reopen: "Reopen work", Delete: "Delete work" })[action])));
}
export function workPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) throw new Error("Choose a Work on Home first.");
	if (!ownsView(c)) c = presentWork(c);
	if (!c.s.workTask && routeState(c)) return setupPage(c, nav);
	// A request's cards open like a Learning step; Changes stays beside the task.
	const cards = cardsView(c, nav);
	const step = cards?.step ?? workStep(c, nav), work = c.shell.work(c.ctx.cwd), task = c.shell.selectedTask(c.ctx.cwd), available = workActions(c);
	const report = historyFor(work, "work", task?.id).findLast((entry) => entry.report);
	// Suggestions belong to this context/handback, not an old card, a completed task or unavailable work.
	if (report && (!report.workCard || report.workCard === cards?.content.card) && !taskCompleted(work, task?.id) && subjectOf(c)!.open
		&& !available.some((label) => ["Reopen work", "View task plan"].includes(label))) {
		const suggestions = nextStepsAfter(work, task?.id, report.id, report.report?.nextSteps);
		if (cards) step.nextSteps = suggestions;
		else if (!workBusy(c)) step.chatNote = [step.chatNote, ...suggestions ?? []].filter(Boolean).join(" ");
	}
	const footer = cards?.footer ?? taskFooter(c, nav, "work");
	if (!cards) footer.keys = { ...footer.keys, "Edit learning": "e", "Manage Work": "m", Back: "b" };
	return taskView(c, nav, "work", step, footer, cards?.content);
}
/** Task actions stay on the page bar; brief guidance belongs to the chat, never a Next block. */
function workStep(c: Ctx, nav: Nav): Step {
	const { shell, ctx } = c, task = shell.selectedTask(ctx.cwd);
	const allowed = workActions(c), actions = workActions(c, false).filter((label) => label !== "Choose task" && label !== "View plan");
	const review = (label: string) => label === "Review changes" || label === "View changes";
	const labels = [...actions.filter((label) => !review(label)), ...actions.filter(review)];
	const waiting = workStatus(c) === "Not started", busy = workBusy(c), has = (label: string) => allowed.includes(label);
	const text = has("Reopen work") ? "Choose Reopen work if you want to make more changes."
		: has("View task plan") ? "Open View task plan and Accept its outline and brief before starting."
		: has("Reopen task") ? has("Finish Work") ? "All tasks are complete. Choose Finish Work on the page bar, or Reopen task to make more changes." : "Choose another task, or Reopen task to make more changes."
		: has("Start task") ? "Choose Start task to send its brief, or write your own first prompt."
		: waiting ? "Write your first prompt to begin the work conversation."
		: has("Check my changes") ? "Write and save your code, then Check my changes. Ask here if you are stuck."
		: has("Finish Work") || has("Finish Work…") || has("Complete task") ? `Review the changes. Send another prompt for adjustments, or choose ${task ? "Complete task" : "Finish Work"} if you are satisfied.`
		: "Send another prompt to continue the work conversation.";
	const work = shell.work(ctx.cwd), report = historyFor(work, "work", task?.id).findLast((item) => item.report && !item.workCard);
	const handover = report && currentOutcome(work, task?.id, report.id);
	const decision = ["Reopen work", "View task plan", "Reopen task", "Start task", "Check my changes"].some(has);
	// Ordinary conversation (including an idle/aborted turn) needs no repeated reminder to prompt again.
	const chatNote = busy || !handover && !decision ? undefined : text;
	const checkReason = actualShell(shell).editor.unavailable("buffer_state");
	return { title: "", lines: [], hideStatus: true, chatNote, labels, reasons: { "Check my changes": checkReason }, disabled: labels.filter((label) => !allowed.includes(label) || label === "Check my changes" && !!checkReason),
		keys: { "Check my changes": "c", "Start task": "s", "Complete task": "c", "Finish Work": "f", "Finish Work…": "f" }, act: (label) => nav.work(label === "Finish Work…" ? "Finish Work" : label) };
}
