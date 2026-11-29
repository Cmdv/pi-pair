import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { localDelta } from "../src/app/workspace/delta.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { projectWork } from "../src/core/work/presentation.ts";
import { lessonHistoryId, lessonQuestionAnswer, lessonQuestionFeedback, lessonTryFeedback } from "../src/core/storage/lesson-history.ts";
import { checkWorkspace, IncompatibleLearningWork, lessonReadKey } from "../src/core/storage/model.ts";
import { WorkspaceStore, type StoreOptions } from "../src/core/storage/workspace-store.ts";
import { catalogPage } from "../src/core/storage/sqlite/catalog.ts";
import { captureSqliteBinding } from "../src/core/storage/sqlite/authority.ts";
import { scopeFor } from "../src/core/storage/sqlite/scope.ts";
import { pendingDestination } from "../src/view/shell/unread.ts";
import { task, planToken, scope, workToken } from "./workspace-fixtures.ts";
import { savedLessons } from "./saved-lesson-fixtures.ts";

type Route = "project" | "global";
function environment(t: TestContext, route: Route) {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "pair-saved-lessons-"))), root = join(base, "project"), agent = join(base, "agent");
	mkdirSync(root); mkdirSync(agent);
	const options: StoreOptions = route === "global" ? { global: { agentDirectory: agent, projectId: "saved-lessons", project: { root, kind: "directory" } } } : {};
	const stores: WorkspaceStore[] = [], open = () => { const store = new WorkspaceStore(root, options); stores.push(store); return store; };
	t.after(async () => { for (const store of stores) await store.release(); rmSync(base, { recursive: true, force: true }); });
	return { root, open, projectId: options.global?.projectId };
}
const profile = { ...defaultProfile(), learning: { enabled: true, approach: "checked" as const } };
const record = (store: WorkspaceStore, id: string) => store.inspect()!.works[id];
function capture(store: WorkspaceStore, workId: string, projectId?: string) {
	const db = new DatabaseSync(store.stateFile, { readOnly: true });
	try { db.exec("BEGIN"); return captureSqliteBinding(db, { canonicalRoot: store.root, sessionId: "test", generation: 1, requestId: randomUUID() }, { owner: { kind: "work", workId }, operation: "append" }, scopeFor(projectId)); } finally { db.close(); }
}
async function owner(store: WorkspaceStore, kind: "goal" | "outline" | "plan") {
	const plan = kind === "plan" ? (await store.createPlan({ title: "Shared definitions", goal: "Bindings", tasks: [task(), task("2")] })).value : undefined;
	let work = (await store.createWork({ title: `${kind} lessons`, profile, ...(plan ? { plan: planToken(plan) } : {}) })).value;
	if (kind === "outline") {
		work = (await store.draftRoute(work.id, { basis: "Trace bindings", goals: ["Bindings"], targets: [], tasks: ["1", "2"].map((taskId) => ({ taskId, name: `Bindings ${taskId}`, text: "Trace assignment", focus: "learn", targets: [] })) })).value;
		work = (await store.settleRoute(workToken(work), { status: "accepted", focus: {} })).value;
	}
	if (kind !== "goal") work = (await store.selectTask(workToken(work), plan && planToken(store.inspect()!.plans[plan.id]), "1")).value;
	return { work, plan };
}

for (const route of ["project", "global"] as const) {
	for (const kind of ["goal", "outline", "plan"] as const) test(`${route}: native ${kind} lessons reopen without their Pi transcript or any inferred progress`, async (t) => {
		const e = environment(t, route), store = e.open(); store.acquire();
		const { work } = await owner(store, kind), delta = savedLessons(work), path = delta.lessonPath!;
		await store.saveLocal(scope(store, work.id), delta);
		const beforeRead = record(store, work.id), receipt = { workId: work.id, contextId: work.selectedContextId, pathId: path.id, lesson: "mixed", step: "read" };
		await store.markLessonRead(work.id, receipt); await store.markLessonRead(work.id, receipt);
		assert.deepEqual(record(store, work.id), beforeRead, "read receipts do not change Work or path revisions, attempts or task completion");
		const state = store.inspect()!, view = projectWork(state.works[work.id]);
		assert.equal(view.lesson?.paths, undefined, "native lessons are never flattened into a legacy journey");
		assert.deepEqual(view.lessonPath, path);
		view.lessonPath!.lessons[0].title = "Detached presentation";
		assert.deepEqual(record(store, work.id), beforeRead);
		assert.deepEqual(state.read![work.id], [lessonReadKey(receipt)]);
		const home = { key: "learn", label: "Code", place: "learn" as const, subject: work.id, contextId: work.selectedContextId, lesson: "mixed", stepId: "code" };
		assert.equal(pendingDestination(state, home), true);
		assert.equal(pendingDestination(state, { ...home, stepId: "not-a-step" }), false);
		assert.equal(existsSync(join(e.root, "missing-pi-transcript")), false);
		await store.release(); const reopened = e.open(); reopened.acquire();
		assert.deepEqual(reopened.inspect(), state);
		assert.deepEqual(reopened.inspect({ presentation: true }), state);
		const loaded = record(reopened, work.id), steps = loaded.contexts[work.selectedContextId].lessonPath!.lessons[0].steps;
		assert.deepEqual(steps.map((step) => step.kind), ["read", "code", "try", "question", "try", "question"]);
		assert.equal(steps[2].kind === "try" && steps[2].check.attempts[0].state, "failed");
		assert.equal(steps[2].kind === "try" && steps[2].check.attempts[1].state, "passed");
		assert.equal(steps[3].kind === "question" && steps[3].question.attempt?.correct, false);
		assert.equal(steps[4].kind === "try" && steps[4].check.attempts[0].state, "checking", "provisional pass stays interrupted, not settled");
		assert.equal(steps[5].kind === "question" && steps[5].question.attempt, undefined, "showing a question never submits it");
		assert.deepEqual(loaded.contexts[work.selectedContextId].lessonPath!.lessons[1], path.lessons[1]);
		assert.equal(loaded.contexts[work.selectedContextId].progress, "idle"); assert.equal(loaded.completedTasks, undefined);
		assert.equal(loaded.history.filter((row) => row.lesson === "mixed" && !row.check && row.kind === "message").length, 2, "lesson and step discussions retain their scope");
		const binding = capture(reopened, work.id, e.projectId);
		assert.equal(binding.pathSnapshot?.lessonId, "mixed"); assert.equal(binding.pathSnapshot?.stepId, undefined);
		await reopened.appendMessages(binding, [{ workId: work.id, contextId: loaded.selectedContextId, id: randomUUID(), time: 100, channel: "learn", who: "You", kind: "message", text: "The transcript is not needed." }]);
	});

	test(`${route}: sibling tasks and Works retain independent ended paths, receipts and discussions`, async (t) => {
		const e = environment(t, route), store = e.open(); store.acquire(); const { work, plan } = await owner(store, "plan");
		await store.saveLocal(scope(store, work.id), savedLessons(work, true));
		const first = record(store, work.id), firstContext = first.selectedContextId, firstPath = first.contexts[firstContext].lessonPath!;
		const receipt = { workId: work.id, contextId: firstContext, pathId: firstPath.id, lesson: "mixed", step: "read" };
		await store.markLessonRead(work.id, receipt);
		const second = (await store.selectTask(workToken(first), planToken(store.inspect()!.plans[plan!.id]), "2")).value;
		await store.saveLocal(scope(store, second.id), savedLessons(second));
		assert.deepEqual(record(store, work.id).contexts[firstContext].lessonPath, firstPath);
		const sibling = (await store.createWork({ title: "Another learner", profile, plan: planToken(store.inspect()!.plans[plan!.id]) })).value;
		const selected = (await store.selectTask(workToken(sibling), planToken(store.inspect()!.plans[plan!.id]), "1")).value;
		await store.saveLocal(scope(store, selected.id), savedLessons(selected, true));
		await assert.rejects(store.markLessonRead(sibling.id, receipt), /another Work\/context/);
		assert.equal(record(store, work.id).completedTasks, undefined, "an ended learning path never completes its task");
		assert.equal(record(store, sibling.id).completedTasks, undefined);
		const state = store.inspect()!;
		assert.deepEqual(state.read![work.id], [lessonReadKey(receipt)]); assert.equal(state.read![sibling.id], undefined);
		await store.release(); const reopened = e.open(); assert.deepEqual(reopened.inspect(), state);
		const db = new DatabaseSync(store.stateFile, { readOnly: true });
		try { db.exec("BEGIN"); const entries = catalogPage(db, "work", { limit: 20, projectId: e.projectId }).items; assert.equal(entries.find((entry) => entry.id === sibling.id)?.steps?.done, 1); db.exec("ROLLBACK"); } finally { db.close(); }
	});

	test(`${route}: native check settlement requires a real result and cannot rewrite saved outcomes`, async (t) => {
		const e = environment(t, route), store = e.open(); store.acquire(); const { work } = await owner(store, "goal");
		await store.saveLocal(scope(store, work.id), savedLessons(work));
		const before = record(store, work.id), path = before.contexts[before.selectedContextId].lessonPath!;
		const jumped = structuredClone(path); jumped.revision++; jumped.position = 1;
		await assert.rejects(store.saveLocal(scope(store, work.id), { lessonPath: jumped }), /teaching or progress/);
		const changed = structuredClone(path); changed.revision++; const oldQuestion = changed.lessons[0].steps[3];
		if (oldQuestion.kind !== "question") throw new Error("fixture"); oldQuestion.question.text = "Rewritten key";
		await assert.rejects(store.saveLocal(scope(store, work.id), { lessonPath: changed }), /cannot be rewritten/);
		assert.deepEqual(record(store, work.id), before);
		const view = projectWork(before), next = structuredClone(view); next.lessonPath!.revision++;
		const step = next.lessonPath!.lessons[0].steps[4]; if (step.kind !== "try") throw new Error("fixture");
		const attempt = step.check.attempts[0]; attempt.state = "passed";
		next.history!.push({ id: lessonHistoryId(path.id, attempt.id, "result"), time: 100, channel: "learn", who: "Model", kind: "message", text: lessonTryFeedback(attempt), workCard: step.check.card, lesson: "mixed", step: step.id, check: step.check.id, attempt: attempt.id });
		const delta = localDelta(view, next); assert.equal(delta.evidence?.length, 1);
		await assert.rejects(store.saveLocal(scope(store, work.id), { ...delta, history: [] }), /history|owning/);
		await store.saveLocal(scope(store, work.id), delta);
		const settled = record(store, work.id); assert.equal(Object.values(settled.evidence).filter((entry) => entry.attempt === attempt.id).length, 1);
		assert.equal(settled.contexts[settled.selectedContextId].lessonPath!.position, 0);
		const captured = capture(store, work.id, e.projectId);
		const revised = structuredClone(settled.contexts[settled.selectedContextId].lessonPath!); revised.revision++; revised.lessons[0].title = "Clarified title";
		await store.saveLocal(scope(store, work.id), { lessonPath: revised });
		await assert.rejects(store.appendMessages(captured, [{ workId: work.id, contextId: settled.selectedContextId, id: randomUUID(), time: 101, channel: "learn", who: "You", kind: "message", text: "Stale request" }]), /learning path changed/);
		const saved = store.inspect(); await store.release(); assert.deepEqual(e.open().inspect(), saved);
	});

	test(`${route}: a new Question submission and cancelled Try reopen as distinct outcomes`, async (t) => {
		const e = environment(t, route), store = e.open(); store.acquire(); const { work } = await owner(store, "goal");
		await store.saveLocal(scope(store, work.id), savedLessons(work));
		const view = projectWork(record(store, work.id)), next = structuredClone(view), path = next.lessonPath!; path.revision++;
		const question = path.lessons[0].steps[5], code = path.lessons[0].steps[4];
		if (question.kind !== "question" || code.kind !== "try") throw new Error("fixture");
		question.question.attempt = { id: "submitted-now", choice: question.question.correct, correct: true, evidence: [] };
		const subject = { lesson: "mixed", step: question.id, check: question.question.id, attempt: "submitted-now" };
		next.history!.push(
			{ ...subject, id: lessonHistoryId(path.id, subject.attempt, "answer"), time: 100, channel: "learn", who: "You", kind: "answer", text: lessonQuestionAnswer(question.question) },
			{ ...subject, id: lessonHistoryId(path.id, subject.attempt, "feedback"), time: 101, channel: "learn", who: "Model", kind: "message", text: lessonQuestionFeedback(question.question) },
		);
		const attempt = code.check.attempts[0]; attempt.state = "cancelled";
		next.history!.push({ id: lessonHistoryId(path.id, attempt.id, "result"), time: 102, channel: "learn", who: "Model", kind: "message", text: lessonTryFeedback(attempt), workCard: code.check.card, lesson: "mixed", step: code.id, check: code.check.id, attempt: attempt.id });
		const delta = localDelta(view, next); assert.equal(delta.evidence?.length, 1, "cancellation must not create code evidence");
		await store.saveLocal(scope(store, work.id), delta);
		const saved = store.inspect()!; await store.release(); const reopened = e.open(); assert.deepEqual(reopened.inspect(), saved);
		const loaded = record(reopened, work.id), loadedSteps = loaded.contexts[loaded.selectedContextId].lessonPath!.lessons[0].steps;
		assert.equal(loadedSteps[4].kind === "try" && loadedSteps[4].check.attempts[0].state, "cancelled");
		assert.equal(loadedSteps[5].kind === "question" && loadedSteps[5].question.attempt?.correct, true);
		assert.equal(Object.values(loaded.evidence).filter((entry) => entry.attempt === attempt.id).length, 0);
	});

	test(`${route}: empty current lessons, reading-only progress and ended paths persist independently of read marks`, async (t) => {
		const e = environment(t, route), store = e.open(); store.acquire(); const { work } = await owner(store, "goal");
		const path = savedLessons(work).lessonPath!; path.approach = "explain"; path.evidence = [];
		path.lessons = [{ id: "intro", title: "Introduction", state: "untaught", steps: [] }];
		await store.saveLocal(scope(store, work.id), { lessonPath: path });
		await store.release(); let reopened = e.open(); reopened.acquire(); assert.deepEqual(record(reopened, work.id).contexts[work.selectedContextId].lessonPath, path);
		path.revision++; path.lessons[0] = { id: "intro", title: "Introduction", state: "taught", steps: [{ id: "reading", title: "Read", kind: "read", body: "An example without an editor range." }] };
		path.lessons.push({ id: "future", title: "Later", state: "untaught", steps: [] }); path.position = 1;
		await reopened.saveLocal(scope(reopened, work.id), { lessonPath: path });
		assert.equal(reopened.inspect()!.read?.[work.id], undefined, "advancement does not manufacture a read receipt");
		await reopened.release(); reopened = e.open(); reopened.acquire(); assert.deepEqual(record(reopened, work.id).contexts[work.selectedContextId].lessonPath, path);
		path.revision++; path.lessons[1] = { id: "future", title: "Later", state: "taught", steps: [{ id: "last-reading", title: "Conclusion", kind: "read", body: "The end." }] }; path.position = 2;
		await reopened.saveLocal(scope(reopened, work.id), { lessonPath: path });
		await reopened.markLessonRead(work.id, { workId: work.id, contextId: work.selectedContextId, pathId: path.id, lesson: "intro", step: "reading" });
		const saved = reopened.inspect()!; await reopened.release(); assert.deepEqual(e.open().inspect(), saved);
		assert.equal(saved.works[work.id].contexts[work.selectedContextId].progress, "idle"); assert.equal(saved.works[work.id].completedTasks, undefined);
	});

	test(`${route}: native references and canonical check order cannot cross owners or be fabricated`, async (t) => {
		const e = environment(t, route), store = e.open(); store.acquire(); const { work } = await owner(store, "goal");
		await store.saveLocal(scope(store, work.id), savedLessons(work)); const state = store.inspect()!;
		const invalid = (change: (copy: typeof state) => void, pattern: RegExp) => { const copy = structuredClone(state); change(copy); assert.throws(() => checkWorkspace(copy), pattern); };
		invalid((copy) => { copy.works[work.id].contexts[work.selectedContextId].lessonPath!.workId = randomUUID(); }, /owner/);
		invalid((copy) => { Object.values(copy.works[work.id].cards)[0].contextId = randomUUID(); }, /context|scoped/);
		invalid((copy) => { Object.values(copy.works[work.id].evidence).find((item) => item.kind === "question")!.attempt = "another-attempt"; }, /attempt|mismatch/);
		invalid((copy) => { copy.works[work.id].history.find((row) => row.step === "code")!.lesson = "future"; }, /step/);
		invalid((copy) => { copy.works[work.id].history.reverse(); }, /out of order/);
		const path = record(store, work.id).contexts[work.selectedContextId].lessonPath!;
		await assert.rejects(store.markLessonRead(work.id, { workId: work.id, contextId: work.selectedContextId, pathId: path.id, lesson: "future", step: "read" }), /receipt/);
		await assert.rejects(store.markRead(work.id, [lessonReadKey({ workId: work.id, contextId: work.selectedContextId, pathId: path.id, lesson: "mixed", step: "read" })]), /scoped lesson read receipt/);
		assert.deepEqual(store.inspect(), state);
	});

	test(`${route}: incompatible learning data is identified without deletion or opening-time repair`, async (t) => {
		const e = environment(t, route), store = e.open(); store.acquire(); const { work } = await owner(store, "goal");
		await store.saveLocal(scope(store, work.id), savedLessons(work)); await store.release();
		const db = new DatabaseSync(store.stateFile);
		try {
			const original = String(db.prepare("SELECT data_json FROM contexts WHERE id = ? AND work_id = ?").get(work.selectedContextId, work.id)!.data_json);
			for (const legacy of [false, true]) {
				const context = JSON.parse(original); if (legacy) { delete context.lessonPath; context.path = { passages: [] }; } else context.lessonPath.version = 1;
				const incompatible = JSON.stringify(context); db.prepare("UPDATE contexts SET data_json = ? WHERE id = ? AND work_id = ?").run(incompatible, work.selectedContextId, work.id);
				const reopened = e.open();
				for (let count = 0; count < 2; count++) assert.throws(() => reopened.inspect(), (error: unknown) => error instanceof IncompatibleLearningWork && error.message.includes(work.id) && error.message.includes(work.selectedContextId) && error.message.includes("Nothing was removed"));
				assert.equal(db.prepare("SELECT data_json FROM contexts WHERE id = ? AND work_id = ?").get(work.selectedContextId, work.id)!.data_json, incompatible);
				assert.ok(Number(db.prepare("SELECT COUNT(*) AS n FROM history WHERE work_id = ?").get(work.id)!.n) > 0);
			}
			db.prepare("UPDATE contexts SET data_json = ? WHERE id = ? AND work_id = ?").run(original, work.selectedContextId, work.id);
		} finally { db.close(); }
		assert.equal(record(e.open(), work.id).contexts[work.selectedContextId].lessonPath?.version, 2);
	});
}
