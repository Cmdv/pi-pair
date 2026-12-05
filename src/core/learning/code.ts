/** Source-backed code assessments share the lesson's work/history; none of these records grant execution authority. */
import { randomUUID } from "node:crypto";
import { appendHistory } from "../work/history.ts";
import { sha256 } from "../files/hash.ts";
import { checkJourney, currentStep, expectRevision, save, taught, withMember, type Journey } from "./lesson.ts";
import { codeChunk, relevantFiles, updateCard, type Card } from "../work/cards.ts";
import { validSourceSnapshot, type SourceCheck } from "./source-check.ts";
import type { Snapshot } from "./precheck.ts";
import type { Work } from "../work/work.ts";

/** Projecting scoped cards must not invalidate evidence merely by reordering JSON keys. */
function ordered(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(ordered);
	if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, ordered(item)]));
	return value;
}
export const guidanceVersion = (card: Card) => {
	// Ownership is checked by codeGuidance and the captured Work/context binding. The
	// pure-engine task alias disappears on detach; it is not a change to guidance.
	const { task: _task, ...guidance } = card;
	return sha256(Buffer.from(JSON.stringify(ordered(guidance))));
};
export function codeGuidance(work: Work, task: string | undefined, card: string): Card {
	const value = work.cards[card];
	// Pinned where the user writes: read code, or a file they have yet to create (recorded as absent when the card was written).
	const pinned = value && (value.code.text !== undefined || value.baselines?.[value.path] === null);
	if (!value || value.task !== task || value.kind !== "guidance" || value.done || !pinned || !value.baselines) throw new Error("Use an open guidance card in this lesson task, pinned on code you read in this request or on a file the user has yet to create.");
	// A file without a baseline counts as changed at every check, so naming files later never hides the user's changes.
	return value;
}
function at(work: Work, task: string | undefined, revision: number, step: string) {
	const journey = expectRevision(work, task, revision), current = currentStep(journey);
	if (!journey || current?.id !== step || current.expectation !== "code" || !taught(current)) throw new Error("This request does not own the current taught code step.");
	return { journey, current };
}
function update(work: Work, task: string | undefined, journey: Journey, step: string, code: NonNullable<Journey["steps"][number]["code"]>, advance = false, cancellation = false) {
	// The code card belongs with the lesson that taught the step.
	const next = { ...journey, revision: journey.revision + 1, position: journey.position + Number(advance), steps: journey.steps.map((item) => item.id === step ? withMember({ ...item, code }, code.card) : item) };
	if (!cancellation) return save(work, task, next);
	checkJourney(next);
	return { ...work, lesson: { ...work.lesson!, paths: { ...work.lesson!.paths, [task ?? "0"]: next } } };
}
function history(work: Work, task: string | undefined, step: string, card: string, check: string, suffix: string, text: string, user = false): Work {
	return appendHistory(work, { id: `${check}:${suffix}`, time: Date.now(), channel: "learn", task, step, workCard: card, check, kind: "message", who: user ? "You" : "Model", ...(user ? { action: true as const } : {}), text });
}
export function linkCode(work: Work, task: string | undefined, revision: number, step: string, card: string, expect?: string[], start?: Record<string, string | null>, startTree?: string): Work {
	const { journey, current } = at(work, task, revision, step);
	codeGuidance(work, task, card);
	if (current.code && work.cards[current.code.card]) throw new Error("This step already has guidance; revise its existing card instead.");
	if (Object.values(work.lesson!.paths ?? {}).some((path) => path.steps.some((item) => item.id !== step && item.code?.card === card))) throw new Error("Guidance belongs to one code step only.");
	return update(work, task, journey, step, { card, attempts: [], ...(expect ? { expect } : {}), ...(start ? { start } : {}), ...(startTree ? { startTree } : {}) });
}
export function checkCodeEvidence(work: Work) {
	for (const [taskKey, journey] of Object.entries(work.lesson?.paths ?? {})) for (const step of journey.steps) {
		if (!step.code) continue;
		const task = taskKey === "0" ? undefined : taskKey;
		if (work.cards[step.code.card] && work.cards[step.code.card].task !== task) throw new Error("Code guidance belongs to another task.");
		for (const attempt of step.code.attempts) {
			if (!validSourceSnapshot(attempt.snapshot)) throw new Error("Invalid saved code evidence.");
			if (!work.cards[step.code.card]) continue; // Dismiss removes its thread. Historical assessments never restore it or unlock Next.
			const entries = (work.history ?? []).filter((entry) => entry.check === attempt.id);
			if (entries.some((entry) => entry.task !== task || entry.step !== step.id || entry.workCard !== step.code!.card) || !entries.some((entry) => entry.id === `${attempt.id}:checking`)
				|| (attempt.state !== "checking" && !entries.some((entry) => entry.id === `${attempt.id}:result` && entry.text === codeFeedback(attempt)))) throw new Error("Code check evidence is missing or inconsistent.");
		}
	}
}
export type CodeAttempt = NonNullable<Journey["steps"][number]["code"]>["attempts"][number];
export const codeFeedback = (attempt: CodeAttempt) => attempt.state === "cancelled" ? "The code check did not finish; no pass was recorded." : `${attempt.state === "passed" ? "Code check passed. Ready for Next." : "Code check needs changes."} ${attempt.result!.feedback}`;
/** `asked` is the user's Check my changes; otherwise the model checked the capture sent with the user's message on the card. */
export function beginCode(work: Work, task: string | undefined, revision: number, step: string, snapshot: Snapshot, asked = true): Work {
	const { journey, current } = at(work, task, revision, step), code = current.code;
	if (!code) throw new Error("Link the code step to its guidance card first.");
	const card = codeGuidance(work, task, code.card);
	// Every file the guidance names, plus any other file the user changed since the step was written.
	if (!relevantFiles(card).every((path) => Object.hasOwn(snapshot, path))) throw new Error("Check every file recorded for this guidance.");
	let next = work;
	const attempts = code.attempts.map((attempt) => {
		if (attempt.state !== "checking") return attempt;
		const cancelled: CodeAttempt = { ...attempt, state: "cancelled" };
		next = history(next, task, step, code.card, attempt.id, "result", codeFeedback(cancelled)); return cancelled;
	});
	const attempt: CodeAttempt = { id: randomUUID(), guidance: guidanceVersion(card), snapshot, state: "checking" };
	next = update(next, task, journey, step, { ...code, attempts: [...attempts, attempt] });
	return history(next, task, step, code.card, attempt.id, "checking", asked ? "Check my saved code changes" : "Checking your saved changes.", asked);
}
export function recordCode(work: Work, task: string | undefined, revision: number, step: string, id: string, passed: boolean, feedback: string, nextSteps?: string[]): Work {
	const { journey, current } = at(work, task, revision, step), code = current.code, attempt = code?.attempts.at(-1);
	if (!attempt || attempt.id !== id || attempt.state !== "checking" || attempt.result || !feedback.trim()) throw new Error("This code assessment ended, changed or already has a result.");
	if (passed && nextSteps) throw new Error("Only an unsuccessful code check can suggest next steps.");
	return update(work, task, journey, step, { ...code!, attempts: code!.attempts.map((item) => item.id === id ? { ...item, result: { passed, feedback: feedback.trim(), ...(nextSteps ? { nextSteps: nextSteps.map((line) => line.trim()) } : {}) } } : item) });
}
/** Only the owning request's settlement can publish a pass; a tool result alone cannot unlock Next. */
export function finishCode(work: Work, task: string | undefined, revision: number, step: string, id: string, valid: boolean): Work {
	const { journey, current } = at(work, task, revision, step), code = current.code, attempt = code?.attempts.at(-1);
	if (!attempt || attempt.id !== id || attempt.state !== "checking") return work;
	const finished: CodeAttempt = { ...attempt, state: valid && attempt.result ? attempt.result.passed ? "passed" : "failed" : "cancelled" };
	if (finished.state !== "cancelled") {
		const card = work.cards[code!.card], source = finished.snapshot[card.path];
		// Evidence from the explicitly assessed snapshot, not a current-file read claim or a new comparison baseline.
		const evidence = codeChunk(card, source?.text === null || source?.text === undefined ? null : Buffer.from(source.text), source?.digest ?? undefined);
		work = { ...work, cards: updateCard(work.cards, card.id, {}, evidence) };
		finished.guidance = guidanceVersion(work.cards[card.id]);
	}
	const next = update(work, task, journey, step, { ...code!, attempts: code!.attempts.map((item) => item.id === id ? finished : item) }, false, finished.state === "cancelled");
	return history(next, task, step, code!.card, id, "result", codeFeedback(finished));
}
/** Native Tries retain independently assessed saved bytes; later edits for another Try do not erase a settled pass. */
export function passedSourceCheck(check: SourceCheck, card: Card): boolean {
	const attempt = check.attempts.at(-1);
	return !!attempt && attempt.state === "passed" && attempt.result?.passed === true && attempt.evidence.length > 0
		&& validSourceSnapshot(attempt.snapshot) && card.kind === "guidance" && !card.done && !!card.baselines
		&& (card.code.text !== undefined || card.baselines[card.path] === null)
		&& relevantFiles(card).every((file) => Object.hasOwn(attempt.snapshot, file)) && attempt.guidance === guidanceVersion(card);
}
export function nextCode(work: Work, task: string | undefined, revision: number, step: string, id: string): Work {
	const { journey, current } = at(work, task, revision, step), code = current.code, attempt = code?.attempts.at(-1);
	if (!code || !attempt || attempt.id !== id || attempt.state !== "passed" || code.continued || guidanceVersion(codeGuidance(work, task, code.card)) !== attempt.guidance) throw new Error("Next needs a current passed check and unchanged guidance.");
	return history(update(work, task, journey, step, { ...code, continued: true }, true), task, step, code.card, id, "next", "Next after the code check", true);
}
