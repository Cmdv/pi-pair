/** Live Plan Activity and on-demand recovery. Reading a failure never resumes its request. */
import { initialOutlineReady, type Task } from "../../../core/plans/plan.ts";
import { mountActivity, openActivityError, planActivity, unmountActivity } from "../../conversation/activity.ts";
import { planOf, subjectOf, type Ctx, type Nav } from "../../shell/state.ts";
import { mountLiveActivityStrip } from "../../components/activity.ts";
import { chips, type Sheet } from "../../components/sheet.ts";
import { safeText, SPIN, wrap } from "../../theme/paint.ts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const canRetry = (c: Ctx) => !!subjectOf(c)?.open && c.ctx.isIdle() && !c.shell.runs.serving?.open && !c.shell.runs.pending.some((run) => run.open) && !c.shell.queue.length;
/** These are ordinary page controls, not a pinned Activity region. */
function recoveryControls(c: Ctx, sheet: Sheet, details: () => void, retry: () => void, retryLabel = "Try again") {
	chips(c, sheet, ["Details", retryLabel], (label) => label === "Details" ? details() : retry(),
		{ id: "plan-recovery", keys: { [retryLabel]: "t" }, disabled: canRetry(c) ? [] : [retryLabel] });
}
/** Before the first task exists there is no task status to explain an interrupted outline. */
export function outlineActivity(c: Ctx, nav: Nav, sheet: Sheet): void {
	mountActivity(c, sheet, nav);
	const a = planActivity(c);
	if (!a.running && a.error) {
		const empty = !planOf(c).tasks.length;
		sheet.add(["", ...wrap(c.p.fg(empty ? "warning" : "error", empty ? "No task saved yet. Recorded choices and conversation are kept." : "Outline didn't finish. Your saved drafts and recorded answers are kept."), c.w - 2)]);
		recoveryControls(c, sheet, () => openActivityError(c, nav), () => nav.retryOutline?.(), empty ? "Turn idea into task" : "Try again");
	}
}
export function taskActivityStrip(c: Ctx, nav: Nav, sheet: Sheet, task: Task): void {
	// Once the first task appears this strip replaces the outline feed, including its redraw loop.
	unmountActivity(c.s);
	const a = planActivity(c), running = a.running;
	if (!running && !a.error) return;
	const { p, shell, ctx, s } = c, plan = planOf(c), owner = subjectOf(c)!, generation = shell.generation;
	const retry = () => {
		if (shell.generation !== generation || subjectOf(c)?.id !== owner.id || s.task !== task.id || planOf(c).revision !== plan.revision || !canRetry(c)) throw new Error("The task changed. Review its saved draft before trying again.");
		shell.requireIdle(ctx);
		if (!initialOutlineReady(plan)) nav.retryOutline?.(); else nav.retryPlanTask(task.id, plan.revision);
	};
	const answers = task.questions.filter((q) => q.answer !== undefined).length;
	const saved = `Saved: task name${task.text.trim() ? " and draft text" : ""}; ${plural(answers, "recorded answer")}.`;
	const glyph = SPIN[s.frame % SPIN.length], sub = `${plural(a.steps.length, "step")} so far`;
	const warning = a.error ? `${a.interrupted ? "Interrupted" : "Failed"} · ${a.label}` : undefined;
	const line = warning ? `! ${warning}` : `${glyph} running`;
	const details = () => nav.modal({ kind: "choice", title: `Request details · Task ${task.id}`, reading: true, toolError: a.error ? a.label : undefined,
		text: [running ? "Snapshot · captured while Pi was drafting." : "Snapshot · saved request details.", ...(warning ? [line] : []), ...a.steps.map((step) => `${step.state === "error" ? "!" : step.state === "running" ? "⠸" : step.state === "cancelled" ? "○" : "✓"} ${step.text}`),
			...(a.error ? ["", saved, a.interrupted ? "Why it stopped:" : "What the model was told:", a.error] : a.steps.length ? [] : [sub])].join("\n"),
		// Closing a snapshot never dismisses its failure or a later request's recovery notice.
		disabled: canRetry(c) ? [] : ["Try again"], options: [...(a.error ? [["Try again", retry] as [string, () => void], ["Dismiss", a.dismiss] as [string, () => void]] : []), ["Close", () => {}]] });
	if (!running) {
		sheet.add(["", ...wrap(p.fg("error", `${a.interrupted ? "Drafting interrupted" : "Drafting didn't finish"}. ${saved}`), c.w - 2)]);
		recoveryControls(c, sheet, details, retry); return;
	}
	mountLiveActivityStrip(sheet, p, { label: "Details", act: details }, warning, (width) => [
		...wrap(safeText(running).replace(/\s+/g, " "), Math.max(1, width - 2)).slice(0, 2)
			.map((row, i) => `${i ? "  " : `${p.bold(p.fg("workTeal", glyph))} `}${p.fg("text", row)}`),
		`  ${p.fg("muted", sub)}`,
	]);
}
