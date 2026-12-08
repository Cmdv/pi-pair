/** Shared saved-byte availability for Work guidance and pinned Learning Steps. No editor query or assessment here. */
import { namedBaseline, savedChangeHint } from "../../core/learning/saved-changes.ts";
import type { LessonStep } from "../../core/learning/lesson-model.ts";
import type { Card } from "../../core/work/cards.ts";
import type { Snapshot } from "../../core/learning/precheck.ts";
import type { Ctx } from "../shell/state.ts";
import { actualShell } from "../shell/presentation.ts";

export function savedChangesFor(c: Ctx, card: Card, attempts: readonly { state: string; guidance: string; snapshot: Snapshot }[] = [], target = "", pinnedFile?: string) {
	const work = c.shell.work(c.ctx.cwd), named = namedBaseline(card, attempts);
	// Step watches cover only the pin; reference files remain available to assessments.
	const baseline = pinnedFile ? { [pinnedFile]: named[pinnedFile] } : named;
	const origin = work.origin!, path = work.lessonPath?.id ?? origin.record.contexts[origin.contextId].path?.id;
	const owner = JSON.stringify([origin.record.id, origin.contextId, path, target, card.id]);
	const status = c.shell.savedChangeStatus(c.ctx.cwd, owner, baseline);
	const editor = actualShell(c.shell).editor, reason = editor.expected ? editor.unavailable("buffer_state") : undefined;
	return { active: !status.pending && !status.error && status.changed.length > 0, hint: status.error ?? (pinnedFile && status.changed.length ? "Saved change detected." : savedChangeHint(Object.keys(baseline), status.changed)), reason };
}
/** The pin is where the Try asks the learner to write; other files remain check context. */
export function savedTryChangesFor(c: Ctx, card: Card, step: Extract<LessonStep, { kind: "try" }>) {
	return savedChangesFor(c, card, step.check.attempts, step.id, card.path);
}
/** A cancelled or abandoned attempt is not failed code, and never establishes a pass. */
export function checkNotice(c: Ctx, attempt?: { id: string; state: string }): string | undefined {
	if (!attempt || !["checking", "cancelled"].includes(attempt.state)) return;
	const work = c.shell.work(c.ctx.cwd), runs = [c.shell.runs.serving, ...c.shell.runs.pending];
	if (attempt.state === "checking" && runs.some((run) => run?.open && !run.controller.signal.aborted && run.scope.workId === work.origin?.record.id && run.scope.contextId === work.origin?.contextId && run.codeCheck?.attempt === attempt.id)) return;
	// A saved checking row alone cannot prove whether execution was interrupted or is still being admitted.
	return attempt.state === "cancelled" ? "Check cancelled; no pass recorded. Check your saved changes again." : "No pass recorded for this check.";
}
