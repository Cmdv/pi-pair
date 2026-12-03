/** Conversation teaching appends direct Read/Code Steps; it never replaces checks or advances a Lesson. */
import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { checkLessonPath, expectLessonRevision, sourceRangeSchema, type LessonPath, type LessonPathLinks, type LessonRevision } from "./lesson-model.ts";

const title = Type.String({ minLength: 1, maxLength: 120 }), body = Type.String({ minLength: 1, maxLength: 16000 });
export const conversationStepSchema = Type.Union([
	Type.Object({ kind: Type.Literal("read"), title, body }, { additionalProperties: false }),
	Type.Object({ kind: Type.Literal("code"), title, body, at: sourceRangeSchema }, { additionalProperties: false }),
]);
export type ConversationStep = Static<typeof conversationStepSchema>;
export type ConversationTarget = LessonRevision & { lesson: string; step?: string };
export type ConversationChange = { content: ConversationStep[] } | { step?: string; title?: string; body?: string };
export function editLessonConversation(path: LessonPath, expected: ConversationTarget, change: ConversationChange, links: LessonPathLinks): LessonPath {
	expectLessonRevision(path, expected);
	const at = path.lessons.findIndex((lesson) => lesson.id === expected.lesson), lesson = path.lessons[at];
	if (!lesson || at > path.position || expected.step && !lesson.steps.some((step) => step.id === expected.step)) throw new Error("This conversation's Lesson or Step is no longer available.");
	if (path.revision >= Number.MAX_SAFE_INTEGER) throw new Error("The lesson revision is exhausted.");
	const next = structuredClone(path), part = next.lessons[at];
	if ("content" in change) {
		if (!change.content.length || change.content.length > 6 || change.content.some((draft) => !Value.Check(conversationStepSchema, draft))) throw new Error("Append one to six Read or Code Steps.");
		part.steps.push(...change.content.map((draft) => ({ ...structuredClone(draft), id: randomUUID() })));
		part.state = "taught";
	} else {
		const id = change.step ?? expected.step;
		if (!change.title && !change.body) throw new Error("Supply a title or body to revise.");
		if (id) {
			const step = part.steps.find((step) => step.id === id);
			if (!step || expected.step && id !== expected.step) throw new Error("Revise only this conversation's Step, or a Step in its own Lesson chat.");
			if (step.kind !== "read" && step.kind !== "code") throw new Error("Checks stay as written; answer in their Step chat instead.");
			if (change.title) step.title = change.title;
			if (change.body) step.body = change.body;
		} else {
			if (change.body) throw new Error("A Lesson has a title and direct Steps; name the Step whose body you want to revise.");
			part.title = change.title!;
		}
	}
	next.revision++;
	return checkLessonPath(next, links);
}
