import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { addTasks, approveTask, writeTask } from "../src/core/plan.ts";
import { defaultSettings, lessonDepth } from "../src/core/settings.ts";
import * as store from "../src/core/store.ts";
import { checkWork, emptyWork } from "../src/core/work.ts";
import { matching } from "../src/view/library.ts";

const project = (t: TestContext) => { const cwd = mkdtempSync(join(tmpdir(), "pair-lesson-")); t.after(() => rmSync(cwd, { recursive: true, force: true })); return cwd; };
const settings = () => ({ ...defaultSettings(), driver: "user" as const, learning: "lesson" as const });
function ready(cwd: string) {
	const entry = store.createPlan(cwd, "Original plan", "Keep this outcome");
	let plan = writeTask(addTasks(store.loadPlan(cwd, entry.id), ["First"]), "1", { text: "The task text.", brief: "Implement and check it." });
	plan = approveTask(plan, "1"); store.savePlan(cwd, entry.id, plan, 0); return entry;
}

test("lesson setup is validated, persists real data, and does not invent journey progress", (t) => {
	const cwd = project(t), defaults = structuredClone(store.defaults(cwd));
	for (const [title, goal] of [["", "Goal"], ["x".repeat(41), "Goal"], ["Valid", "  "]]) assert.throws(() => store.createLesson(cwd, title, goal, settings()));
	for (const driver of ["user", "model"] as const) for (const learning of ["off", "explain", "lesson", "deep"] as const) {
		const profile = { ...defaultSettings(), driver, learning }, active = driver === "user" && (learning === "lesson" || learning === "deep");
		assert.equal(lessonDepth(profile), active ? learning : undefined);
		if (!active) assert.throws(() => store.createLesson(cwd, "Rejected", "Goal", profile), /You write and Lesson or Deep/);
	}
	assert.deepEqual(store.entries(cwd), []);
	const entry = store.createLesson(cwd, "  Foundations  ", "  Understand values  ", { ...settings(), learning: "deep" });
	assert.match(entry.id, /^lesson:/); assert.equal(entry.onPlan, false); assert.equal(store.displayTitle(entry), "Foundations");
	assert.match(store.workFileOf(cwd, entry.id), /no-plan\/lessons/);
	const saved = store.loadWork(cwd, entry.id);
	assert.deepEqual(saved.lesson, { goal: "Understand values", depth: "deep" });
	assert.deepEqual(saved.progress, {}); assert.equal(saved.styleChosen, true);
	assert.deepEqual(store.defaults(cwd), defaults);
	assert.deepEqual(JSON.parse(readFileSync(store.workFileOf(cwd, entry.id), "utf8")), saved);
	assert.throws(() => checkWork({ ...saved, lesson: { goal: "Goal", depth: "explain" } }), /Work state/);
	assert.throws(() => checkWork({ ...saved, lesson: { ...saved.lesson, completed: true } }), /Work state/);
	assert.deepEqual(checkWork(emptyWork()), emptyWork(), "existing metadata-less work and lesson history remain valid");
});

test("an attached lesson keeps the plan and its existing Pair data without changing approval revisions", (t) => {
	const cwd = project(t), parent = ready(cwd), before = readFileSync(store.planFile(cwd, parent.id), "utf8");
	const original = { ...store.loadWork(cwd, parent.id), selection: "1", progress: { "1": { started: true as const } },
		history: [{ id: "prior", kind: "message" as const, who: "You" as const, text: "Keep the discussion", time: 1, channel: "learn" as const, task: "1" }] };
	store.saveWork(cwd, parent.id, original);
	const lesson = store.createLesson(cwd, "Separate lesson name", "Learn the outcome", settings(), parent.id);
	assert.equal(lesson.id, parent.id); assert.equal(lesson.kind, "lesson"); assert.equal(lesson.onPlan, true);
	assert.equal(lesson.title, "Original plan"); assert.equal(store.displayTitle(lesson), "Separate lesson name");
	assert.equal(readFileSync(store.planFile(cwd, parent.id), "utf8"), before);
	const work = store.loadWork(cwd, parent.id);
	for (const key of ["selection", "progress", "notes", "history", "tracked"] as const) assert.deepEqual(work[key], original[key]);
	store.saveWork(cwd, parent.id, work);
	assert.equal(store.displayTitle(store.entryOf(cwd, parent.id)!), "Separate lesson name");
	assert.equal(matching(store.entries(cwd), "Separate lesson").length, 1);
	assert.equal(matching(store.entries(cwd), "Original plan").length, 1);
	assert.throws(() => store.createLesson(cwd, "Second lesson", "No", settings(), parent.id), /no longer available/);
	assert.equal(readFileSync(store.planFile(cwd, parent.id), "utf8"), before);
});

test("lesson ownership rejects unfinished, closed and already claimed plans without changing them", (t) => {
	const cwd = project(t), draft = store.createPlan(cwd, "Draft", "Goal"), closed = ready(cwd), work = store.createWork(cwd, "Existing work");
	store.updateEntry(cwd, closed.id, { open: false });
	for (const id of [draft.id, closed.id, work.id, "plan:missing"]) {
		const index = structuredClone(store.readIndex(cwd));
		assert.throws(() => store.createLesson(cwd, "Cannot claim", "Goal", settings(), id), /Approve every task|no longer available/);
		assert.deepEqual(store.readIndex(cwd), index);
	}
	store.updateEntry(cwd, closed.id, { open: true, kind: "work", workTitle: "Claimed" });
	assert.throws(() => store.createLesson(cwd, "Cannot share", "Goal", settings(), closed.id), /no longer available/);
	assert.equal(store.entryOf(cwd, closed.id)!.kind, "work");
});
