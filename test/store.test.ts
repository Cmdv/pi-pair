import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { addTasks } from "../src/core/plan.ts";
import * as store from "../src/core/store.ts";

const project = (t: TestContext) => { const cwd = mkdtempSync(join(tmpdir(), "pair-store-")); t.after(() => rmSync(cwd, { recursive: true, force: true })); return cwd; };
test("the index is enough for all lists; an opened plan's details and its work are separate, revision-checked files", (t) => {
	const cwd = project(t);
	assert.deepEqual(store.entries(cwd), []);
	const a = store.createPlan(cwd, "A plan", "Its goal"), b = store.createWork(cwd, "A work");
	assert.equal(a.id, "plan:a-plan"); assert.match(b.id, /^work:[a-f0-9-]{36}$/);
	assert.equal(store.entries(cwd).length, 2);
	assert.equal(store.planFile(cwd, a.id), join(cwd, ".pi/pi-pair/plans/a-plan/plan.json"));
	assert.equal(store.workFileOf(cwd, b.id), join(cwd, ".pi/pi-pair/no-plan/work", b.id.slice(5), "work.json"));
	const plan = store.loadPlan(cwd, a.id), next = store.savePlan(cwd, a.id, addTasks(plan, ["One", "Two"]), plan.revision).plan;
	assert.equal(next.revision, 1);
	assert.match(readFileSync(store.planMarkdown(cwd, a.id), "utf8"), /One/);
	const work = store.loadWork(cwd, a.id);
	store.saveWork(cwd, a.id, { ...work, styleChosen: true, selection: "1" });
	assert.equal(store.loadPlan(cwd, a.id).revision, 1);
	assert.throws(() => store.savePlan(cwd, a.id, { ...plan, goal: "A stale overwrite" }, 0), /changed while writing/);
	assert.equal(store.loadPlan(cwd, a.id).goal, "Its goal");
	assert.throws(() => store.createPlan(cwd, "A plan", "Duplicate"), /already/);
	for (const id of ["plan:../other", "work:../../outside", "x", "plan:/tmp/escape"]) assert.throws(() => store.dirOf(cwd, id), /Invalid/);
});

test("a failed plan view save keeps the authoritative plan and index; an invalid index never becomes an empty project", (t) => {
	const cwd = project(t), entry = store.createPlan(cwd, "One", "Goal"), plan = store.loadPlan(cwd, entry.id);
	rmSync(store.planMarkdown(cwd, entry.id)); mkdirSync(store.planMarkdown(cwd, entry.id));
	const saved = store.savePlan(cwd, entry.id, addTasks(plan, ["Retained"]), plan.revision);
	assert.match(saved.warning!, /plan was saved/);
	assert.equal(store.loadPlan(cwd, entry.id).tasks[0].name, "Retained");
	assert.match(store.entryOf(cwd, entry.id)!.note, /drafting/);
	writeFileSync(join(store.pairDir(cwd), "index.json"), "{broken");
	assert.throws(() => store.entries(cwd), /not valid JSON/);
	assert.throws(() => store.createPlan(cwd, "Two", "Should not erase the index"), /not valid JSON/);
});

test("only the indexed subject is deleted; session links and defaults survive reopening", (t) => {
	const cwd = project(t), a = store.createPlan(cwd, "One", "Goal"), b = store.createWork(cwd, "Keep me");
	const first = join(cwd, "1.jsonl"), second = join(cwd, "2.jsonl");
	store.addSession(cwd, a.id, first);
	assert.deepEqual(store.entryOf(cwd, a.id)!.sessions, [], "a session Pi has not persisted yet cannot be resumed");
	writeFileSync(first, "first session"); writeFileSync(second, "second session");
	store.addSession(cwd, a.id, first); store.addSession(cwd, a.id, second); store.addSession(cwd, a.id, first);
	assert.deepEqual(store.entryOf(cwd, a.id)!.sessions, [second, first]);
	store.saveDefaults(cwd, { ...store.defaults(cwd), driver: "user" });
	const c = store.createWork(cwd, "New style");
	assert.equal(store.loadWork(cwd, c.id).settings.driver, "user");
	assert.equal(store.loadWork(cwd, b.id).settings.driver, "model");
	store.removeEntry(cwd, a.id);
	assert.deepEqual(store.entries(cwd).map((entry) => entry.id).sort(), [b.id, c.id].sort());
	assert.equal(store.loadWork(cwd, b.id).version, 1);
});
