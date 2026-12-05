/** New learning uses native Lessons. Replanning may change only the untaught future. */
import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { checkLessonPath, expectLessonRevision, type LessonPath, type LessonPathLinks, type LessonRevision } from "./lesson-model.ts";

export const lessonDraftSchema = Type.Object({ title: Type.String({ minLength: 1, maxLength: 120 }) }, { additionalProperties: false });
type Draft = Static<typeof lessonDraftSchema>;
export function planLessons(path: LessonPath | undefined, expected: Omit<LessonRevision, "pathId"> & { pathId?: string }, approach: LessonPath["approach"], basis: string, evidence: string[], drafts: Draft[], links: LessonPathLinks): LessonPath {
	if (!drafts.length || drafts.length > 20 || drafts.some((draft) => !Value.Check(lessonDraftSchema, draft) || !draft.title.trim())) throw new Error("Plan one to twenty concrete Lessons.");
	if (path) {
		expectLessonRevision(path, { ...expected, pathId: expected.pathId! }); checkLessonPath(path, links);
		if (path.revision === Number.MAX_SAFE_INTEGER || drafts.length <= path.position || path.lessons.slice(0, path.position + 1).some((lesson, i) => drafts[i]?.title.trim() !== lesson.title)) throw new Error("Keep visited and current Lessons unchanged; adapt only the untaught future.");
	} else if (expected.revision !== 0 || expected.pathId) throw new Error("The learning path changed; read it again before planning.");
	return checkLessonPath({ version: 2, ...(path?.showTries ? { showTries: true } : {}), id: path?.id ?? randomUUID(), workId: expected.workId, contextId: expected.contextId,
		revision: (path?.revision ?? 0) + 1, approach: path?.approach ?? approach, basis, evidence: [...evidence], position: path?.position ?? 0,
		lessons: drafts.map((draft, i) => path && i <= path.position ? structuredClone(path.lessons[i])
			: { id: path?.lessons[i]?.title === draft.title.trim() ? path.lessons[i].id : randomUUID(), title: draft.title.trim(), state: "untaught", steps: [] }),
	}, links);
}
