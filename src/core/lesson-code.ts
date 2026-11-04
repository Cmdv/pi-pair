/** Source-backed code assessments share the lesson's work/history; none of these records grant execution authority. */
import { randomUUID } from "node:crypto";
import { appendHistory } from "./history.ts";
import { sha256 } from "./hash.ts";
import { checkJourney, currentStep, expectRevision, save, taught, type Journey } from "./lesson.ts";
import { codeChunk, relevantFiles, updateNote, type Note } from "./notes.ts";
import { isProjectPath } from "../../protocol/paths.ts";
import type { Snapshot } from "./precheck.ts";
import type { Work } from "./work.ts";

/** Projecting scoped notes must not invalidate evidence merely by reordering JSON keys. */
function ordered(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(ordered);
	if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, ordered(item)]));
	return value;
}
export const guidanceVersion = (note: Note) => {
	// Ownership is checked by codeGuidance and the captured Work/context binding. The
	// pure-engine task alias disappears on detach; it is not a change to guidance.
	const { task: _task, ...guidance } = note;
	return sha256(Buffer.from(JSON.stringify(ordered(guidance))));
};
export function codeGuidance(work: Work, task: string | undefined, note: string): Note {
	const value = work.notes[note];
	// Pinned where the user writes: read code, or a file they have yet to create (recorded as absent when the note was written).
	const pinned = value && (value.code.text !== undefined || value.baselines?.[value.path] === null);
	if (!value || value.task !== task || value.kind !== "guidance" || value.done || !pinned || !value.baselines) throw new Error("Use an open guidance note in this lesson task, pinned on code you read in this request or on a file the user has yet to create.");
	// A file without a baseline counts as changed at every check, so naming files later never hides the user's changes.
	return value;
}
function at(work: Work, task: string | undefined, revision: number, step: string) {
	const journey = expectRevision(work, task, revision), current = currentStep(journey);
	if (!journey || current?.id !== step || current.expectation !== "code" || !taught(current)) throw new Error("This request does not own the current taught code step.");
	return { journey, current };
}
function update(work: Work, task: string | undefined, journey: Journey, step: string, code: NonNullable<Journey["steps"][number]["code"]>, advance = false, cancellation = false) {
	const next = { ...journey, revision: journey.revision + 1, position: journey.position + Number(advance), steps: journey.steps.map((item) => item.id === step ? { ...item, code } : item) };
	if (!cancellation) return save(work, task, next);
	checkJourney(next);
	return { ...work, lesson: { ...work.lesson!, paths: { ...work.lesson!.paths, [task ?? "0"]: next } } };
}
function history(work: Work, task: string | undefined, step: string, note: string, check: string, suffix: string, text: string, user = false): Work {
	return appendHistory(work, { id: `${check}:${suffix}`, time: Date.now(), channel: "learn", task, step, note, check, kind: "message", who: user ? "You" : "Model", ...(user ? { action: true as const } : {}), text });
}
export function linkCode(work: Work, task: string | undefined, revision: number, step: string, note: string, expect?: string[], start?: Record<string, string | null>): Work {
	const { journey, current } = at(work, task, revision, step);
	codeGuidance(work, task, note);
	if (current.code && work.notes[current.code.note]) throw new Error("This step already has guidance; revise its existing note instead.");
	if (Object.values(work.lesson!.paths ?? {}).some((path) => path.steps.some((item) => item.id !== step && item.code?.note === note))) throw new Error("Guidance belongs to one code step only.");
	return update(work, task, journey, step, { note, attempts: [], ...(expect ? { expect } : {}), ...(start ? { start } : {}) });
}
export function checkCodeEvidence(work: Work) {
	for (const [taskKey, journey] of Object.entries(work.lesson?.paths ?? {})) for (const step of journey.steps) {
		if (!step.code) continue;
		const task = taskKey === "0" ? undefined : taskKey;
		if (work.notes[step.code.note] && work.notes[step.code.note].task !== task) throw new Error("Code guidance belongs to another task.");
		for (const attempt of step.code.attempts) {
			if (Object.entries(attempt.snapshot).some(([path, source]) => !isProjectPath(path) || (source.text === null ? source.digest !== null : sha256(Buffer.from(source.text)) !== source.digest))) throw new Error("Invalid saved code evidence.");
			if (!work.notes[step.code.note]) continue; // Dismiss removes its thread. Historical assessments never restore it or unlock Next.
			const entries = (work.history ?? []).filter((entry) => entry.check === attempt.id);
			if (entries.some((entry) => entry.task !== task || entry.step !== step.id || entry.note !== step.code!.note) || !entries.some((entry) => entry.id === `${attempt.id}:checking`)
				|| (attempt.state !== "checking" && !entries.some((entry) => entry.id === `${attempt.id}:result` && entry.text === codeFeedback(attempt)))) throw new Error("Code check evidence is missing or inconsistent.");
		}
	}
}
export type CodeAttempt = NonNullable<Journey["steps"][number]["code"]>["attempts"][number];
export const codeFeedback = (attempt: CodeAttempt) => attempt.state === "cancelled" ? "The code check did not finish; no pass was recorded." : `${attempt.state === "passed" ? "Code check passed. Ready for Next." : "Code check needs changes."} ${attempt.result!.feedback}`;
/** `asked` is the user's Check my changes; otherwise the model checked the capture sent with the user's message on the card. */
export function beginCode(work: Work, task: string | undefined, revision: number, step: string, snapshot: Snapshot, asked = true): Work {
	const { journey, current } = at(work, task, revision, step), code = current.code;
	if (!code) throw new Error("Link the code step to its guidance note first.");
	const note = codeGuidance(work, task, code.note);
	// Every file the guidance names, plus any other file the user changed since the step was written.
	if (!relevantFiles(note).every((path) => Object.hasOwn(snapshot, path))) throw new Error("Check every file recorded for this guidance.");
	let next = work;
	const attempts = code.attempts.map((attempt) => {
		if (attempt.state !== "checking") return attempt;
		const cancelled: CodeAttempt = { ...attempt, state: "cancelled" };
		next = history(next, task, step, code.note, attempt.id, "result", codeFeedback(cancelled)); return cancelled;
	});
	const attempt: CodeAttempt = { id: randomUUID(), guidance: guidanceVersion(note), snapshot, state: "checking" };
	next = update(next, task, journey, step, { ...code, attempts: [...attempts, attempt] });
	return history(next, task, step, code.note, attempt.id, "checking", asked ? "Check my saved code changes" : "Checking your saved changes.", asked);
}
export function recordCode(work: Work, task: string | undefined, revision: number, step: string, id: string, passed: boolean, feedback: string): Work {
	const { journey, current } = at(work, task, revision, step), code = current.code, attempt = code?.attempts.at(-1);
	if (!attempt || attempt.id !== id || attempt.state !== "checking" || attempt.result || !feedback.trim()) throw new Error("This code assessment ended, changed or already has a result.");
	return update(work, task, journey, step, { ...code!, attempts: code!.attempts.map((item) => item.id === id ? { ...item, result: { passed, feedback: feedback.trim() } } : item) });
}
/** Only the owning request's settlement can publish a pass; a tool result alone cannot unlock Next. */
export function finishCode(work: Work, task: string | undefined, revision: number, step: string, id: string, valid: boolean): Work {
	const { journey, current } = at(work, task, revision, step), code = current.code, attempt = code?.attempts.at(-1);
	if (!attempt || attempt.id !== id || attempt.state !== "checking") return work;
	const finished: CodeAttempt = { ...attempt, state: valid && attempt.result ? attempt.result.passed ? "passed" : "failed" : "cancelled" };
	if (finished.state !== "cancelled") {
		const note = work.notes[code!.note], source = finished.snapshot[note.path];
		// Evidence from the explicitly assessed snapshot, not a current-file read claim or a new comparison baseline.
		const evidence = codeChunk(note, source?.text === null || source?.text === undefined ? null : Buffer.from(source.text), source?.digest ?? undefined);
		work = { ...work, notes: updateNote(work.notes, note.id, {}, evidence) };
		finished.guidance = guidanceVersion(work.notes[note.id]);
	}
	const next = update(work, task, journey, step, { ...code!, attempts: code!.attempts.map((item) => item.id === id ? finished : item) }, false, finished.state === "cancelled");
	return history(next, task, step, code!.note, id, "result", codeFeedback(finished));
}
export function nextCode(work: Work, task: string | undefined, revision: number, step: string, id: string): Work {
	const { journey, current } = at(work, task, revision, step), code = current.code, attempt = code?.attempts.at(-1);
	if (!code || !attempt || attempt.id !== id || attempt.state !== "passed" || code.continued || guidanceVersion(codeGuidance(work, task, code.note)) !== attempt.guidance) throw new Error("Next needs a current passed check and unchanged guidance.");
	return history(update(work, task, journey, step, { ...code, continued: true }, true), task, step, code.note, id, "next", "Next after the code check", true);
}
