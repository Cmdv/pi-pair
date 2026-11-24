/** The Plan task's three fixed centre rows. Read-only details never reuse request authority. */
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { Task } from "../../../core/plans/plan.ts";
import { initialOutlineReady } from "../../../core/plans/plan.ts";
import { planActivity } from "../../conversation/activity.ts";
import { planOf, subjectOf, type Ctx, type Nav } from "../../shell/state.ts";
import type { Sheet } from "../../components/sheet.ts";
import { fitTo, safeText, SPIN, W } from "../../theme/paint.ts";

export function taskActivityStrip(c: Ctx, nav: Nav, sheet: Sheet, task: Task) {
	const { p, shell, ctx, s } = c, plan = planOf(c), owner = subjectOf(c)!, generation = shell.generation;
	const a = planActivity(c), failed = !!a.error, drafted = !!task.text.trim(), running = a.running;
	const canRetry = failed && owner.open && ctx.isIdle() && !shell.runs.serving?.open && !shell.runs.pending.some((run) => run.open);
	const retry = () => {
		if (shell.generation !== generation || subjectOf(c)?.id !== owner.id || s.task !== task.id || planOf(c).revision !== plan.revision || !canRetry) throw new Error("The task changed. Review its current Activity before trying again.");
		shell.requireIdle(ctx);
		if (!initialOutlineReady(plan)) nav.retryOutline?.(); else nav.retryPlanTask(task.id, plan.revision);
	};
	const line = a.interrupted ? `! Interrupted · ${a.label}` : failed ? `! failed · ${a.label}` : running ? `${SPIN[s.frame % SPIN.length]} running` : drafted ? "✓ done" : "○ not drafted";
	const detail = failed ? "Saved drafts and recorded answers are kept." : running ?? a.steps.at(-1)?.text ?? (drafted ? "Task draft saved." : "No draft saved yet.");
	const answers = task.questions.filter((q) => q.answer !== undefined).length;
	const saved = `Saved: task name${drafted ? " and draft text" : ""}; ${answers} recorded answer${answers === 1 ? "" : "s"}.`;
	const details = () => nav.modal({ kind: "choice", title: `Activity · Task ${task.id}`, reading: true,
		toolError: failed ? a.label : undefined,
		text: [line, ...a.steps.map((step) => `${step.state === "error" ? "!" : step.state === "running" ? "⠸" : step.state === "cancelled" ? "○" : "✓"} ${step.text}`),
			...(failed ? ["", saved, a.interrupted ? "Why it stopped:" : "What the model was told:", a.error!, "", "Close dismisses this warning. Esc keeps it."] : a.steps.length ? [] : [detail])].join("\n"),
		disabled: canRetry ? [] : ["Try again"], options: [...(failed ? [["Try again", retry] as [string, () => void]] : []), ["Close", a.dismiss]] });
	sheet.activityMinRows = 3;
	sheet.activity = (width) => {
		const more = `${p.fg("key", "d")} Details`, tail = failed ? `  ${p.fg(canRetry ? "key" : "dim", "t Try again")}` : "";
		sheet.activityRects = [{ id: "activity:details", x: 0, y: 0, w: width, h: 1, region: "page", key: "d", act: details },
			...(canRetry ? [{ id: "activity:retry", x: Math.max(0, width - W(tail)), y: 2, w: W(tail), h: 1, region: "page" as const, key: "t", act: retry }] : [])];
		return [fitTo(p.fg("pageBorder", "── Activity " + "─".repeat(Math.max(2, width - W(more) - 13)) + " ") + more, width),
			fitTo(p.fg(failed ? "error" : running ? "workTeal" : drafted ? "success" : "dim", safeText(line)), width),
			fitTo(fitTo(p.fg("muted", truncateToWidth(safeText(detail).replace(/\s+/g, " "), Math.max(0, width - W(tail)), "…")), Math.max(0, width - W(tail))) + tail, width)];
	};
}
