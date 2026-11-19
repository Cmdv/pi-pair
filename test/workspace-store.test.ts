import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { defaultProfile, effectiveRun } from "../src/core/work/profile.ts";
import { approved, taskHash } from "../src/core/plans/plan.ts";
import { checkWorkspace, nextRevision, parseWorkspace } from "../src/core/storage/model.ts";
import { StaleWorkspaceWrite, WorkspaceLeaseError, WorkspaceStore, type PublishPoint } from "../src/core/storage/workspace-store.ts";
import { fixture, linked, planToken, richEvidence, scope, task, workToken } from "./workspace-fixtures.ts";

const source = { title: "A Plan", goal: "An independent canonical record", tasks: [task()] };

test("absent inspection is empty without initialization; writers must explicitly acquire", async (t) => {
	const { root, store } = fixture(t);
	assert.equal(store.inspect(), undefined); assert.equal(existsSync(join(root, ".pi")), false);
	await assert.rejects(store.createPlan(source), WorkspaceLeaseError);
	store.acquire(); assert.equal(store.inspect(), undefined); assert.equal(existsSync(store.stateFile), false);
	const result = await store.createPlan(source);
	assert.equal(result.committed, true); assert.equal(result.value.revision, 1);
	assert.equal(store.dir, join(store.root, ".pi", "pi-pair"));
	assert.equal(store.stateFile, join(store.dir, "workspace.sqlite"));
	assert.equal(store.lockFile, join(store.dir, "writer.lock"));
	assert.equal(store.inspect()!.version, 1);
	assert.deepEqual(readdirSync(store.dir).sort(), ["exports", "workspace.sqlite", "writer.lock"]);
	assert.deepEqual(store.inspect()!.works, {}); assert.deepEqual(store.inspect()!.defaults.profile, defaultProfile());
	assert.equal(store.inspect()!.plans[result.value.id].tasks[0].approved, source.tasks[0].approved);
});

test("one canonical Plan, two owned Work records and a standalone Work round-trip independently", async (t) => {
	const { root, store } = fixture(t), { plan, first, second } = await linked(store);
	const standalone = (await store.createWork({ title: "Standalone", intent: "Study revisions" })).value;
	const profile = { ...defaultProfile(), driver: "user" as const, learning: { enabled: true, approach: "checked" as const }, help: "examples" as const, create: "tdd" as const, run: "asked" as const };
	const untouched = store.inspect()!.works[second.id], definitions = structuredClone(plan.tasks);
	let a = (await store.updateWork(workToken(first), { title: "Renamed / display only", profile })).value;
	a = (await store.selectTask(workToken(a), planToken(plan), "1")).value;
	let b = (await store.selectTask(workToken(second), planToken(plan), "1")).value;
	assert.notEqual(a.selectedContextId, b.selectedContextId); assert.equal(a.contexts[a.selectedContextId].participates, false);
	assert.deepEqual(store.inspect()!.plans[plan.id].tasks, definitions);
	assert.deepEqual(store.inspect()!.works[standalone.id], standalone);
	assert.equal(effectiveRun(a.profile), "each"); assert.equal(a.profile.run, "asked");
	a = (await store.updateWork(workToken(a), { profile: { ...a.profile, learning: { ...a.profile.learning, enabled: false } } })).value;
	assert.equal(a.profile.learning.approach, "checked"); assert.equal(a.profile.help, "examples");
	a = (await store.updateWork(workToken(a), { status: "finished" })).value;
	b = (await store.updateWork(workToken(b), { status: "finished" })).value;
	await store.setPlanClosed(planToken(plan), true);
	const loaded = new WorkspaceStore(root).inspect()!;
	assert.equal(loaded.works[a.id].status, "finished"); assert.equal(loaded.works[b.id].status, "finished"); assert.equal(loaded.works[standalone.id].status, "open");
	assert.equal(loaded.plans[plan.id].closed, true); assert.deepEqual(loaded.plans[plan.id].tasks, definitions);
	const legacy = JSON.parse(JSON.stringify(loaded)); legacy.works[b.id].status = "closed";
	assert.deepEqual(parseWorkspace(JSON.stringify(legacy)), loaded, "former closed Work becomes finished without changing Plan closure or evidence");
	assert.equal(Object.values(loaded.works).every((work) => !("tasks" in work)), true);
	assert.equal(new Set([loaded.id, plan.id, a.id, b.id, standalone.id]).size, 5);
	assert.equal(loaded.works[standalone.id].contexts[standalone.selectedContextId].binding.kind, "work");
	assert.deepEqual(untouched.history, loaded.works[b.id].history);
	await store.release(); const reopened = new WorkspaceStore(root); reopened.acquire();
	try { assert.deepEqual(reopened.inspect(), loaded); assert.equal("request" in loaded.works[a.id], false); } finally { await reopened.release(); }
});

test("flat storage ignores nested version directories and reads manually relocated v1 records unchanged", async (t) => {
	const { root, store } = fixture(t), { first, second } = await linked(store);
	await store.saveLocal(scope(store, first.id), richEvidence(first));
	const saved = store.inspect()!, original = readFileSync(store.stateFile, "utf8");
	await store.release();
	const nested = join(store.dir, "v1"), exports = join(store.dir, "exports");
	mkdirSync(nested);
	renameSync(store.stateFile, join(nested, "state.json"));
	renameSync(exports, join(nested, "exports"));
	const marker = join(nested, "unrelated.txt"); writeFileSync(marker, "leave this alone\n");
	const flat = new WorkspaceStore(root);
	assert.equal(flat.inspect(), undefined, "no implicit loading or relocation from a version directory");
	assert.equal(readFileSync(join(nested, "state.json"), "utf8"), original);
	renameSync(join(nested, "state.json"), flat.stateFile);
	renameSync(join(nested, "exports"), exports);
	assert.deepEqual(flat.inspect(), saved, "moving unchanged files preserves every record and identity");
	flat.acquire();
	try {
		await flat.updateWork(workToken(saved.works[first.id]), { title: "Saved at the flat path" });
		assert.deepEqual(flat.inspect()!.works[second.id], saved.works[second.id]);
		assert.equal(readFileSync(marker, "utf8"), "leave this alone\n");
		assert.equal(existsSync(join(nested, "state.json")), false);
		assert.equal(existsSync(join(nested, "writer.lock")), false);
	} finally { await flat.release(); }
});

test("defaults are separate from saved profiles and no effective setting is substituted", async (t) => {
	const { store } = fixture(t); store.acquire();
	const a = (await store.createWork({ title: "Already saved" })).value;
	const profile = { ...defaultProfile(), driver: "user" as const, learning: { enabled: true, approach: "checked" as const }, run: "asked" as const, create: "tdd" as const };
	await store.updateDefaults(0, profile);
	const b = (await store.createWork({ title: "Future default" })).value;
	assert.deepEqual(store.inspect()!.works[a.id], a); assert.deepEqual(b.profile, profile);
	assert.equal(b.profile.run, "asked"); assert.equal(effectiveRun(b.profile), "each");
	await assert.rejects(store.updateDefaults(0, defaultProfile()), StaleWorkspaceWrite);
});

test("canonical revisions reject stale writes without overwriting or automatic recapture", async (t) => {
	const { store } = fixture(t), { plan, first, second } = await linked(store);
	const captured = planToken(plan), changed = await store.editPlan(captured, { title: "New display title" });
	const before = readFileSync(store.stateFile, "utf8");
	assert.equal(changed.value.revision, plan.revision + 1); assert.equal(approved(changed.value.tasks[0]), true);
	assert.equal(changed.value.tasks[0].approved, plan.tasks[0].approved); assert.equal(taskHash(changed.value.tasks[0]), taskHash(plan.tasks[0]));
	await assert.rejects(store.setPlanClosed(captured, true), StaleWorkspaceWrite);
	await assert.rejects(store.detachWork(workToken(first), captured), StaleWorkspaceWrite);
	assert.equal(readFileSync(store.stateFile, "utf8"), before);
	const revised = await store.editPlan(planToken(changed.value), { goal: "A shared goal" });
	assert.equal(revised.value.goal, "A shared goal");
	const shared = readFileSync(store.stateFile, "utf8");
	await assert.rejects(store.editPlan(planToken(revised.value), { tasks: [...plan.tasks, task("2")] }), /IDs and order/);
	assert.equal(readFileSync(store.stateFile, "utf8"), shared);
	assert.deepEqual(store.inspect()!.works[second.id], second);
});

test("used Plan task revisions preserve shared identities, answers, accepted history and independent Work delivery", async (t) => {
	const { store } = fixture(t); store.acquire();
	const plan = (await store.createPlan({ title: "Shared", goal: "Two outcomes", tasks: [task("1"), task("2")] })).value;
	const first = (await store.createWork({ title: "Active", plan: planToken(plan) })).value;
	const second = (await store.createWork({ title: "Paused", plan: planToken(store.inspect()!.plans[plan.id]) })).value;
	const third = (await store.createWork({ title: "Finished", plan: planToken(store.inspect()!.plans[plan.id]) })).value;
	await store.updateWork(workToken(second), { status: "paused" });
	await store.updateWork(workToken(third), { status: "finished" });
	const original = store.inspect()!, before = original.plans[plan.id], works = structuredClone(original.works);
	const changed = { ...before.tasks[0], text: "A revised shared outcome." };
	const revised = (await store.editPlan(planToken(before), { tasks: [changed, before.tasks[1]] })).value;
	assert.deepEqual(revised.tasks.map((item) => item.id), ["1", "2"]);
	assert.equal(revised.tasks[0].approved, before.tasks[0].approved);
	assert.equal(approved(revised.tasks[0]), false);
	assert.deepEqual(revised.tasks[0].questions, before.tasks[0].questions);
	assert.deepEqual(revised.tasks[1], before.tasks[1]); assert.equal(approved(revised.tasks[1]), true);
	assert.deepEqual(store.inspect()!.works, works, "no Work selection, status or delivery record was rewritten");
	for (const [label, tasks] of [
		["removed", [revised.tasks[0]]], ["reordered", [...revised.tasks].reverse()],
		["reused", [{ ...revised.tasks[0], id: "3" }, revised.tasks[1]]],
	] as const) await assert.rejects(store.editPlan(planToken(revised), { tasks: [...tasks] }), /IDs and order/, label);
	await assert.rejects(store.editPlan(planToken(revised), { tasks: [{ ...revised.tasks[0], questions: [] }, revised.tasks[1]] }), /Recorded user answers/);
	await assert.rejects(store.editPlan(planToken(revised), { tasks: [{ ...revised.tasks[0], approved: "" }, revised.tasks[1]] }), /acceptance cannot be rewritten/);
	const accepted = { ...revised.tasks[0], approved: taskHash(revised.tasks[0]) };
	const approvedPlan = (await store.editPlan(planToken(revised), { tasks: [accepted, revised.tasks[1]] })).value;
	assert.equal(approved(approvedPlan.tasks[0]), true);
	const done = (await store.setTaskDone(planToken(approvedPlan), "2", true)).value;
	await assert.rejects(store.editPlan(planToken(done), { tasks: [done.tasks[0], { ...done.tasks[1], text: "Undone by edit" }] }), /Completed task 2/);
	assert.deepEqual(store.inspect()!.works, works);
});

test("reordering first, middle and last tasks changes only saved sequence in unused and shared Plans", async (t) => {
	const { store } = fixture(t); store.acquire();
	let plan = (await store.createPlan({ title: "Sequence", goal: "Keep identity", tasks: [task("1"), task("2"), task("3")] })).value;
	const original = structuredClone(plan.tasks);
	for (const order of [["3", "1", "2"], ["3", "2", "1"], ["2", "1", "3"], ["1", "2", "3"]]) {
		plan = (await store.reorderPlan(planToken(plan), order)).value;
		assert.deepEqual(plan.tasks.map((item) => item.id), order);
		for (const item of plan.tasks) assert.deepEqual(item, original.find((old) => old.id === item.id));
	}
	const a = (await store.createWork({ title: "Active", plan: planToken(plan) })).value;
	const b = (await store.createWork({ title: "Finished", plan: planToken(store.inspect()!.plans[plan.id]) })).value;
	await store.updateWork(workToken(b), { status: "finished" });
	const before = store.inspect()!, prior = before.plans[plan.id], works = structuredClone(before.works);
	const moved = (await store.reorderPlan(planToken(prior), ["3", "1", "2"])).value;
	assert.deepEqual(moved.tasks.map((item) => item.id), ["3", "1", "2"]);
	assert.deepEqual(store.inspect()!.works, works, "selection, context, learning, history and delivery stay attached to Work IDs");
	for (const item of moved.tasks) assert.deepEqual(item, original.find((old) => old.id === item.id), "answered questions and acceptance move with the same task ID");
	assert.equal(moved.revision, prior.revision + 1);
	const unchanged = await store.reorderPlan(planToken(moved), ["3", "1", "2"]);
	assert.equal(unchanged.committed, true); assert.equal(unchanged.value.revision, moved.revision, "an order no-op does not advance the Plan revision");
	for (const bad of [["1", "2"], ["3", "1", "1"], ["3", "1", "9"]]) await assert.rejects(store.reorderPlan(planToken(moved), bad), /every existing task ID exactly once/);
	await assert.rejects(store.reorderPlan(planToken(prior), ["1", "2", "3"]), StaleWorkspaceWrite);
	assert.deepEqual(store.inspect()!.works[a.id], works[a.id]);
	const closed = (await store.setPlanClosed(planToken(moved), true)).value;
	await assert.rejects(store.reorderPlan(planToken(closed), ["2", "1", "3"]), /Reopen/);
});

test("linked closures are atomic across Plan and selected Work revisions; deletion identifies all remaining links", async (t) => {
	const { store } = fixture(t), { plan, first, second } = await linked(store);
	const paused = (await store.updateWork(workToken(second), { status: "paused" })).value;
	const original = store.inspect()!;
	await assert.rejects(store.deletePlan(planToken(plan)), (error: Error) => error.message.includes(first.id) && error.message.includes(second.id) && error.message.includes("First (open") && error.message.includes("Second (paused"));
	await assert.rejects(store.closeLinked(planToken(plan), [workToken(paused), workToken(paused)], true), /only once/);
	assert.deepEqual(store.inspect(), original);
	const changed = (await store.updateWork(workToken(paused), { title: "Renamed but still paused" })).value;
	await assert.rejects(store.closeLinked(planToken(plan), [workToken(paused)], true), StaleWorkspaceWrite);
	assert.equal(!!store.inspect()!.plans[plan.id].closed, false);
	const receipt = await store.closeLinked(planToken(plan), [workToken(changed)], true), saved = store.inspect()!;
	assert.equal(receipt.value.closed, true); assert.equal(saved.works[second.id].status, "finished");
	assert.deepEqual(saved.works[first.id], original.works[first.id]); assert.deepEqual(saved.plans[plan.id].tasks, original.plans[plan.id].tasks);
	await assert.rejects(store.closeLinked(planToken(plan), [workToken(first)], false), StaleWorkspaceWrite);
	await assert.rejects(store.deletePlan(planToken(saved.plans[plan.id])), (error: Error) => error.message.includes(first.id) && error.message.includes(second.id));
	for (const id of [first.id, second.id]) { const state = store.inspect()!; await store.detachWork(workToken(state.works[id]), planToken(state.plans[plan.id])); }
	await store.deletePlan(planToken(store.inspect()!.plans[plan.id])); assert.equal(store.inspect()!.plans[plan.id], undefined);
});

test("JS callers cannot smuggle relationship or approval-latch changes through ordinary edit deltas", async (t) => {
	const { store } = fixture(t), { plan, first } = await linked(store);
	const standalone = (await store.createWork({ title: "No implicit link" })).value, before = readFileSync(store.stateFile, "utf8");
	await assert.rejects(store.updateWork(workToken(standalone), { planId: plan.id } as unknown as Parameters<WorkspaceStore["updateWork"]>[1]), /Unsupported storage delta field/);
	await assert.rejects(store.editPlan(planToken(plan), { usedAt: undefined } as unknown as Parameters<WorkspaceStore["editPlan"]>[1]), /Unsupported storage delta field/);
	await assert.rejects(store.saveLocal(scope(store, first.id), { planId: plan.id } as unknown as Parameters<WorkspaceStore["saveLocal"]>[1]), /Unsupported storage delta field/);
	assert.equal(readFileSync(store.stateFile, "utf8"), before);
});

test("local deltas merge on latest state; history does not invalidate its own request", async (t) => {
	const { root, store } = fixture(t); store.acquire();
	const work = (await store.createWork({ title: "Local owner" })).value, sibling = (await store.createWork({ title: "Other owner" })).value;
	const captured = scope(store, work.id), revision = store.inspect()!.revision;
	const entry = (text: string) => ({ id: randomUUID(), workId: work.id, contextId: captured.contextId, time: 1, who: "You" as const, channel: "learn" as const, kind: "message" as const, text });
	const a = entry("first"), b = entry("second");
	const otherSession = new WorkspaceStore(root); otherSession.acquire();
	await Promise.all([store.saveLocal(captured, { history: [a] }), otherSession.saveLocal(captured, { history: [b] }), store.updateWork(workToken(sibling), { title: "Other change" })]);
	let saved = store.inspect()!;
	assert.deepEqual(saved.works[work.id].history, [a, b]); assert.equal(saved.works[work.id].authorityEpoch, captured.authorityEpoch); assert.equal(saved.revision, revision + 3);
	const snapshot = readFileSync(store.stateFile, "utf8");
	await assert.rejects(store.saveLocal(captured, { history: [a] }), /do not replay/);
	await assert.rejects(store.updateWork(workToken(work), { title: "Stale metadata" }), StaleWorkspaceWrite);
	assert.equal(readFileSync(store.stateFile, "utf8"), snapshot);
	const review = { id: randomUUID(), contextId: captured.contextId, request: 1, partial: true, files: [{ path: "a.ts", before: null, after: "exact saved version\r\n" }], recorded: ["a.ts"] };
	await store.saveReview(work.id, review, null);
	assert.deepEqual(new WorkspaceStore(root).inspect()!.reviews?.[work.id], [review]);
	assert.deepEqual(store.inspect()!.works[work.id], saved.works[work.id], "review evidence never revises Work or semantic history");
	const withReview = readFileSync(store.stateFile, "utf8");
	await assert.rejects(store.saveReview(sibling.id, review, null), /owning Work\/context/);
	await assert.rejects(store.saveReview(work.id, review, null), /captured review changed/);
	await assert.rejects(store.saveReview(work.id, { ...review, id: randomUUID(), files: [{ path: "../escape", before: null, after: "unsafe" }] }, null), /bad file path/);
	await assert.rejects(store.saveReview(work.id, { ...review, id: randomUUID(), reportId: randomUUID() }, null), /handback belongs/);
	assert.equal(readFileSync(store.stateFile, "utf8"), withReview);
	await store.updateWork(workToken(saved.works[work.id]), { intent: "New explicit intent" });
	await assert.rejects(store.saveLocal(captured, { history: [entry("late")] }), /authority changed/);
	saved = store.inspect()!; assert.deepEqual(saved.works[work.id].history, [a, b]);
	await otherSession.release();
});

test("detach snapshots preserve local history; relink never revives historical contexts; delete never cascades", async (t) => {
	const { store } = fixture(t); let { plan, first, second } = await linked(store);
	first = (await store.selectTask(workToken(first), planToken(plan), "1")).value;
	first = (await store.updateTargets(workToken(first), first.selectedContextId, ["Explain captured revisions"])).value;
	first = (await store.setParticipation(workToken(first), first.selectedContextId, true)).value;
	first = (await store.saveLocal(scope(store, first.id), { ...richEvidence(first), progress: "active" })).value;
	const oldContext = first.selectedContextId, savedContext = structuredClone(first.contexts[oldContext]), beforePlan = structuredClone(store.inspect()!.plans[plan.id]);
	const sibling = structuredClone(store.inspect()!.works[second.id]);
	await assert.rejects(store.deletePlan(planToken(plan)), /Detach every linked Work/);
	first = (await store.detachWork(workToken(first), planToken(plan))).value;
	assert.equal(first.planId, undefined); assert.equal(first.selectedContextId, oldContext);
	assert.deepEqual(first.contexts[oldContext].path, savedContext.path); assert.deepEqual(first.history.length, 9);
	assert.equal(savedContext.participates, true); assert.equal(first.contexts[oldContext].participates, false);
	assert.equal(first.contexts[oldContext].progress, "active"); assert.deepEqual(first.contexts[oldContext].targets, savedContext.targets);
	assert.deepEqual(first.cards, store.inspect()!.works[first.id].cards);
	const historical = first.contexts[oldContext].binding;
	assert.equal(historical.kind, "historical-task"); if (historical.kind !== "historical-task") throw Error("expected history");
	assert.equal(historical.taskHash, taskHash(plan.tasks[0]));
	assert.deepEqual(store.inspect()!.plans[plan.id], beforePlan); assert.deepEqual(store.inspect()!.works[second.id], sibling);
	first = (await store.linkWork(workToken(first), planToken(plan))).value;
	assert.equal(first.contexts[oldContext].binding.kind, "historical-task");
	first = (await store.selectTask(workToken(first), planToken(plan), "1")).value;
	assert.notEqual(first.selectedContextId, oldContext); assert.equal(first.contexts[first.selectedContextId].path, undefined);
	first = (await store.detachWork(workToken(first), planToken(plan))).value;
	await store.saveReview(second.id, { id: randomUUID(), contextId: second.selectedContextId, request: 1, partial: true, recorded: [], files: [] }, null);
	await store.deleteWork(workToken(second));
	assert.equal(store.inspect()!.reviews?.[second.id], undefined);
	assert.deepEqual(store.inspect()!.plans[plan.id], beforePlan);
	await store.deletePlan(planToken(plan));
	const remaining = checkWorkspace(store.inspect());
	assert.deepEqual(remaining.works[first.id], first); assert.equal(remaining.plans[plan.id], undefined);
	assert.deepEqual(remaining.works[first.id].contexts[oldContext].path, savedContext.path);
});

test("acceptance, Work completion and Plan closure are independent explicit deltas", async (t) => {
	const { store } = fixture(t); let { plan, first, second } = await linked(store);
	plan = (await store.setTaskDone(planToken(plan), "1", true)).value;
	assert.equal(plan.closed, false); assert.equal(store.inspect()!.works[first.id].status, "open");
	plan = (await store.setPlanClosed(planToken(plan), true)).value;
	assert.deepEqual(store.inspect()!.works[second.id], second);
	await assert.rejects(store.createWork({ title: "Closed link", plan: planToken(plan) }), /open, nonempty/);
	await assert.rejects(store.setTaskDone(planToken(plan), "1", false), /Reopen the Plan explicitly/);
	first = (await store.updateWork(workToken(first), { status: "finished" })).value;
	assert.equal(store.inspect()!.plans[plan.id].closed, true);
	await store.setPlanClosed(planToken(plan), false);
	assert.deepEqual(store.inspect()!.works[first.id], first);
});

test("draft task IDs never reuse a deleted slot and cursor overflow refuses publication", async (t) => {
	const { store } = fixture(t); store.acquire();
	let plan = (await store.createPlan({ ...source, tasks: [{ id: "1", name: "draft", text: "", questions: [] }, { id: "2", name: "draft two", text: "", questions: [] }] })).value;
	plan = (await store.editPlan(planToken(plan), { tasks: [plan.tasks[0]] })).value;
	assert.equal(plan.nextTaskId, 3);
	const before = readFileSync(store.stateFile, "utf8");
	await assert.rejects(store.editPlan(planToken(plan), { tasks: [...plan.tasks, { id: "2", name: "reused", text: "", questions: [] }] }), /never reused/);
	await assert.rejects(store.createPlan({ ...source, tasks: [task(String(Number.MAX_SAFE_INTEGER))] }), /exhausted/);
	assert.equal(readFileSync(store.stateFile, "utf8"), before); assert.throws(() => nextRevision(Number.MAX_SAFE_INTEGER), /exhausted/);
});

for (const point of ["before-temp", "after-temp", "before-replace"] as PublishPoint[]) test(`atomic first link: failure at ${point} leaves the database and sibling untouched`, async (t) => {
	let fail: PublishPoint | undefined;
	const { store } = fixture(t, { fault: (point) => { if (point === fail) throw new Error(`injected ${point}`); } }); store.acquire();
	const plan = (await store.createPlan(source)).value;
	await store.createWork({ title: "Unrelated standalone" });
	const before = readFileSync(store.stateFile, "utf8"); fail = point;
	await assert.rejects(store.createWork({ title: "New link", plan: planToken(plan) }), new RegExp(`injected ${point}`));
	assert.equal(readFileSync(store.stateFile, "utf8"), before); assert.equal(store.inspect()!.plans[plan.id].usedAt, undefined);
	assert.equal(readdirSync(store.dir).some((name) => name.endsWith(".tmp")), false);
});

test("a real SQLite write lock is precommit, not a partial relationship save", async (t) => {
	const { store } = fixture(t); store.acquire();
	const plan = (await store.createPlan(source)).value, before = store.inspect();
	const db = new DatabaseSync(store.stateFile);
	try {
		db.exec("BEGIN IMMEDIATE");
		await assert.rejects(store.createWork({ title: "Interrupted link", plan: planToken(plan) }), /locked|busy/i);
	} finally { db.exec("ROLLBACK"); db.close(); }
	assert.deepEqual(store.inspect(), before);
});

for (const point of ["after-replace", "projection"] as PublishPoint[]) test(`failure at ${point} returns a committed receipt, not a retry signal`, async (t) => {
	let fail: PublishPoint | undefined;
	const { store } = fixture(t, { fault: (point) => { if (point === fail) throw new Error("injected presentation failure"); } }); store.acquire();
	const plan = (await store.createPlan(source)).value; fail = point;
	const result = await store.createWork({ title: "Committed link", plan: planToken(plan) });
	assert.equal(result.committed, true); assert.match(result.warnings.join(" "), /Committed/);
	assert.equal(store.inspect()!.works[result.value.id].planId, plan.id); assert.ok(store.inspect()!.plans[plan.id].usedAt);
	await assert.rejects(store.createWork({ title: "Never replay", plan: planToken(plan) }), StaleWorkspaceWrite);
	assert.equal(Object.keys(store.inspect()!.works).length, 1);
});

test("SQLite is authoritative; dirty generated Markdown is neither imported nor overwritten", async (t) => {
	const { store } = fixture(t); store.acquire();
	let plan = (await store.createPlan(source)).value;
	const file = join(store.dir, "exports", "plans", `${plan.id}.md`), generated = readFileSync(file, "utf8");
	assert.match(generated, /from workspace\.sqlite/); assert.doesNotMatch(generated, /v\d+\/workspace\.sqlite/); assert.match(generated, /Implementation brief/); assert.match(generated, /Research/);
	writeFileSync(file, "user edits, not canonical tasks\n");
	assert.deepEqual(store.inspect()!.plans[plan.id], plan);
	const receipt = await store.editPlan(planToken(plan), { title: "SQLite rename" }); plan = receipt.value;
	assert.match(receipt.warnings.join(" "), /dirty generated Markdown/); assert.equal(readFileSync(file, "utf8"), "user edits, not canonical tasks\n");
	assert.deepEqual(plan.tasks, source.tasks);
	unlinkSync(file);
	plan = (await store.editPlan(planToken(plan), { title: "Regenerated from SQLite" })).value;
	assert.match(readFileSync(file, "utf8"), /Regenerated from SQLite/); assert.equal(approved(plan.tasks[0]), true);
});

test("corrupt or unsupported databases are not empty and are left intact", async (t) => {
	const { store } = fixture(t); store.acquire();
	const plan = (await store.createPlan(source)).value, good = readFileSync(store.stateFile);
	writeFileSync(store.stateFile, "{broken");
	assert.throws(() => store.inspect(), /not a database/i);
	await assert.rejects(store.createWork({ title: "No reset" }), /not a database/i);
	assert.equal(readFileSync(store.stateFile, "utf8"), "{broken");
	writeFileSync(store.stateFile, good);
	const db = new DatabaseSync(store.stateFile);
	try { db.exec("PRAGMA user_version = 99"); } finally { db.close(); }
	const unsupported = readFileSync(store.stateFile);
	assert.throws(() => store.inspect(), /workspace database|schema/i);
	await assert.rejects(store.createWork({ title: "No reset" }), /workspace database|schema/i);
	assert.deepEqual(readFileSync(store.stateFile), unsupported);
	writeFileSync(store.stateFile, good);
	const corrupt = new DatabaseSync(store.stateFile);
	try { corrupt.prepare("UPDATE plans SET data_json = replace(data_json, '\"id\":', '\"id\":\"duplicate\",\"id\":') WHERE id = ?").run(plan.id); } finally { corrupt.close(); }
	const duplicate = readFileSync(store.stateFile);
	assert.throws(() => store.inspect(), /duplicate/i);
	await assert.rejects(store.createWork({ title: "No reset" }), /duplicate/i);
	assert.deepEqual(readFileSync(store.stateFile), duplicate);
	writeFileSync(store.stateFile, good); assert.ok(store.inspect());
});

test("single process queue shares lease; another process may inspect but cannot acquire", async (t) => {
	const { root, store } = fixture(t); store.acquire(); await store.createPlan(source);
	const module = new URL("../src/core/storage/workspace-store.ts", import.meta.url).href;
	const child = spawnSync(process.execPath, ["--input-type=module", "-e", `import { WorkspaceStore } from ${JSON.stringify(module)}; const s = new WorkspaceStore(${JSON.stringify(root)}); if (!s.inspect()) process.exit(2); try { s.acquire(); process.exit(3); } catch (e) { console.log(e.message); }`], { encoding: "utf8" });
	assert.equal(child.status, 0, child.stderr); assert.match(child.stdout, new RegExp(`Another Pair \\(process ${process.pid}\\) is changing this workspace`));
	assert.equal(lstatSync(store.stateFile).mode & 0o777, 0o600); assert.equal(lstatSync(store.lockFile).mode & 0o777, 0o600);
});

test("a writer that exits without shutting down still removes its own lock, never another's", async (t) => {
	const { root } = fixture(t);
	const module = new URL("../src/core/storage/workspace-store.ts", import.meta.url).href, lock = join(root, ".pi", "pi-pair", "writer.lock");
	const exiting = (then: string) => spawnSync(process.execPath, ["--input-type=module", "-e", `import { writeFileSync } from "node:fs"; import { WorkspaceStore } from ${JSON.stringify(module)}; const s = new WorkspaceStore(${JSON.stringify(root)}); s.acquire(); ${then}; process.exit(129);`], { encoding: "utf8" });
	assert.equal(exiting("").status, 129); assert.equal(existsSync(lock), false, "Pi's dead-terminal exit skips shutdown; the lock goes with the process");
	assert.equal(exiting(`writeFileSync(${JSON.stringify(lock)}, JSON.stringify({ nonce: "foreign", pid: 1 }))`).status, 129);
	assert.equal(JSON.parse(readFileSync(lock, "utf8")).nonce, "foreign", "a lock that is no longer this process's stays");
});

test("a lock whose process has stopped on this machine is taken over; a running, foreign-machine or half-written one is not", (t) => {
	const { root, store } = fixture(t);
	const module = new URL("../src/core/storage/workspace-store.ts", import.meta.url).href;
	const killed = spawnSync(process.execPath, ["--input-type=module", "-e", `import { WorkspaceStore } from ${JSON.stringify(module)}; new WorkspaceStore(${JSON.stringify(root)}).acquire(); process.kill(process.pid, "SIGKILL");`], { encoding: "utf8" });
	assert.equal(killed.signal, "SIGKILL"); const left = JSON.parse(readFileSync(store.lockFile, "utf8"));
	assert.equal(left.pid, killed.pid, "a killed Pair cannot remove its lock"); assert.equal(left.host, hostname());
	const refused = (lock: string, why: RegExp) => {
		writeFileSync(store.lockFile, lock, { mode: 0o600 });
		assert.throws(() => store.acquire(), why); assert.equal(readFileSync(store.lockFile, "utf8"), lock, "a refused lock stays as it was");
	};
	refused(JSON.stringify({ nonce: "live", pid: process.ppid, host: hostname() }), new RegExp(`Another Pair \\(process ${process.ppid}\\)`));
	refused(JSON.stringify({ nonce: "away", pid: killed.pid, host: `not-${hostname()}` }), /Another Pair/);
	refused("", /Another Pair is changing/);
	writeFileSync(store.lockFile, JSON.stringify(left), { mode: 0o600 });
	store.acquire();
	const mine = JSON.parse(readFileSync(store.lockFile, "utf8"));
	assert.deepEqual([mine.pid, mine.host], [process.pid, hostname()]); assert.notEqual(mine.nonce, left.nonce);
});

test("lease nonce is rechecked before publication and foreign locks are never unlinked", async (t) => {
	let sabotage = false;
	const { store } = fixture(t, { fault: (point) => { if (sabotage && point === "before-replace") writeFileSync(store.lockFile, JSON.stringify({ nonce: "foreign", pid: 1 })); } }); store.acquire();
	await store.createPlan(source); const before = readFileSync(store.stateFile, "utf8"); sabotage = true;
	await assert.rejects(store.createWork({ title: "Lost writer" }), /nonce\/ownership changed/); assert.equal(readFileSync(store.stateFile, "utf8"), before);
	await assert.rejects(store.release(), /nonce\/ownership changed/); assert.equal(JSON.parse(readFileSync(store.lockFile, "utf8")).nonce, "foreign");
});

test("publication rechecks cancellation/editor guard without a partial save", async (t) => {
	let blocked = false, sabotage = false;
	const { store } = fixture(t, { guard: () => { if (blocked) throw new Error("editor/cancellation changed"); }, fault: (point) => { if (sabotage && point === "before-replace") blocked = true; } }); store.acquire();
	await store.createPlan(source); const before = readFileSync(store.stateFile, "utf8"); sabotage = true;
	await assert.rejects(store.createWork({ title: "Late cancellation" }), /editor\/cancellation changed/); assert.equal(readFileSync(store.stateFile, "utf8"), before);
});

for (const segment of [".pi", ".pi/pi-pair"]) test(`symlinked storage directory ${segment} fails without escaping the canonical project`, async (t) => {
	const { root, store } = fixture(t); const outside = join(root, "outside"); mkdirSync(outside);
	const parts = segment.split("/"); if (parts.length > 1) mkdirSync(join(root, ...parts.slice(0, -1)), { recursive: true });
	symlinkSync(outside, join(root, segment));
	assert.throws(() => store.inspect(), /Unsafe workspace directory/); assert.throws(() => store.acquire(), /Unsafe workspace directory/);
	assert.deepEqual(readdirSync(outside), []);
});

test("state-file symlinks and replaced storage targets fail closed", async (t) => {
	const { root, store } = fixture(t); store.acquire(); await store.createPlan(source);
	const original = readFileSync(store.stateFile, "utf8"), outside = join(root, "outside.json"); writeFileSync(outside, original);
	unlinkSync(store.stateFile); symlinkSync(outside, store.stateFile);
	assert.throws(() => store.inspect(), /Unsafe workspace file/); await assert.rejects(store.createWork({ title: "No escape" }), /Unsafe workspace file/); assert.equal(readFileSync(outside, "utf8"), original);
	unlinkSync(store.stateFile); writeFileSync(store.stateFile, original);
	renameSync(store.dir, `${store.dir}-moved`); mkdirSync(store.dir); writeFileSync(store.lockFile, "{}");
	await assert.rejects(store.createWork({ title: "No target refresh" }), /storage target changed/);
	renameSync(store.dir, `${store.dir}-foreign`); renameSync(`${store.dir}-moved`, store.dir);
});
