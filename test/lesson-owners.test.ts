/** Stage 5: lessons, their conversations and the cards that arrive in them have stable owners in saved data. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { addCards, submitAnswer, continueAnswer, canReadNext, cardIds, currentStep, journeyFor, lessonsOf, planPath, questionStep, readNext, reviseCard, reviseLesson, teachLesson, teachStep, type Journey, type Lesson } from "../src/core/learning/lesson.ts";
import { linkCode } from "../src/core/learning/code.ts";
import { appendHistory } from "../src/core/work/history.ts";
import { addCard, codeChunk } from "../src/core/work/cards.ts";
import { sha256 } from "../src/core/files/hash.ts";
import { defaultProfile, type Profile } from "../src/core/work/profile.ts";
import type { Work } from "../src/core/work/work.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { Shell } from "../src/app/session.ts";
import type { Home } from "../src/app/requests/routing.ts";
import * as store from "../src/app/workspace.ts";
import { scope } from "./workspace-fixtures.ts";
import { harness } from "./fixtures/shell.ts";
import { call, draft, KEY, learning, open, prepare, privateMemory, sibling, until } from "./fixtures/learning.ts";

const profile: Profile = { ...defaultProfile(), driver: "user", learning: { enabled: true, approach: "explain" } };
const card = (title: string) => ({ title, body: `${title}: a concrete example.` });

/** A goal-level path: the Work's general context, without tasks or a Plan. */
async function goal(t: TestContext) {
	const h = await harness(t, { seed: false });
	const id = (await store.createWork(h.cwd, "Bindings goal", { intent: "Distinguish assignment and mutation", profile })).id; await open(h, id);
	const work = () => store.loadWork(h.cwd, id), path = () => journeyFor(work(), undefined), step = () => currentStep(path())!;
	const save = async (edit: (w: store.WorkView) => Work): Promise<unknown> => { const before = work(), next = edit(before) as store.WorkView; return h.edit((s) => s.saveLocal(scope(s, id), store.localDelta(before, next))); };
	return { h, id, task: undefined as string | undefined, work, path, step, save, record: () => store.workRecord(h.cwd, id) };
}
type Path = Awaited<ReturnType<typeof goal>>;

/** Teaching saved the way Pair saved it before lessons: cards on steps, a card's and a step's conversation, an answered question,
 * a linked code card and read marks. */
async function oldTeaching(e: Path) {
	const said = (fields: object, text: string, who: "You" | "Model" = "You") => e.save((w) => appendHistory(w, { id: randomUUID(), time: Date.now(), task: e.task, channel: "learn", kind: "message", who, text, ...fields }));
	await said({}, "Assignment rebinds a name; the old value stays.");
	const evidence = e.record().history.at(-1)!.id;
	await e.save((w) => planPath(w, e.task, 0, "Read, predict, then apply", [evidence], [{ title: "Trace", expectation: "read" }, { title: "Predict", expectation: "answer" }, { title: "Apply", expectation: "code" }]));
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [card("Names"), card("Rebinding")]));
	const trace = e.step(), [first] = trace.cards!;
	await said({ step: trace.id, card: first.id }, "OLD_CARD_TALK"); await said({ step: trace.id }, "OLD_STEP_TALK"); await said({}, "OLD_GOAL_TALK", "Model");
	await e.save((w) => readNext(w, e.task, 2));
	await e.save((w) => teachStep(w, e.task, 3, e.step().id, [card("Predict")]));
	await e.save((w) => questionStep(w, e.task, 4, e.step().id, draft));
	const check = e.step().check!; await e.save((w) => submitAnswer(w, e.task, 5, e.step().id, check.id, check.correct));
	await e.save((w) => continueAnswer(w, e.task, 6, e.step().id, check.id));
	await e.save((w) => teachStep(w, e.task, 7, e.step().id, [card("Apply")]));
	const guide = randomUUID(), at = { path: "a.txt", start_line: 1, end_line: 1 }, bytes = Buffer.from(e.h.read("a.txt"));
	await e.save((w) => appendHistory({ ...w, cards: addCard(w.cards, { id: guide, ...(e.task ? { task: e.task } : {}), kind: "guidance", ...at, text: "Rebind one name.", files: [at.path], baselines: { [at.path]: sha256(bytes) }, code: codeChunk(at, bytes, sha256(bytes)) }).cards }, { id: randomUUID(), time: 2, task: e.task, step: e.step().id, channel: "learn", kind: "card", who: "Model", workCard: guide, text: "Rebind one name." }));
	await e.save((w) => linkCode(w, e.task, 8, e.step().id, guide, ["Rebinds one name and keeps the other."]));
	await e.h.edit((s) => s.markRead(e.id, [first.id, check.id]));
}

for (const kind of ["goal", "outline", "plan"] as const) test(`an old ${kind} path reads as one lesson per taught step, the same on every reopen without its Pi transcript`, async (t) => {
	const e: Path = kind === "goal" ? await goal(t) : await learning(t, { approach: "explain", outline: kind === "outline" });
	await oldTeaching(e);
	const cwd = e.h.cwd, record = e.record(), contextId = record.selectedContextId;
	const saved = () => ({ path: journeyFor(store.loadWork(cwd, e.id, contextId), e.task)!, record: store.workRecord(cwd, e.id), read: [...store.readCards(cwd, e.id)].sort() });
	const before = saved(), lessons = (path: Journey) => path.steps.map((step) => lessonsOf(step));
	assert.equal(before.path.position, 2);
	assert.deepEqual(lessons(before.path), before.path.steps.map((step) => [{ id: step.id, title: step.title, cards: cardIds(step) }]), "one lesson per taught step, with its own cards in their order");
	assert.deepEqual(before.path.steps.map(cardIds)[1], [before.path.steps[1].cards![0].id, before.path.steps[1].check!.id], "the question stays in the lesson that taught it");
	let h = e.h, turns = 0;
	for (const round of [1, 2]) {
		await h.close(); h = await harness(t, { reopen: { cwd, workId: e.id } }); await open(h, e.id);
		const now = saved();
		assert.deepEqual(now.path, before.path, `round ${round}: position, cards, question, answer and code step are unchanged`);
		assert.deepEqual(lessons(now.path), lessons(before.path), `round ${round}: the same lessons resolve again`);
		assert.ok(now.path.steps.every((step) => step.lessons === undefined), "reading never rewrites old teaching");
		assert.deepEqual(now.record.history, before.record.history, "card, step and goal-level conversations stay at their original scope");
		assert.deepEqual(now.record.evidence, before.record.evidence); assert.deepEqual(now.read, before.read);
		assert.equal(h.state.contracts.length, turns, "reopening asks the model nothing"); turns = h.state.contracts.length;
		assert.deepEqual(h.errors, []);
	}
	const history = before.record.history;
	assert.ok(history.some((entry) => entry.text === "OLD_CARD_TALK" && entry.card && !entry.lesson));
	assert.ok(history.some((entry) => entry.text === "OLD_STEP_TALK" && entry.step && !entry.card && !entry.lesson));
	assert.ok(history.some((entry) => entry.text === "OLD_GOAL_TALK" && !entry.step && !entry.lesson));
});

test("a held question about a lesson card answers on that card and adds its card at the end of that lesson while you browse elsewhere", async (t) => {
	const e = await learning(t), b = await sibling(e); await prepare(e); e.go("Open step"); const { h } = e; h.key("c");
	const step = e.step(), [first, question] = cardIds(step), contexts = Object.keys(e.record().contexts), selected = e.record().selectedContextId;
	assert.equal(step.lessons, undefined);
	const gate = h.block("release", [{ type: "text", text: "ANSWER_ON_THE_CARD" }, call("more", "pair_lesson", { action: "teach", cards: [card("Another binding")] })]);
	h.state.script = [gate.step, []]; const running = h.session.prompt("Show me another example"); await gate.entered;
	// Browse while it is held: the step overview, the other task, then Home. Nothing follows the cursor.
	h.key(KEY.esc); h.key(KEY.esc); h.click("2  Second"); h.key("h");
	gate.release(); await running; await h.turn();
	assert.equal(h.result("more")?.isError, false);
	const saved = e.path()!.steps.find((item) => item.id === step.id)!, added = saved.cards!.at(-1)!;
	assert.deepEqual(saved.lessons, [{ id: step.id, title: step.title, cards: [first, question, added.id], arrived: [added.id] }], "the new card arrives at the end of the card's lesson");
	assert.equal(added.from, first);
	const talk = e.record().history.filter((entry) => entry.step === step.id && !entry.check).map(({ who, text, card, lesson }) => ({ who, text, card, lesson }));
	for (const said of [{ who: "You", text: "Show me another example" }, { who: "Model", text: "ANSWER_ON_THE_CARD" }, { who: "Model", text: "Added card: Another binding" }])
		assert.deepEqual(talk.filter((entry) => entry.text === said.text), [{ ...said, card: first, lesson: undefined }], `"${said.text}" stays in the card's conversation`);
	assert.equal(e.record().selectedContextId, selected); assert.deepEqual(Object.keys(e.record().contexts), contexts, "browsing started no other task");
	assert.deepEqual(h.snapshot().works[b.id], b, "the other Work on the same task is unchanged");
	assert.deepEqual(h.errors, []);
});

/** A Work with a general-context path, saved through the store, and Pi's session state around it. */
async function owned(t: TestContext) {
	privateMemory(t);
	const cwd = mkdtempSync(join(tmpdir(), "pair-lessons-")), storage = new WorkspaceStore(cwd), shell = new Shell({} as ExtensionAPI);
	t.after(async () => { await shell.dispose(); await storage.release(); rmSync(cwd, { recursive: true, force: true }); });
	storage.acquire();
	const create = async (title: string) => (await storage.createWork({ title, intent: "Learn bindings", profile })).value;
	const work = await create("Lessons"), other = await create("Other lessons");
	const view = (id = work.id) => store.loadWork(cwd, id), path = (id = work.id) => journeyFor(view(id), undefined)!;
	const save = async (edit: (w: store.WorkView) => Work, id = work.id) => { const before = view(id), next = edit(before) as store.WorkView; await storage.saveLocal(scope(storage, id), store.localDelta(before, next)); };
	for (const id of [work.id, other.id]) await save((w) => appendHistory(w, { id: randomUUID(), time: 1, channel: "learn", kind: "message", who: "You", text: "Assignment rebinds a name." }), id);
	const evidence = (id: string) => store.workRecord(cwd, id).history[0].id;
	for (const id of [work.id, other.id]) await save((w) => planPath(w, undefined, 0, "Read, then predict", [evidence(id)], [{ title: "Bindings", expectation: "read" }, { title: "Predict", expectation: "answer" }]), id);
	shell.active = true; shell.subject = work.id;
	const home = (fields: Partial<Home>): Home => ({ key: "learn", place: "learn", label: "Lesson", subject: work.id, contextId: work.selectedContextId, ...fields });
	return { cwd, storage, shell, work, other, view, path, save, home };
}

test("lessons are taught with prose or cards, keep their ids and order, take arrivals at their end and refuse a stale owner", async (t) => {
	const { path, save, storage, work, view } = await owned(t), step = () => path().steps[0];
	// A lesson may be prose alone; the step's first lesson has the step's own id, and reading it can finish a read step.
	await save((w) => teachLesson(w, undefined, 1, step().id, { title: "Names", body: "A name points at a value." }));
	assert.deepEqual(step().lessons, [{ id: step().id, title: "Names", body: "A name points at a value.", cards: [] }]); assert.equal(step().cards, undefined);
	assert.ok(canReadNext(path()), "taught prose with no cards is a taught read step");
	await save((w) => teachLesson(w, undefined, 2, step().id, { title: "Rebinding", cards: [card("Move")] }));
	const [names, rebinding] = lessonsOf(step()), move = rebinding.cards[0];
	assert.notEqual(rebinding.id, step().id);
	// X arrives from the lesson's own conversation, Y from one of the other lesson's cards: each at the end of its own lesson.
	await save((w) => addCards(w, undefined, 3, names.id, [card("X")]));
	await save((w) => addCards(w, undefined, 4, rebinding.id, [card("Y")], move));
	const [x, y] = step().cards!.slice(-2).map((item) => item.id);
	assert.deepEqual(lessonsOf(step()).map(({ id, cards, arrived }) => ({ id, cards, arrived })), [{ id: names.id, cards: [x], arrived: [x] }, { id: rebinding.id, cards: [move, y], arrived: [y] }]);
	assert.deepEqual(cardIds(step()), [x, move, y]);
	// Revising a card or a lesson keeps every id, the order and the arrivals.
	await save((w) => reviseCard(w, undefined, 5, x, { body: "X, clearer." })); await save((w) => reviseCard(w, undefined, 6, x, { title: "X again" }));
	await save((w) => reviseLesson(w, undefined, 7, names.id, { body: "A name points at one value at a time." }));
	assert.deepEqual(lessonsOf(step()).map(({ id, cards, arrived }) => ({ id, cards, arrived })), [{ id: names.id, cards: [x], arrived: [x] }, { id: rebinding.id, cards: [move, y], arrived: [y] }]);
	assert.equal(step().lessons![0].body, "A name points at one value at a time."); assert.equal(step().cards!.find((item) => item.id === x)!.title, "X again");
	// A missing lesson, or a card of another lesson, is refused without saving anything.
	const before = path();
	assert.throws(() => addCards(view(), undefined, 8, "gone", [card("Z")]), /lesson is not in this path; nothing was saved/);
	assert.throws(() => addCards(view(), undefined, 8, rebinding.id, [card("Z")], x), /only to a card of this lesson/);
	assert.throws(() => teachStep(view(), undefined, 7, step().id, [card("Late")]), /The lesson step changed/, "a stale revision refuses");
	assert.deepEqual(path(), before);
	// Saved lessons can't be reordered or lose a card.
	const rewrite = (change: (lessons: Lesson[]) => Lesson[]) => {
		const w = view(), j = path(); return { ...w, lesson: { ...w.lesson!, paths: { "0": { ...j, revision: j.revision + 1, steps: j.steps.map((item, i) => i ? item : { ...item, lessons: change(item.lessons!) }) } } } } as store.WorkView;
	};
	await assert.rejects(save(() => rewrite((lessons) => [...lessons].reverse())), /cannot be rewritten/);
	await assert.rejects(save(() => rewrite((lessons) => [{ ...lessons[0], cards: [], body: lessons[0].body! }, lessons[1]])), /Invalid lesson|cannot be rewritten/);
	assert.deepEqual(path(), before);
	// The step's question belongs with the lesson that taught it; its result stays on the step.
	await save((w) => readNext(w, undefined, 8));
	await save((w) => teachLesson(w, undefined, 9, path().steps[1].id, { title: "Predict", cards: [card("Which name moves?")] }));
	await save((w) => questionStep(w, undefined, 10, path().steps[1].id, draft));
	const predict = path().steps[1], check = predict.check!;
	assert.deepEqual(lessonsOf(predict).map((lesson) => lesson.cards), [[predict.cards![0].id, check.id]]);
	await save((w) => submitAnswer(w, undefined, 11, predict.id, check.id, check.options.find((option) => option.id !== check.correct)!.id));
	assert.equal(path().steps[1].check!.attempt!.correct, false); assert.equal(path().position, 1); assert.equal(path().steps.length, 2, "a miss retains feedback without inserting a review");
	assert.deepEqual(lessonsOf(path().steps[1]), lessonsOf(predict));
	assert.equal(store.workRecord(storage.root, work.id).contexts[work.selectedContextId].path!.steps[0].lessons!.length, 2);
});

test("a learning message is captured with its step, lesson and card; a changed or missing one refuses; reading marks only displayed cards", async (t) => {
	const { cwd, shell, save, path, home, work, other } = await owned(t), step = () => path().steps[0];
	await save((w) => teachLesson(w, undefined, 1, step().id, { title: "Names", body: "A name points at a value." }));
	await save((w) => teachLesson(w, undefined, 2, step().id, { title: "Rebinding", cards: [card("Move")] }));
	const [names, rebinding] = lessonsOf(step()), move = rebinding.cards[0];
	// The lesson's own conversation: the message is saved under the lesson, never one of its cards.
	const asked = await shell.newRun(cwd, "Why one value?", home({ stepId: step().id, lesson: names.id }));
	assert.deepEqual([asked.scope.stepId, asked.scope.lesson, asked.scope.card], [step().id, names.id, undefined]);
	shell.runs.serve(asked); await shell.remember(cwd, asked, { id: `${asked.historyId}:request`, kind: "message", who: "You", text: "Why one value?" });
	const entry = store.workRecord(cwd, work.id).history.at(-1)!;
	assert.deepEqual([entry.step, entry.lesson, entry.card, entry.channel], [step().id, names.id, undefined, "learn"]);
	asked.close();
	// Saved history can't name a lesson its step doesn't have, or a lesson and a card at once.
	const talk = (fields: object) => save((w) => appendHistory(w, { id: randomUUID(), time: 2, channel: "learn", kind: "message", who: "You", text: "Orphan", step: step().id, ...fields }));
	await assert.rejects(talk({ lesson: "gone" }), /orphaned lesson history/);
	await assert.rejects(talk({ lesson: names.id, card: move }), /orphaned lesson history/);
	// A card names its lesson and step when it is sent.
	const about = await shell.newRun(cwd, "And this card?", home({ stepId: step().id, card: move }));
	assert.deepEqual([about.scope.stepId, about.scope.lesson, about.scope.card], [step().id, rebinding.id, move]); about.close();
	for (const stale of [{ stepId: step().id, lesson: "gone" }, { stepId: step().id, card: move, lesson: names.id }, { stepId: "gone" }, { stepId: path().steps[1].id, lesson: names.id }])
		await assert.rejects(shell.newRun(cwd, "Late", home(stale)), /That lesson changed since this was written/);
	await assert.rejects(shell.newRun(cwd, "Elsewhere", home({ subject: other.id })), /not bound to the selected Work/);
	// Reading is a mark on a card shown, in this Work or one browsed beside it; repeats add nothing and progress stays.
	await save((w) => teachLesson(w, undefined, 1, journeyFor(w, undefined)!.steps[0].id, { title: "Theirs", cards: [card("Theirs")] }), other.id);
	const theirs = lessonsOf(journeyFor(store.loadWork(cwd, other.id), undefined)!.steps[0])[0].cards[0], revisions = [work, other].map((item) => store.workRecord(cwd, item.id).revision);
	shell.markDisplayed(cwd, other.id, [theirs, move, "bogus"]); shell.markDisplayed(cwd, other.id, [theirs]); shell.markRead(cwd, [move, move]);
	await until(() => store.readCards(cwd, other.id).size === 1 && store.readCards(cwd, work.id).size === 1, "saved read marks");
	assert.deepEqual([...store.readCards(cwd, other.id)], [theirs], "only the displayed Work's own card"); assert.deepEqual([...store.readCards(cwd, work.id)], [move]);
	assert.deepEqual([work, other].map((item) => store.workRecord(cwd, item.id).revision), revisions, "reading never revises a Work or its lessons");
	assert.equal(shell.subject, work.id); assert.equal(path().position, 0);
});
