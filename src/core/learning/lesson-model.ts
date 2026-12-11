/** Version 2: a task/goal path owns Lessons; each Lesson directly owns its ordered Steps.
 * Native contexts persist this shape directly; opening never converts old learning data. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { isProjectPath } from "../../../protocol/paths.ts";
import { checkSourceCheck, sourceCheckSchema } from "./source-check.ts";

const strict = { additionalProperties: false } as const;
const id = Type.String({ minLength: 1, pattern: "\\S" });
const uuid = Type.String({ pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" });
const integer = (minimum = 0) => Type.Integer({ minimum, maximum: Number.MAX_SAFE_INTEGER });
const title = Type.String({ minLength: 1, maxLength: 120 });
const body = Type.String({ minLength: 1, maxLength: 16000 });
const owner = { workId: uuid, contextId: uuid };
export const sourceRangeSchema = Type.Object({ path: id, start_line: integer(1), end_line: integer(1) }, strict);
const questionSchema = Type.Object({
	id, text: Type.String({ minLength: 1, maxLength: 2000 }), context: Type.Optional(Type.String({ minLength: 1, maxLength: 4000 })),
	options: Type.Array(Type.Object({ id, text: Type.String({ minLength: 1, maxLength: 500 }), feedback: Type.String({ minLength: 1, maxLength: 2000 }) }, strict), { minItems: 2, maxItems: 5 }),
	/** Private until a real submission. Choices have stable ids and are already in display order. */
	correct: id,
	attempt: Type.Optional(Type.Object({ id, choice: id, correct: Type.Boolean(), evidence: Type.Array(id, { minItems: 1, uniqueItems: true }) }, strict)),
}, strict);
export const lessonStepSchema = Type.Union([
	Type.Object({ id, title, kind: Type.Literal("read"), body }, strict),
	/** A fenced example in Read prose is not a source preview. Code always names a real range. */
	Type.Object({ id, title, kind: Type.Literal("code"), body, at: sourceRangeSchema }, strict),
	Type.Object({ id, title, kind: Type.Literal("try"), body, check: sourceCheckSchema, example: Type.Optional(body), show: Type.Optional(Type.Boolean()), approved: Type.Optional(Type.Literal(true)), implemented: Type.Optional(Type.Literal(true)) }, strict),
	Type.Object({ id, title, kind: Type.Literal("question"), question: questionSchema }, strict),
]);
export const pathLessonSchema = Type.Union([
	Type.Object({ id, title, state: Type.Literal("untaught"), showTries: Type.Optional(Type.Boolean()), steps: Type.Array(lessonStepSchema, { maxItems: 0 }) }, strict),
	Type.Object({ id, title, state: Type.Literal("taught"), showTries: Type.Optional(Type.Boolean()), steps: Type.Array(lessonStepSchema, { minItems: 1 }) }, strict),
]);
export const lessonPathSchema = Type.Object({
	version: Type.Literal(2), id: uuid, ...owner, revision: integer(1), showTries: Type.Optional(Type.Boolean()),
	/** Originating approach, independent of the current Work preference. */
	approach: Type.Union([Type.Literal("explain"), Type.Literal("checked")]),
	basis: Type.String({ minLength: 1, maxLength: 4000 }), evidence: Type.Array(id, { maxItems: 10, uniqueItems: true }),
	lessons: Type.Array(pathLessonSchema, { minItems: 1, maxItems: 20 }),
	/** Current Lesson index; lessons.length means ended, never task completion. */
	position: integer(),
}, strict);
export type LessonPath = Static<typeof lessonPathSchema>;
export type PathLesson = Static<typeof pathLessonSchema>;
export type LessonStep = Static<typeof lessonStepSchema>;
export type LessonOwner = Pick<LessonPath, "workId" | "contextId">;
export type LessonRevision = LessonOwner & { pathId: string; revision: number };
type Subject = LessonOwner & { pathId?: string; lesson?: string; step?: string; check?: string; attempt?: string };
/** Resolved by the owning Work, not trusted merely because an id appears in a path. */
export type LessonEvidence = Subject & { id: string; kind: "reasoning" | "self-report" | "question" | "code" | "delivery"; outcome: "reported" | "demonstrated" | "difficulty" | "implemented" | "reviewed" | "blocked" };
export type LessonGuidance = Pick<Subject, "workId" | "contextId" | "pathId" | "lesson" | "step"> & { id: string; kind: "guidance" | "explain" | "change" };
export type LessonPathLinks = LessonOwner & { evidence: Readonly<Record<string, LessonEvidence>>; cards: Readonly<Record<string, LessonGuidance>> };
const sameOwner = (a: LessonOwner, b: LessonOwner) => a.workId === b.workId && a.contextId === b.contextId;
export const exampleShown = (step: LessonStep) => step.kind === "try" && !!step.show && !!step.example?.trim();
const done = (step: LessonStep) => step.kind === "question" ? !!step.question.attempt : step.kind !== "try" || step.approved || step.implemented || exampleShown(step) || step.check.attempts.at(-1)?.state === "passed";

/** Validate without rewriting, flattening, advancing, marking read or consulting current files. */
export function checkLessonPath(value: unknown, links: LessonPathLinks): LessonPath {
	if (!Value.Check(lessonPathSchema, value)) throw new Error("Invalid version 2 lesson path data.");
	const path = value;
	if (!sameOwner(path, links)) throw new Error("Lesson path owner mismatch.");
	if (!path.basis.trim() || path.position > path.lessons.length) throw new Error("Invalid lesson path basis or position.");
	const identities = new Set<string>(), guidance = new Set<string>(), outcomes = new Set<string>();
	const identity = (id: string) => {
		if (!id.trim() || identities.has(id)) throw new Error("Duplicate or blank lesson identity.");
		identities.add(id);
	};
	identity(path.id);
	for (const id of path.evidence) {
		const evidence = links.evidence[id];
		if (!evidence || evidence.id !== id || !sameOwner(path, evidence) || !["reasoning", "question"].includes(evidence.kind)) throw new Error("Lesson path basis must be local saved user reasoning.");
	}
	const evidenceFor = (ids: string[], lesson: string, step: string, check: string, attempt: string, kind: "question" | "code", passed: boolean) => {
		for (const id of ids) {
			const entry = links.evidence[id];
			if (outcomes.has(id) || !entry || entry.id !== id || !sameOwner(path, entry) || entry.pathId !== path.id || entry.lesson !== lesson || entry.step !== step
				|| entry.check !== check || entry.attempt !== attempt || entry.kind !== kind || entry.outcome !== (passed ? "demonstrated" : "difficulty")) throw new Error("Lesson check evidence owner, subject or outcome mismatch.");
			outcomes.add(id);
		}
	};
	for (const [index, lesson] of path.lessons.entries()) {
		identity(lesson.id);
		if (!lesson.title.trim() || index < path.position && (lesson.state !== "taught" || !lesson.steps.every(done))
			|| index > path.position && lesson.state !== "untaught") throw new Error("Invalid lesson teaching or progress position.");
		const checks = lesson.steps.filter((step) => step.kind === "try" || step.kind === "question");
		if (checks.length && !path.evidence.length || path.approach === "checked" && (!path.evidence.length || index < path.position && !checks.length)) throw new Error("Checked practice needs saved reasoning and a check in each taught lesson.");
		for (const step of lesson.steps) {
			identity(step.id);
			if (!step.title.trim() || "body" in step && !step.body.trim()) throw new Error("Lesson steps need concrete teaching.");
			if (step.kind === "code" && (!isProjectPath(step.at.path) || step.at.end_line < step.at.start_line)) throw new Error("A Code step needs a project source range with start_line ≤ end_line.");
			if (step.kind === "question") {
				const question = step.question;
				identity(question.id);
				for (const option of question.options) identity(option.id);
				if (!question.text.trim() || question.context !== undefined && !question.context.trim() || question.options.some((option) => !option.text.trim() || !option.feedback.trim())
					|| new Set(question.options.map((option) => option.text.trim())).size !== question.options.length || !question.options.some((option) => option.id === question.correct)) throw new Error("Invalid lesson question or private key.");
				if (question.attempt) {
					const attempt = question.attempt;
					identity(attempt.id);
					if (!question.options.some((option) => option.id === attempt.choice) || attempt.correct !== (attempt.choice === question.correct)) throw new Error("Invalid lesson question attempt.");
					evidenceFor(attempt.evidence, lesson.id, step.id, question.id, attempt.id, "question", attempt.correct);
				}
			}
			if (step.kind === "try") {
				const check = step.check, card = links.cards[check.card];
				identity(check.id);
				if (guidance.has(check.card) || !card || card.id !== check.card || !sameOwner(path, card) || card.kind !== "guidance"
					|| card.pathId !== undefined && card.pathId !== path.id || card.lesson !== undefined && card.lesson !== lesson.id || card.step !== undefined && card.step !== step.id) throw new Error("Try guidance belongs to another owner or step, or is missing/reused.");
				guidance.add(check.card);
				checkSourceCheck(check);
				for (const attempt of check.attempts) {
					identity(attempt.id);
					evidenceFor(attempt.evidence, lesson.id, step.id, check.id, attempt.id, "code", attempt.state === "passed");
				}
			}
		}
	}
	return path;
}

/** Requests retain the full owner and path identity, not an index or a coincidentally equal revision. */
export function expectLessonRevision(path: LessonPath, expected: LessonRevision): void {
	if (!sameOwner(path, expected) || path.id !== expected.pathId || path.revision !== expected.revision) throw new Error("The lesson path changed. Read its current state before trying again.");
}
export const currentLesson = (path: LessonPath): PathLesson | undefined => path.lessons[path.position];
export const lessonTaught = (lesson?: PathLesson) => lesson?.state === "taught";
export function findLessonStep(path: LessonPath, id: string): { lesson: PathLesson; step: LessonStep } | undefined {
	for (const lesson of path.lessons) { const step = lesson.steps.find((step) => step.id === id); if (step) return { lesson, step }; }
	return undefined;
}
/** No parsing markdown for locations and no pretending a Try's instructions are a source preview. */
export const previewRange = (step: LessonStep) => step.kind === "code" ? { ...step.at } : undefined;

/** Read receipts live outside the path/check state, like explicit task completion in the owning Work. */
export const lessonReadReceiptSchema = Type.Object({ ...owner, pathId: uuid, lesson: id, step: id }, strict);
export type LessonReadReceipt = Static<typeof lessonReadReceiptSchema>;
export function checkLessonReadReceipt(path: LessonPath, value: unknown): LessonReadReceipt {
	if (!Value.Check(lessonReadReceiptSchema, value) || !sameOwner(path, value) || value.pathId !== path.id || findLessonStep(path, value.step)?.lesson.id !== value.lesson) throw new Error("Read receipt belongs to another lesson step or owner.");
	return value;
}

function viewLessonStep(step: LessonStep) {
	if (step.kind === "question") {
		const { correct, options, attempt, ...question } = step.question;
		return { ...step, question: {
			...question, options: options.map(({ id, text }) => ({ id, text })),
			...(attempt ? {
				attempt: { ...attempt, evidence: [...attempt.evidence] },
				feedback: options.find((option) => option.id === attempt.choice)!.feedback,
				...(!attempt.correct ? { correct } : {}),
			} : {}),
		} };
	}
	if (step.kind === "try") { const { example, ...exercise } = step; return { ...exercise, ...(step.show && example ? { example } : {}), check: {
		id: step.check.id, card: step.check.card,
		attempts: step.check.attempts.map(({ id, state, result, evidence, reported }) => ({
			id, state, evidence: [...evidence], ...(reported ? { reported } : {}),
			...(state !== "checking" && state !== "cancelled" && result ? { result: structuredClone(result) } : {}),
		})),
	} }; }
	return step.kind === "code" ? { ...step, at: { ...step.at } } : { ...step };
}
/** Reader-safe projection: no Try keys, baselines, snapshots, guidance fingerprints or unsubmitted question keys/feedback. */
export function viewLessonPath(path: LessonPath) {
	return { ...path, evidence: [...path.evidence], lessons: path.lessons.map((lesson) => ({ ...lesson, steps: lesson.steps.map(viewLessonStep) })) };
}
