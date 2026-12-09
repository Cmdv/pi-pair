/** The reader's detached selection model. Neither selecting nor rendering changes progress. */
import type { LessonStep } from "../../../core/learning/lesson-model.ts";
import { passedSourceCheck } from "../../../core/learning/code.ts";
import { lessonReadKey } from "../../../core/storage/model.ts";
import { savedLesson, readerIdentity, type Range, type StepCard } from "./cards.ts";
import { savedNativeLesson, lessonOverview } from "./overview.ts";
import type { Ctx } from "../../shell/state.ts";
export type ReadingStep = { id: string; title: string; kind: "read" | "code" | "try" | "question"; at?: Range; done: boolean; fresh: boolean; legacy?: StepCard; saved?: LessonStep };
export function readingOf(c: Pick<Ctx, "s" | "shell" | "ctx">) {
	return savedReading(c.shell.work(c.ctx.cwd), c.shell.selectedTask(c.ctx.cwd)?.id, c.s, c.shell.readCards(c.ctx.cwd));
}
/** Shared with Help so opening it cannot select a Step, mark it read or invoke a check. */
export function savedReading(work: import("../../../core/work/presentation.ts").WorkView, task: string | undefined, s: Ctx["s"], read: ReadonlySet<string>) {
	const legacy = savedLesson(work, task, s), native = savedNativeLesson(work, task, s), { goal } = legacy;
	const pathId = native.path?.id ?? work.origin!.record.contexts[work.origin!.contextId].path?.id;
	const lesson = native.lesson ?? legacy.step, index = native.path ? native.index : legacy.stepIndex;
	const position = native.path?.position ?? legacy.journey?.position ?? 0;
	const key = readerIdentity(work, pathId, lesson?.id);
	const steps: ReadingStep[] = native.lesson ? native.lesson.steps.map((saved) => {
		const card = saved.kind === "try" ? work.cards[saved.check.card] : undefined;
		return { id: saved.id, title: saved.title, kind: saved.kind, saved,
			at: saved.kind === "code" ? saved.at : card ? { path: card.path, start_line: card.start_line, end_line: card.end_line } : undefined,
			fresh: !read.has(lessonReadKey({ workId: native.path!.workId, contextId: native.path!.contextId, pathId: native.path!.id, lesson: native.lesson!.id, step: saved.id })),
			done: saved.kind === "question" ? !!saved.question.attempt : saved.kind === "try" ? !!saved.approved || !!saved.implemented || !!card && passedSourceCheck(saved.check, card) : false };
	}) : legacy.step ? legacy.cards.map((card) => ({ id: card.id, title: card.title, kind: card.kind === "write" ? "try" : card.kind === "question" ? "question" : card.at ? "code" : "read", at: card.at, done: card.state === "done" || card.state === "missed", fresh: !card.id.startsWith("prose:") && !read.has(card.id), legacy: card })) : [];
	const place = s.lesson?.task === task ? s.lesson : undefined;
	const selected = steps.find((step) => step.id === (place?.readStep ?? place?.card ?? s.readerSteps?.[key])) ?? steps[0];
	return { work, task, goal, native: !!native.path, path: native.path, legacy, lesson, index, position, steps, selected, key,
		summary: lessonOverview(work, task, read).rows[index] };
}
export const readingQuestion = (open: ReturnType<typeof readingOf>) => open.selected?.saved?.kind === "question" ? open.selected.saved.question : open.selected?.legacy?.kind === "question" ? open.legacy.step?.check : undefined;
export const stepListKey = (key: string) => `learn:reader:${key}:steps`;
export const stepTextKey = (key: string, id: string, example = false) => `learn:reader:${key}:text:${JSON.stringify(id)}${example ? ":example" : ""}`;
/** Reading a demonstration must not move the exercise's own scroll bookmark. */
export const readingTextKey = (key: string, step?: ReadingStep) => stepTextKey(key, step?.id ?? "empty", step?.saved?.kind === "try" && !step.saved.approved && !step.saved.implemented && step.saved.show);
export const stepGlyph = { read: "▤", code: "‹›", try: "▶", question: "?" };
export const stepKind = { read: "Read", code: "Code", try: "Exercise", question: "Question" };
