/** Live Plan Activity and on-demand recovery. Reading a failure never resumes its request. */
import { truncateToWidth } from "@earendil-works/pi-tui";
import { initialOutlineReady, type Task } from "../../../core/plans/plan.ts";
import { mountActivity, openActivityError, planActivity, unmountActivity } from "../../conversation/activity.ts";
import { planOf, subjectOf, type Ctx, type Nav } from "../../shell/state.ts";
import { LIVE_ACTIVITY_ROWS } from "../../components/activity.ts";
import { chips, type Sheet } from "../../components/sheet.ts";
import { fitTo, safeText, SPIN, wrap } from "../../theme/paint.ts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const canRetry = (c: Ctx) => !!subjectOf(c)?.open && c.ctx.isIdle() && !c.shell.runs.serving?.open && !c.shell.runs.pending.some((run) => run.open) && !c.shell.queue.length;
/** These are ordinary page controls, not a pinned Activity region. */
function recoveryControls(c: Ctx, sheet: Sheet, details: () => void, retry: () => void) {
	chips(c, sheet, ["Details", "Try again"], (label) => label === "Details" ? details() : retry(),
		{ id: "plan-recovery", disabled: canRetry(c) ? [] : ["Try again"] });
}
/** Before the first task exists there is no task status to explain an interrupted outline. */
export function outlineActivity(c: Ctx, nav: Nav, sheet: Sheet): void {
	mountActivity(c, sheet, nav);
	const a = planActivity(c);
	if (!a.running && a.error) {
		sheet.add(["", ...wrap(c.p.fg("error", "Outline didn't finish. Your saved drafts and recorded answers are kept."), c.w - 2)]);
		recoveryControls(c, sheet, () => openActivityError(c, nav), () => nav.retryOutline?.());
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
	const line = a.error ? `! ${a.interrupted ? "Interrupted" : "failed"} · ${a.label}` : `${glyph} running`;
	const details = () => nav.modal({ kind: "choice", title: `Activity · Task ${task.id}`, reading: true, toolError: a.error ? a.label : undefined,
		text: [line, ...a.steps.map((step) => `${step.state === "error" ? "!" : step.state === "running" ? "⠸" : step.state === "cancelled" ? "○" : "✓"} ${step.text}`),
			...(a.error ? ["", saved, a.interrupted ? "Why it stopped:" : "What the model was told:", a.error] : a.steps.length ? [] : [sub])].join("\n"),
		// Esc just closes the reader. Close acknowledges this failure, not a later one.
		disabled: canRetry(c) ? [] : ["Try again"], options: [...(a.error ? [["Try again", retry] as [string, () => void]] : []), ["Close", a.dismiss]] });
	if (!running) { recoveryControls(c, sheet, details, retry); return; }
	sheet.activityMinRows = 3;
	sheet.activity = (width, maxRows) => {
		const rows = Math.min(LIVE_ACTIVITY_ROWS, maxRows); if (rows < 1) return [];
		const room = Math.max(1, rows - 2);
		const top = p.fg("borderMuted", width > 12 ? `╌╌ Activity ${"╌".repeat(width - 12)}` : "╌".repeat(width)), bottom = p.fg("borderMuted", "╌".repeat(width));
		const text = Math.max(1, width - 2), lines = wrap(safeText(running).replace(/\s+/g, " "), text).slice(0, 2)
			.map((row, i) => `${i ? "  " : `${p.bold(p.fg("workTeal", glyph))} `}${p.fg("text", row)}`);
		lines.push(`  ${p.fg("muted", sub)}`);
		if (a.error) lines.push(p.fg("error", "! Failed · d Details"));
		while (lines.length < room) lines.push("");
		const shown = [top, ...lines.slice(0, room).map((row) => fitTo(truncateToWidth(row, width, "…"), width)), bottom].slice(0, rows);
		sheet.activityRects = [{ id: "activity:details", x: 0, y: 0, w: width, h: shown.length, region: "page", mouseOnly: true, key: "d", label: "Details", act: details }];
		return shown;
	};
}
