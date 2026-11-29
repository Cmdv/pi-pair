import { randomUUID } from "node:crypto";
import { sha256 } from "../src/core/files/hash.ts";
import { guidanceVersion } from "../src/core/learning/code.ts";
import { lessonHistoryId, lessonQuestionAnswer, lessonQuestionFeedback, lessonQuestionText, lessonTryFeedback } from "../src/core/storage/lesson-history.ts";
import { localEvidence, type ScopedCard, type ScopedHistory, type WorkRecord } from "../src/core/storage/model.ts";
import type { LocalDelta } from "../src/core/storage/workspace-store.ts";
import { lessonModelFixture } from "./lesson-model-fixtures.ts";

/** Canonical v2 data with real Work-owned evidence, check history and saved source bytes, but no Pi transcript. */
export function savedLessons(work: WorkRecord, ended = false): LocalDelta {
	const { path, links } = lessonModelFixture(ended), owner = { workId: work.id, contextId: work.selectedContextId };
	Object.assign(path, owner, { id: randomUUID(), revision: 1 });
	const ids = new Map(Object.keys(links.evidence).map((id) => [id, randomUUID()]));
	path.evidence = path.evidence.map((id) => ids.get(id)!);
	const history: ScopedHistory[] = [{ ...owner, id: randomUUID(), time: 1, channel: "learn", who: "You", kind: "message", text: "Assignment changes one binding, not the other reference." }];
	const evidence = [localEvidence({ ...owner, id: path.evidence[0], historyId: history[0].id, kind: "reasoning", outcome: "demonstrated", authorship: "user" })];
	const cards: ScopedCard[] = [];
	const add = (entry: Omit<ScopedHistory, "time" | "channel" | "workId" | "contextId">) => history.push({ ...owner, channel: "learn", time: history.length + 1, ...entry });
	for (const lesson of path.lessons) for (const step of lesson.steps) {
		const subject = { pathId: path.id, lesson: lesson.id, step: step.id };
		if (step.kind === "question") {
			const question = step.question, scope = { ...subject, check: question.id };
			add({ ...scope, id: lessonHistoryId(path.id, question.id, "question"), kind: "question", who: "Model", text: lessonQuestionText(question) });
			if (question.attempt) {
				const attempt = question.attempt, refs = { ...scope, attempt: attempt.id };
				attempt.evidence = attempt.evidence.map((id) => ids.get(id)!);
				add({ ...refs, id: lessonHistoryId(path.id, attempt.id, "answer"), kind: "answer", who: "You", text: lessonQuestionAnswer(question) });
				add({ ...refs, id: lessonHistoryId(path.id, attempt.id, "feedback"), kind: "message", who: "Model", text: lessonQuestionFeedback(question) });
				evidence.push(localEvidence({ ...owner, ...refs, id: attempt.evidence[0], historyId: lessonHistoryId(path.id, attempt.id, "answer"), kind: "question", outcome: attempt.correct ? "demonstrated" : "difficulty", authorship: "user" }));
			}
		}
		if (step.kind === "try") {
			const check = step.check, file = step.id === "try-1" ? "src/example.ts" : "src/new.ts", text = "saved example\n";
			const card: ScopedCard = { ...owner, ...subject, id: randomUUID(), kind: "guidance", path: file, start_line: 1, end_line: 1, text: step.body,
				code: { path: file, start_line: 1, end_line: 1, text }, baselines: { [file]: sha256(text) } };
			check.card = card.id; cards.push(card);
			add({ ...subject, id: randomUUID(), workCard: card.id, kind: "card", who: "Model", text: card.text });
			const { workId: _work, contextId: _context, pathId: _path, lesson: _lesson, step: _step, ...unscoped } = card;
			for (const attempt of check.attempts) {
				const refs = { ...subject, check: check.id, attempt: attempt.id };
				attempt.evidence = attempt.evidence.map((id) => ids.get(id)!); attempt.guidance = guidanceVersion(unscoped);
				add({ ...refs, id: lessonHistoryId(path.id, attempt.id, "checking"), workCard: card.id, kind: "message", who: "You", action: true, text: "Check my saved code changes" });
				if (attempt.state !== "checking") add({ ...refs, id: lessonHistoryId(path.id, attempt.id, "result"), workCard: card.id, kind: "message", who: "Model", text: lessonTryFeedback(attempt) });
				if (attempt.evidence.length) evidence.push(localEvidence({ ...owner, ...refs, id: attempt.evidence[0], historyId: lessonHistoryId(path.id, attempt.id, "result"), kind: "code", outcome: attempt.state === "passed" ? "demonstrated" : "difficulty", authorship: "unknown" }));
			}
		}
	}
	add({ pathId: path.id, lesson: "mixed", id: randomUUID(), kind: "message", who: "You", text: "Why does the second name stay unchanged?" });
	add({ pathId: path.id, lesson: "mixed", step: "code", id: randomUUID(), kind: "message", who: "Model", text: "Both names initially point at one value." });
	return { lessonPath: path, history, evidence, cards: cards.map((value) => ({ value, expected: null })), sessionProvenance: [{ sessionId: "missing-pi-transcript", entryId: "opaque-pointer", contextId: owner.contextId }] };
}
