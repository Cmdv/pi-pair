/** The Plan task's fixed Activity panel: the last six rows of the centre. Read-only details never reuse request authority. */
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { Task } from "../../../core/plans/plan.ts";
import { initialOutlineReady } from "../../../core/plans/plan.ts";
import { planActivity } from "../../conversation/activity.ts";
import { planOf, subjectOf, type Ctx, type Nav, type Rect } from "../../shell/state.ts";
import type { Sheet } from "../../components/sheet.ts";
import { filledChip } from "../../components/chip.ts";
import { fitTo, safeText, SPIN, W, wrap, type Tone } from "../../theme/paint.ts";

/** Top and bottom rules with four rows between them; it never scrolls away with the task. */
export const ACTIVITY_ROWS = 6;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** "Done" here describes the drafting operation, never the task's acceptance or a Work's completion. The whole panel opens the
 * details (d); a failure's Try again (t) is its own target and sends one fresh continuation from what is saved, only if still eligible. */
export function taskActivityStrip(c: Ctx, nav: Nav, sheet: Sheet, task: Task) {
	const { p, shell, ctx, s } = c, plan = planOf(c), owner = subjectOf(c)!, generation = shell.generation;
	const a = planActivity(c), failed = !!a.error, drafted = !!task.text.trim(), running = a.running;
	const canRetry = failed && owner.open && ctx.isIdle() && !shell.runs.serving?.open && !shell.runs.pending.some((run) => run.open) && !shell.queue.length;
	const retry = () => {
		if (shell.generation !== generation || subjectOf(c)?.id !== owner.id || s.task !== task.id || planOf(c).revision !== plan.revision || !canRetry) throw new Error("The task changed. Review its current Activity before trying again.");
		shell.requireIdle(ctx);
		if (!initialOutlineReady(plan)) nav.retryOutline?.(); else nav.retryPlanTask(task.id, plan.revision);
	};
	const answers = task.questions.filter((q) => q.answer !== undefined).length;
	const saved = `Saved: task name${drafted ? " and draft text" : ""}; ${plural(answers, "recorded answer")}.`;
	const glyph = running ? SPIN[s.frame % SPIN.length] : failed ? "!" : drafted ? "✓" : "○";
	const tone: Tone = running ? "workTeal" : failed ? "error" : drafted ? "success" : "dim";
	const head = running ? running : failed ? a.summary ?? `${a.label ?? "Drafting"} failed` : a.steps.at(-1)?.text ?? (drafted ? "Task draft saved" : "Not drafted yet");
	const sub = running ? `${plural(a.steps.length, "step")} so far` : failed ? "Saved drafts and recorded answers are kept. Details shows what happened."
		: drafted ? saved : "Ask about this task in the prompt (i) to draft it.";
	const line = a.interrupted ? `! Interrupted · ${a.label}` : failed ? `! failed · ${a.label}` : running ? `${glyph} running` : drafted ? "✓ done" : "○ not drafted";
	const details = () => nav.modal({ kind: "choice", title: `Activity · Task ${task.id}`, reading: true,
		toolError: failed ? a.label : undefined,
		text: [line, ...a.steps.map((step) => `${step.state === "error" ? "!" : step.state === "running" ? "⠸" : step.state === "cancelled" ? "○" : "✓"} ${step.text}`),
			...(failed ? ["", saved, a.interrupted ? "Why it stopped:" : "What the model was told:", a.error!] : a.steps.length ? [] : [sub])].join("\n"),
		// Esc only closes; Close acknowledges the failure, here and after a restart. A later success never hides it by itself.
		disabled: canRetry ? [] : ["Try again"], options: [...(failed ? [["Try again", retry] as [string, () => void]] : []), ["Close", a.dismiss]] });
	// Six rows whenever three rows of the task remain above it; a very short terminal keeps its rules and first line.
	sheet.activityMinRows = 3;
	sheet.activity = (width, maxRows) => {
		const rows = Math.max(0, Math.min(ACTIVITY_ROWS, maxRows)); if (!rows) return [];
		// Both rules start and end in the same columns.
		const top = p.fg("borderMuted", width > 12 ? `╌╌ Activity ${"╌".repeat(width - 12)}` : "╌".repeat(width)), bottom = p.fg("borderMuted", "╌".repeat(width));
		const text = Math.max(1, width - 2), room = ACTIVITY_ROWS - 2 - (failed ? 1 : 0);
		const lines = wrap(safeText(head).replace(/\s+/g, " "), text).slice(0, 2).map((row, i) => `${i ? "  " : `${p.bold(p.fg(tone, glyph))} `}${p.fg(failed ? "error" : "text", row)}`);
		lines.push(...wrap(safeText(sub), text).slice(0, Math.max(0, room - lines.length)).map((row) => `  ${p.fg("muted", row)}`));
		while (lines.length < room) lines.push("");
		const chip = failed ? filledChip(p, { label: "Try again", disabled: !canRetry, focused: s.sel[s.place] === "activity:retry" && !s.chatFocus && !s.listFocus }, Math.max(1, width - 2))[0] : "";
		if (failed) lines.push(`  ${chip}`);
		const all = [top, ...lines.map((row) => fitTo(truncateToWidth(row, width, "…"), width)), bottom];
		const shown = rows >= ACTIVITY_ROWS ? all : rows >= 3 ? [top, ...all.slice(1, rows - 1), bottom] : all.slice(0, rows);
		const rects: Rect[] = [{ id: "activity:details", x: 0, y: 0, w: width, h: shown.length, region: "page", mouseOnly: true, key: "d", label: "Details", act: details }];
		const retryRow = shown.length === ACTIVITY_ROWS ? ACTIVITY_ROWS - 2 : -1;
		if (failed && canRetry && retryRow > 0) rects.push({ id: "activity:retry", x: 2, y: retryRow, w: W(chip), h: 1, region: "page", key: "t", label: "Try again", act: retry });
		else if (failed && canRetry) rects.push({ id: "activity:retry", x: 0, y: 0, w: 0, h: 0, region: "page", mouseOnly: true, key: "t", label: "Try again", act: retry });
		sheet.activityRects = rects;
		return shown;
	};
}
