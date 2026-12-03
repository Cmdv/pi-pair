/** Native Lesson gate fixtures use canonical storage and the real Shell/runtime, without a Pi transcript. */
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Shell } from "../../src/app/session.ts";
import * as workspace from "../../src/app/workspace.ts";
import { lessonHistoryId, lessonQuestionAnswer, lessonQuestionFeedback, lessonTryFeedback } from "../../src/core/storage/lesson-history.ts";
import { defaultProfile } from "../../src/core/work/profile.ts";
import type { NextLesson } from "../../src/core/learning/lesson.ts";
import { fixture, scope, task } from "../workspace-fixtures.ts";
import { savedLessons } from "../saved-lesson-fixtures.ts";

export async function nativeGate(t: TestContext, owner: "goal" | "outline" | "plan" = "goal", complete = false, reading = false) {
	const { root, store } = fixture(t); store.acquire();
	const profile = { ...defaultProfile(), learning: { enabled: true, approach: "explain" as const } };
	const plan = owner === "plan" ? (await store.createPlan({ title: "Plan", goal: "Bindings", tasks: [task()] })).value : undefined;
	let work = (await store.createWork({ title: "Bindings", profile, ...(plan ? { plan: { planId: plan.id, revision: plan.revision } } : {}) })).value;
	if (owner === "outline") {
		await store.draftRoute(work.id, { basis: "Use the requested local outline", goals: ["Bindings"], targets: [], tasks: [{ taskId: "1", name: "Bindings", text: "Understand which binding changes on reassignment.", focus: "learn", targets: [] }] });
		work = (await store.settleRoute({ workId: work.id, revision: store.inspect()!.works[work.id].revision }, { status: "accepted", focus: { "1": "learn" } })).value;
	}
	if (owner !== "goal") work = (await store.selectTask({ workId: work.id, revision: work.revision }, plan ? { planId: plan.id, revision: store.inspect()!.plans[plan.id].revision } : undefined, "1")).value;
	const delta = savedLessons(work, complete), path = delta.lessonPath!;
	for (const step of path.lessons[0].steps) if (step.kind === "try" && step.check.attempts.at(-1)?.state === "checking") delete step.check.attempts.at(-1)!.result;
	if (complete) { path.position = 0; path.lessons.push({ id: "future", title: "Next topic", state: "untaught", steps: [] }); }
	if (reading) {
		path.approach = "explain"; path.lessons[0].steps = path.lessons[0].steps.filter((step) => step.kind === "read" || step.kind === "code");
		delta.history = delta.history!.filter((row) => !row.pathId); delta.cards = []; delta.evidence = delta.evidence!.filter((entry) => path.evidence.includes(entry.id));
	}
	await store.saveLocal(scope(store, work.id), delta);
	const shell = new Shell({} as ExtensionAPI); shell.active = shell.on = true; shell.subject = work.id;
	t.after(() => shell.dispose());
	const ctx = { cwd: root, isIdle: () => true } as ExtensionContext;
	const record = () => workspace.workRecord(root, work.id), view = () => workspace.loadWork(root, work.id);
	const current = () => record().contexts[work.selectedContextId].lessonPath!;
	const expected = (lesson = current().lessons[current().position]?.id ?? "ended"): NextLesson => ({ workId: work.id, contextId: work.selectedContextId, pathId: current().id, revision: current().revision, lesson });
	const target = () => shell.nextLessonTarget(root, expected());
	const save = async (change: (value: workspace.WorkView) => void) => {
		const before = view(), next = structuredClone(before); change(next); next.lessonPath!.revision++;
		await store.saveLocal(scope(store, work.id), workspace.localDelta(before, next));
	};
	const answer = () => save((value) => {
		const path = value.lessonPath!, step = path.lessons[0].steps.find((step) => step.id === "question-2");
		if (step?.kind !== "question") throw new Error("Missing fixture question");
		const question = step.question; question.attempt = { id: randomUUID(), choice: question.options.find((option) => option.id !== question.correct)!.id, correct: false, evidence: [] };
		const refs = { task: value.selection, step: step.id, lesson: path.lessons[0].id, check: question.id, attempt: question.attempt.id };
		value.history!.push({ ...refs, id: lessonHistoryId(path.id, question.attempt.id, "answer"), time: 100, channel: "learn", who: "You", kind: "answer", text: lessonQuestionAnswer(question) },
			{ ...refs, id: lessonHistoryId(path.id, question.attempt.id, "feedback"), time: 101, channel: "learn", who: "Model", kind: "message", text: lessonQuestionFeedback(question) });
	});
	const settleTry = (state: "failed" | "passed" | "cancelled") => save((value) => {
		const path = value.lessonPath!, step = path.lessons[0].steps.find((step) => step.id === "try-2");
		if (step?.kind !== "try") throw new Error("Missing fixture Try");
		const attempt = step.check.attempts.at(-1)!; attempt.state = state; if (state !== "cancelled") attempt.result = { passed: state === "passed", feedback: "Provisional only." };
		value.history!.push({ task: value.selection, step: step.id, lesson: path.lessons[0].id, check: step.check.id, attempt: attempt.id, workCard: step.check.card,
			id: lessonHistoryId(path.id, attempt.id, "result"), time: 100, channel: "learn", who: "Model", kind: "message", text: lessonTryFeedback(attempt) });
	});
	return { root, store, shell, ctx, record, view, path: current, expected, target, answer, settleTry, save };
}
