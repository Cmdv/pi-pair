/** Saved teaching, navigation and single-attempt question evidence; never a mastery score. */
import { randomInt, randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { appendHistory } from "./history.ts";
import { lessonDepth } from "./settings.ts";
import type { Work } from "./work.ts";

export const stepDraftSchema = Type.Object({
	title: Type.String({ minLength: 1, maxLength: 120 }),
	expectation: Type.Union([Type.Literal("read"), Type.Literal("code"), Type.Literal("answer")]),
}, { additionalProperties: false });
export const questionDraftSchema = Type.Object({
	text: Type.String({ minLength: 1, maxLength: 2000 }),
	options: Type.Array(Type.Object({ text: Type.String({ minLength: 1, maxLength: 500 }), feedback: Type.String({ minLength: 1, maxLength: 2000 }) }, { additionalProperties: false }), { minItems: 2, maxItems: 5 }),
	correct: Type.Integer({ minimum: 0, maximum: 4 }),
}, { additionalProperties: false });
const checkSchema = Type.Object({
	id: Type.String({ minLength: 1 }), text: questionDraftSchema.properties.text,
	options: Type.Array(Type.Object({ id: Type.String({ minLength: 1 }), ...questionDraftSchema.properties.options.items.properties }, { additionalProperties: false }), { minItems: 2, maxItems: 5 }),
	correct: Type.String({ minLength: 1 }),
	attempt: Type.Optional(Type.Object({ choice: Type.String({ minLength: 1 }), correct: Type.Boolean() }, { additionalProperties: false })),
	continued: Type.Optional(Type.Literal(true)),
}, { additionalProperties: false });
const sourceSchema = Type.Record(Type.String(), Type.Object({ digest: Type.Union([Type.String(), Type.Null()]), text: Type.Union([Type.String(), Type.Null()]) }, { additionalProperties: false }));
export const codeSchema = Type.Object({ note: Type.String({ minLength: 1 }), attempts: Type.Array(Type.Object({
	id: Type.String({ minLength: 1 }), guidance: Type.String(), snapshot: sourceSchema,
	state: Type.Union([Type.Literal("checking"), Type.Literal("failed"), Type.Literal("passed"), Type.Literal("cancelled")]),
	result: Type.Optional(Type.Object({ passed: Type.Boolean(), feedback: Type.String({ minLength: 1, maxLength: 16000 }) }, { additionalProperties: false })),
}, { additionalProperties: false })), continued: Type.Optional(Type.Literal(true)) }, { additionalProperties: false });
const stepSchema = Type.Object({ ...stepDraftSchema.properties, id: Type.String({ minLength: 1 }), content: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })), check: Type.Optional(checkSchema), code: Type.Optional(codeSchema) }, { additionalProperties: false });
export type QuestionDraft = Static<typeof questionDraftSchema>;
export type Check = Static<typeof checkSchema>;
export const journeySchema = Type.Object({
	revision: Type.Integer({ minimum: 1 }),
	basis: Type.String({ minLength: 1, maxLength: 4000 }),
	evidence: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 10 }),
	steps: Type.Array(stepSchema, { minItems: 1, maxItems: 20 }),
	position: Type.Integer({ minimum: 0 }),
}, { additionalProperties: false });
export type Journey = Static<typeof journeySchema>;
export type StepDraft = Static<typeof stepDraftSchema>;
export const journeyFor = (work: Work, task?: string): Journey | undefined => work.lesson?.paths?.[task ?? "0"];
export const currentStep = (journey?: Journey) => journey?.steps[journey.position];
export const canReadNext = (journey?: Journey) => !!currentStep(journey)?.content && currentStep(journey)?.expectation === "read";
/** The projected path retains its originating policy even if the current approach is Explain. */
export const checked = (work: Work) => !!lessonDepth(work.settings) || work.lesson?.depth === "deep";

export function checkJourney(journey: Journey) {
	if (!Value.Check(journeySchema, journey)) throw new Error("Invalid lesson path data.");
	const checks = journey.steps.flatMap((step) => step.check ? [step.check.id] : []);
	if (!journey.basis.trim() || new Set(journey.evidence).size !== journey.evidence.length || journey.position > journey.steps.length || new Set(journey.steps.map((step) => step.id)).size !== journey.steps.length || new Set(checks).size !== checks.length
		|| journey.steps.some((step, i) => !step.title.trim() || step.content !== undefined && (!step.content.trim() || i > journey.position)
			|| step.check && (!step.content || step.expectation !== "answer" || i > journey.position || !step.check.text.trim()
				|| new Set(step.check.options.map((option) => option.id)).size !== step.check.options.length
				|| new Set(step.check.options.map((option) => option.text.trim())).size !== step.check.options.length
				|| step.check.options.some((option) => !option.text.trim() || !option.feedback.trim())
				|| !step.check.options.some((option) => option.id === step.check!.correct)
				|| step.check.attempt && (!step.check.options.some((option) => option.id === step.check!.attempt!.choice) || step.check.attempt.correct !== (step.check.attempt.choice === step.check.correct))
				|| step.check.continued && (!step.check.attempt || i >= journey.position))
			|| step.code && (!step.content || step.expectation !== "code" || i > journey.position || new Set(step.code.attempts.map((attempt) => attempt.id)).size !== step.code.attempts.length
				|| step.code.attempts.some((attempt, index) => !Object.keys(attempt.snapshot).length || attempt.state === "checking" && index !== step.code!.attempts.length - 1
					|| ["passed", "failed"].includes(attempt.state) && (!attempt.result || attempt.result.passed !== (attempt.state === "passed")))
				|| step.code.continued && (i >= journey.position || step.code.attempts.at(-1)?.state !== "passed"))
			|| i < journey.position && (!step.content || !(step.expectation === "read" || step.expectation === "answer" && step.check?.continued || step.expectation === "code" && step.code?.continued)))) throw new Error("Invalid lesson path or reading position.");
}
export const feedbackFor = (check: Check) => check.attempt ? `${check.attempt.correct ? "Correct." : "Not correct."} ${check.options.find((option) => option.id === check.attempt!.choice)!.feedback}\nAnswer: ${check.options.find((option) => option.id === check.correct)!.text}` : "";
/** No answer keys or per-choice feedback in displayed context/tool results before submission. */
export function viewJourney(journey?: Journey) {
	return journey && { ...journey, steps: journey.steps.map(({ check, ...step }) => {
		if (!check) return step;
		const { correct, options, attempt, ...question } = check;
		return { ...step, check: { ...question, options: options.map(({ id, text }) => ({ id, text })), ...(attempt ? { correct, attempt: { ...attempt, feedback: feedbackFor(check) } } : {}) } };
	}) };
}
export function save(work: Work, task: string | undefined, journey: Journey): Work {
	if (!work.lesson || work.settings.learning === "off") throw new Error("Turn Learning On in this Work before saving learning.");
	checkJourney(journey);
	return { ...work, lesson: { ...work.lesson, paths: { ...work.lesson.paths, [task ?? "0"]: journey } } };
}
const answered = (text: string) => text.split("\n").some((line) => line.startsWith("→ ") && line !== "→ Skipped (no decision).");
/** Candidates, not certified reasoning: the teacher must interpret what the user actually demonstrated. */
export const reasoningFor = (work: Work, task?: string) => (work.history ?? []).filter((entry) => entry.channel === "learn" && entry.task === task
	&& !entry.note && !entry.action && entry.who === "You" && entry.text.trim() && (entry.kind === "message" || entry.kind === "answer" && answered(entry.text)));
function observed(work: Work, task: string | undefined, basis: string, evidence: string[]) {
	const candidates = reasoningFor(work, task), history = work.history ?? [];
	const skipped = history.findLastIndex((entry) => entry.channel === "learn" && entry.task === task && entry.probe && entry.kind === "answer" && !answered(entry.text));
	if (skipped >= 0 && !history.slice(skipped + 1).some((entry) => evidence.includes(entry.id) && candidates.includes(entry))) throw new Error("The initial probe was skipped. Wait for new user reasoning before planning.");
	if (!basis.trim() || !evidence.length || evidence.some((id) => !candidates.some((entry) => entry.id === id)))
		throw new Error("Base the path on the user's saved Learn reasoning in this task, not an invented assessment.");
}
export function expectRevision(work: Work, task: string | undefined, revision: number): Journey | undefined {
	const current = journeyFor(work, task);
	if ((current?.revision ?? 0) !== revision) throw new Error("The lesson step changed. Read its current state before trying again.");
	return current;
}
/** Adapt only the unvisited future. Already visited and currently taught material keeps its identity and teaching. */
export function planPath(work: Work, task: string | undefined, revision: number, basis: string, evidence: string[], drafts: StepDraft[]): Work {
	const current = expectRevision(work, task, revision);
	observed(work, task, basis, evidence);
	if (!drafts.length || drafts.some((step) => !Value.Check(stepDraftSchema, step) || !step.title.trim())) throw new Error("Give the path at least one concrete step.");
	if (checked(work) && drafts.some((step) => step.expectation === "read")) throw new Error("Checked practice needs an answer or code check, not unchecked reading.");
	const kept = current ? current.steps.slice(0, Math.min(current.steps.length, current.position + 1)) : [];
	if (current && !currentStep(current)) throw new Error("This path has ended; do not append more steps to completed reading.");
	if (kept.length + drafts.length > 20) throw new Error("Keep the path to at most 20 steps.");
	return save(work, task, { revision: revision + 1, basis: basis.trim(), evidence: [...new Set(evidence)], position: current?.position ?? 0,
		steps: [...kept, ...drafts.map((step) => ({ ...step, title: step.title.trim(), id: randomUUID() }))] });
}
export function teachStep(work: Work, task: string | undefined, revision: number, step: string, content: string): Work {
	const journey = expectRevision(work, task, revision), current = currentStep(journey);
	if (!journey || !current || current.id !== step) throw new Error("Teach only this request's current lesson step.");
	if (current.content || !content.trim()) throw new Error("This step is already taught, or its teaching is empty. Continue its discussion instead.");
	return save(work, task, { ...journey, revision: revision + 1, steps: journey.steps.map((item) => item.id === step ? { ...item, content: content.trim() } : item) });
}
/** Reading navigation never marks code, answers, notes, plan tasks or understanding as passed. */
export function readNext(work: Work, task: string | undefined, revision: number): Work {
	const journey = expectRevision(work, task, revision);
	if (!journey || !canReadNext(journey) || checked(work)) throw new Error("This step still needs teaching, an answer or a code check; Next is not available.");
	return save(work, task, { ...journey, revision: revision + 1, position: journey.position + 1 });
}

/** The model may prepare a question, never choose or grade on the user's behalf. */
export function questionStep(work: Work, task: string | undefined, revision: number, step: string, draft: QuestionDraft, historyId?: string): Work {
	const journey = expectRevision(work, task, revision), current = currentStep(journey);
	if (!journey || !current || current.id !== step || current.expectation !== "answer" || !current.content || current.check) throw new Error("Save one question for the current taught answer step only.");
	if (!Value.Check(questionDraftSchema, draft) || !draft.text.trim() || draft.correct >= draft.options.length || draft.options.some((option) => !option.text.trim() || !option.feedback.trim()) || new Set(draft.options.map((option) => option.text.trim())).size !== draft.options.length) throw new Error("Give distinct choices, a valid correct option and feedback for every choice; no recommendations.");
	const options = draft.options.map((option) => ({ ...option, id: randomUUID() })), correct = options[draft.correct].id;
	for (let i = options.length - 1; i > 0; i--) { const j = randomInt(i + 1); [options[i], options[j]] = [options[j], options[i]]; }
	const check: Check = { id: randomUUID(), text: draft.text.trim(), options, correct };
	const next = save(work, task, { ...journey, revision: revision + 1, steps: journey.steps.map((item) => item.id === step ? { ...item, check } : item) });
	return appendHistory(next, { id: historyId ?? `${check.id}:question`, time: Date.now(), channel: "learn", task, step, check: check.id, kind: "question", who: "Model", text: `${check.text}\n${options.map((option) => `- ${option.text}`).join("\n")}` });
}
export function submitAnswer(work: Work, task: string | undefined, revision: number, step: string, question: string, choice: string): Work {
	const journey = expectRevision(work, task, revision), current = currentStep(journey), check = current?.check;
	if (!journey || current?.id !== step || !check || check.id !== question || check.attempt) throw new Error("This question changed or its single attempt was already submitted.");
	const selected = check.options.find((option) => option.id === choice);
	if (!selected) throw new Error("Choose one of this question's saved options.");
	const assessed: Check = { ...check, attempt: { choice, correct: choice === check.correct } };
	let next = save(work, task, { ...journey, revision: revision + 1, steps: journey.steps.map((item) => item.id === step ? { ...item, check: assessed } : item) });
	next = appendHistory(next, { id: `${check.id}:answer`, time: Date.now(), channel: "learn", task, step, check: check.id, kind: "answer", who: "You", text: `${check.text}\n→ ${selected.text}` });
	return appendHistory(next, { id: `${check.id}:feedback`, time: Date.now(), channel: "learn", task, step, check: check.id, kind: "message", who: "Model", text: feedbackFor(assessed) });
}
/** Both outcomes leave feedback visible until this separate user action. An incorrect answer is never mastery. */
export function continueAnswer(work: Work, task: string | undefined, revision: number, step: string, question: string): Work {
	const journey = expectRevision(work, task, revision), current = currentStep(journey), check = current?.check;
	if (!journey || current?.id !== step || !check || check.id !== question || !check.attempt || check.continued) throw new Error("Submit once and read the feedback before Continue.");
	const next = save(work, task, { ...journey, revision: revision + 1, position: journey.position + 1, steps: journey.steps.map((item) => item.id === step ? { ...item, check: { ...check, continued: true } } : item) });
	return appendHistory(next, { id: `${check.id}:continue`, time: Date.now(), channel: "learn", task, step, check: check.id, kind: "message", who: "You", action: true, text: "Continue after question feedback" });
}
