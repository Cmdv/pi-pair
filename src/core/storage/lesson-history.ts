/** Native lesson links resolve to canonical Work history, never a Pi transcript or resumed execution. */
import { checkLessonPath, type LessonStep } from "../learning/lesson-model.ts";
import type { SourceCheck } from "../learning/source-check.ts";
import { relevantFiles } from "../work/cards.ts";
import type { LocalContext, ScopedHistory, WorkRecord } from "./model.ts";

type Question = Extract<LessonStep, { kind: "question" }>["question"];
type Subject = { pathId?: string; lesson?: string; step?: string; check?: string; attempt?: string };
const requireLink: (condition: unknown, message: string) => asserts condition = (condition, message) => { if (!condition) throw new Error(message); };

/** Exact coordinates, including the check key AND attempt; equal step names in sibling owners are unrelated. */
export function nativeSubject(context: LocalContext, value: Subject): LessonStep | undefined {
	const path = context.lessonPath;
	requireLink(path && value.pathId === path.id, "Orphaned native lesson path reference.");
	const lesson = path.lessons.find((lesson) => lesson.id === value.lesson);
	requireLink(!value.lesson || lesson, "Orphaned native lesson reference.");
	const step = lesson?.steps.find((step) => step.id === value.step);
	requireLink(!value.step || step, "Orphaned native step reference.");
	if (value.check || value.attempt) {
		const check = step?.kind === "question" ? step.question : step?.kind === "try" ? step.check : undefined;
		requireLink(check && value.check === check.id, "Orphaned native check reference.");
		const attempts = step?.kind === "question" ? (step.question.attempt ? [step.question.attempt] : []) : step?.kind === "try" ? step.check.attempts : [];
		requireLink(!value.attempt || attempts.some((attempt) => attempt.id === value.attempt), "Orphaned native attempt reference.");
	}
	return step;
}

/** Canonical ids are path-scoped too: sibling tasks may use the same local check/attempt names. */
export const lessonHistoryId = (pathId: string, id: string, event: "question" | "answer" | "feedback" | "checking" | "result") => JSON.stringify([pathId, id, event]);
export const lessonQuestionText = (question: Question) => [question.text, ...(question.context ? [question.context] : []), ...question.options.map((option, index) => `${index + 1}. ${option.text}`)].join("\n");
export const lessonQuestionAnswer = (question: Question) => question.options.find((option) => option.id === question.attempt?.choice)!.text;
export const lessonQuestionFeedback = (question: Question) => `${question.attempt!.correct ? "Correct." : "Not quite."} ${question.options.find((option) => option.id === question.attempt!.choice)!.feedback}`;
export const lessonTryFeedback = (attempt: SourceCheck["attempts"][number]) => attempt.state === "cancelled" ? "The code check did not finish; no pass was recorded." : `${attempt.state === "passed" ? "Code check passed." : "Code check needs changes."} ${attempt.result!.feedback}`;

/** Full snapshots and transaction-bound readers use this same validation; reading never repairs missing outcomes. */
export function checkLessonHistory(work: WorkRecord, context: LocalContext): void {
	const path = context.lessonPath!;
	checkLessonPath(path, { workId: work.id, contextId: context.id, evidence: work.evidence, cards: work.cards });
	const rows = work.history.filter((row) => row.contextId === context.id && row.pathId === path.id);
	const expected = new Map<string, { subject: Subject; kind: ScopedHistory["kind"]; who: ScopedHistory["who"]; text?: string; card?: string }>();
	for (const lesson of path.lessons) for (const step of lesson.steps) {
		const subject = { pathId: path.id, lesson: lesson.id, step: step.id };
		if (step.kind === "question") {
			const question = step.question, check = { ...subject, check: question.id };
			expected.set(lessonHistoryId(path.id, question.id, "question"), { subject: check, kind: "question", who: "Model", text: lessonQuestionText(question) });
			if (question.attempt) {
				const attempt = { ...check, attempt: question.attempt.id };
				expected.set(lessonHistoryId(path.id, question.attempt.id, "answer"), { subject: attempt, kind: "answer", who: "You", text: lessonQuestionAnswer(question) });
				expected.set(lessonHistoryId(path.id, question.attempt.id, "feedback"), { subject: attempt, kind: "message", who: "Model", text: lessonQuestionFeedback(question) });
			}
		}
		if (step.kind === "try") {
			const card = work.cards[step.check.card];
			for (const attempt of step.check.attempts) {
				requireLink(relevantFiles(card).every((file) => Object.hasOwn(attempt.snapshot, file)), "Try snapshot is missing a guidance file.");
				const check = { ...subject, check: step.check.id, attempt: attempt.id };
				expected.set(lessonHistoryId(path.id, attempt.id, "checking"), { subject: check, kind: "message", who: "You", card: card.id });
				if (attempt.state !== "checking") expected.set(lessonHistoryId(path.id, attempt.id, "result"), { subject: check, kind: "message", who: "Model", text: lessonTryFeedback(attempt), card: card.id });
			}
		}
	}
	for (const row of rows) {
		nativeSubject(context, row);
		requireLink(row.channel === "learn", "Native lesson history must use its learning channel.");
		if (row.check || row.attempt) requireLink(expected.has(row.id), "Unexpected native submission or assessment history.");
	}
	for (const [id, entry] of expected) {
		const matches = rows.filter((row) => row.id === id), row = matches[0];
		const checking = entry.text === undefined;
		requireLink(matches.length === 1 && row.kind === entry.kind && !row.probe && !row.report && !row.card
			&& (checking ? row.who === "You" && row.action && row.text === "Check my saved code changes" || row.who === "Model" && !row.action && row.text === "Checking your saved changes." : row.who === entry.who && !row.action && row.text === entry.text)
			&& row.workCard === entry.card
			&& (["pathId", "lesson", "step", "check", "attempt"] as const).every((key) => row[key] === entry.subject[key]), "Native lesson check history is missing or inconsistent.");
	}
	const before = (first: string, next: string) => requireLink(rows.findIndex((row) => row.id === first) < rows.findIndex((row) => row.id === next), "Native lesson check history is out of order.");
	for (const lesson of path.lessons) for (const step of lesson.steps) {
		if (step.kind === "question" && step.question.attempt) {
			before(lessonHistoryId(path.id, step.question.id, "question"), lessonHistoryId(path.id, step.question.attempt.id, "answer"));
			before(lessonHistoryId(path.id, step.question.attempt.id, "answer"), lessonHistoryId(path.id, step.question.attempt.id, "feedback"));
		}
		if (step.kind === "try") for (const attempt of step.check.attempts) if (attempt.state !== "checking") before(lessonHistoryId(path.id, attempt.id, "checking"), lessonHistoryId(path.id, attempt.id, "result"));
	}
}
