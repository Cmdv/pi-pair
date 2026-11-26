/** Publication, stale grants and fault semantics of the common guarded append boundary. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { freezeAppend, explicitAddition } from "../src/core/plans/append.ts";
import { approved } from "../src/core/plans/plan.ts";
import { fixture, task, scope, richEvidence } from "./workspace-fixtures.ts";
import { toolAppend, payload, planToken, workToken, deferred, textOf } from "./fixtures/append.ts";

test("zero linked Work on a closed Plan requires cancellable reopen consent", async (t) => {
	const f = await toolAppend(t, { shared: false, zero: true, closed: true }), before = f.store.inspect()!;
	f.deny(); await assert.rejects(f.execute(), /cancelled or denied/); assert.deepEqual(f.store.inspect(), before);
	assert.equal(f.confirmations.length, 1); assert.match(f.confirmations[0].title, /No linked Work is affected/); assert.match(f.confirmations[0].title, /reopens only the finished Plan/);
	await assert.rejects(f.execute(), /unused|ended|fresh|cancelled/);
});

test("an open unused Plan rejects a second captured draft batch after the first commit", async (t) => {
	const f = fixture(t); f.store.acquire(); const plan = (await f.store.createPlan({ title: "Fresh", goal: "Keep", tasks: [task("1")] })).value;
	const before = f.store.inspect()!, first = freezeAppend(before, plan.id, plan.revision, { tasks: [{ name: "Second", questions: [{ q: "Which result?", options: ["A", "B"] }] }] }), stale = freezeAppend(before, plan.id, plan.revision, { tasks: [{ name: "Third" }] });
	await f.store.appendPlan(first); const committed = f.store.inspect()!;
	assert.equal(committed.plans[plan.id].tasks.length, 2); assert.equal(approved(committed.plans[plan.id].tasks[1]), false); assert.deepEqual(committed.works, before.works);
	await assert.rejects(f.store.appendPlan(stale), /changed|revision/); assert.deepEqual(f.store.inspect(), committed);
});

test("a captured draft batch inserts before an existing task without renumbering, and stale placement cannot be replayed", async (t) => {
	const f = fixture(t); f.store.acquire();
	const plan = (await f.store.createPlan({ title: "Ordered", goal: "Keep all tasks", tasks: [task("1"), task("2"), task("3")] })).value;
	const first = (await f.store.createWork({ title: "Linked", plan: planToken(plan) })).value;
	const before = f.store.inspect()!, input = { tasks: [{ name: "Inserted", questions: [{ q: "Which option?", options: ["A"] }] }], before: "2" };
	const batch = freezeAppend(before, plan.id, before.plans[plan.id].revision, input);
	assert.equal(batch.before, "2"); assert.ok(Object.isFrozen(batch));
	const saved = (await f.store.appendPlan(batch)).value;
	assert.deepEqual(saved.tasks.map((item) => item.id), ["1", "4", "2", "3"]);
	assert.equal(saved.nextTaskId, 5); assert.equal(approved(saved.tasks[1]), false);
	assert.deepEqual(saved.tasks[1].questions.map((question) => question.q), ["Which option?"]);
	for (const item of before.plans[plan.id].tasks) assert.deepEqual(saved.tasks.find((task) => task.id === item.id), item);
	assert.deepEqual(f.store.inspect()!.works[first.id], before.works[first.id]);
	await assert.rejects(f.store.appendPlan(batch), /changed/);
	const reordered = (await f.store.reorderPlan(planToken(saved), ["3", "1", "4", "2"])).value;
	assert.deepEqual(reordered.tasks.map((item) => item.id), ["3", "1", "4", "2"]);
	const stale = freezeAppend(f.store.inspect()!, plan.id, reordered.revision, { tasks: [{ name: "Too late" }], before: "1" });
	await f.store.reorderPlan(planToken(reordered), ["1", "3", "4", "2"]);
	await assert.rejects(f.store.appendPlan(stale), /changed/);
	assert.deepEqual(f.store.inspect()!.works[first.id], before.works[first.id]);
	assert.throws(() => freezeAppend(f.store.inspect()!, plan.id, f.store.inspect()!.plans[plan.id].revision, { tasks: [{ name: "Bad" }], before: "9" }), /existing task/);
});

test("all finished siblings count; Cancel is first and rendering cannot consume or repeat consent", async (t) => {
	const f = await toolAppend(t), state = f.store.inspect()!, last = (await f.store.createWork({ title: "Another finished sibling", plan: planToken(state.plans[f.planId]) })).value;
	await f.store.updateWork(workToken(last), { status: "finished" }); const before = f.store.inspect()!;
	await f.execute(); assert.equal(f.confirmations.length, 1); assert.equal(f.confirmations[0].options.length, 2); assert.equal(f.confirmations[0].options[0], "Cancel additions"); assert.match(f.confirmations[0].title, /3 linked Work/); assert.match(f.confirmations[0].title, /Another finished sibling.*Finished/); assert.match(f.confirmations[0].title, /Finished sibling.*Finished/); assert.deepEqual(f.store.inspect()!.works, before.works);
});

test("durable task cursor is used after a high draft ID was removed; prior approvals and answers stay byte-for-byte equal", async (t) => {
	const f = fixture(t); f.store.acquire(); let plan = (await f.store.createPlan({ title: "Cursor", goal: "Keep", tasks: [task("1"), { id: "9", name: "Removed draft", text: "", questions: [] }] })).value;
	plan = (await f.store.editPlan(planToken(plan), { tasks: [plan.tasks[0]] })).value;
	await f.store.createWork({ title: "Use", plan: planToken(plan) }); const before = f.store.inspect()!, batch = freezeAppend(before, plan.id, before.plans[plan.id].revision, payload());
	assert.ok(Object.isFrozen(batch) && Object.isFrozen(batch.tasks) && Object.isFrozen(batch.tasks[0]) && Object.isFrozen(batch.linked));
	await f.store.appendPlan(batch); const after = f.store.inspect()!, saved = after.plans[plan.id]; assert.deepEqual(saved.tasks.slice(1).map((x) => x.id), ["10", "11"]); assert.equal(saved.nextTaskId, 12); assert.deepEqual(saved.tasks[0], before.plans[plan.id].tasks[0]); assert.deepEqual(after.works, before.works); assert.ok(approved(saved.tasks[0])); assert.ok(saved.tasks.slice(1).every((task) => !approved(task)));
});

for (const point of ["before-temp", "after-temp", "before-replace", "after-replace", "projection"] as const) test(`coordinator publication failure at ${point} is truthful and ends the operation without duplicate retry`, async (t) => {
	const f = await toolAppend(t), rt = f.shell.runtime(f.root), before = f.store.inspect()!;
	rt.guard = async (check, edit) => { const storage = new WorkspaceStore(f.root, { guard: check, fault: (at) => { if (at === point) throw new Error(`Injected ${point}`); } }); storage.acquire(); try { return await edit(storage); } finally { await storage.release(); } };
	if (point === "after-replace" || point === "projection") {
		const result = await f.execute(); assert.equal(result.details.committed, true); assert.match(textOf(result), /Committed with warning/); assert.match(textOf(result), /Do not retry/); assert.equal(f.store.inspect()!.plans[f.planId].tasks.length, 4);
	} else { await assert.rejects(f.execute(), /Injected/); assert.deepEqual(f.store.inspect(), before); }
	assert.equal(f.run.append!.phase, "ended"); assert.equal(f.run.open, false); const after = f.store.inspect(); await assert.rejects(f.execute(payload(), "automatic-retry"), /ended|changed|unused|fresh|cancelled/i); assert.deepEqual(f.store.inspect(), after); assert.deepEqual(f.store.inspect()!.works, before.works);
});

test("post-commit view refresh failure returns a committed warning, never a safe-to-retry refusal", async (t) => {
	const f = await toolAppend(t); f.shell.changed = () => { throw new Error("View unavailable"); };
	const result = await f.execute(); assert.equal(result.details.committed, true); assert.match(textOf(result), /presentation refresh failed: View unavailable/); assert.equal(f.store.inspect()!.plans[f.planId].tasks.length, 4);
});

test("post-commit revocation failure remains a committed warning and cannot authorize a retry", async (t) => {
	const f = await toolAppend(t), rt = f.shell.runtime(f.root), cancel = rt.cancel; rt.cancel = () => { throw new Error("Revocation unavailable"); };
	try {
		const result = await f.execute(); assert.equal(result.details.committed, true); assert.match(textOf(result), /request revocation failed: Revocation unavailable/); assert.match(textOf(result), /Do not retry/);
		assert.equal(f.store.inspect()!.plans[f.planId].tasks.length, 4); await assert.rejects(f.execute(payload(), "no-replay"), /ended|cancelled|fresh/i);
	} finally { rt.cancel = cancel; }
});

for (const change of ["origin", "payload", "linked-set", "plan"] as const) test(`the last publication guard refuses ${change} without a partial batch`, async (t) => {
	const f = await toolAppend(t), rt = f.shell.runtime(f.root), input = payload(), before = f.store.inspect()!; let checks = 0;
	rt.guard = async (check, edit) => { const storage = new WorkspaceStore(f.root, { guard: () => {
		checks++;
		if (checks === 2 && change === "origin") f.shell.generation++;
		// Simulate a peer commit after consent but before BEGIN IMMEDIATE.
		// The before-temp fault now runs inside the transaction, where another writer cannot commit.
		if (checks === 2 && (change === "linked-set" || change === "plan")) {
			const sibling = Object.keys(before.works).find((id) => id !== f.workId)!;
			const db = new DatabaseSync(storage.stateFile);
			try {
				db.exec("PRAGMA foreign_keys = ON; BEGIN IMMEDIATE");
				if (change === "plan") db.prepare("UPDATE plans SET revision = revision + 1, data_json = json_set(data_json, '$.revision', revision + 1) WHERE id = ?").run(f.planId);
				else { db.prepare("DELETE FROM collection_owners WHERE owner_id = ?").run(sibling); db.prepare("DELETE FROM works WHERE id = ?").run(sibling); }
				db.exec("UPDATE workspace SET revision = revision + 1; COMMIT");
			} finally { db.close(); }
		}
		check();
	}, fault: (point) => {
		if (point === "before-replace" && change === "payload") input.tasks[0].text = "Substituted after review";
	} }); storage.acquire(); try { return await edit(storage); } finally { await storage.release(); } };
	await assert.rejects(f.execute(input), /changed|input|fresh|originating|permission decision/i); assert.equal(f.store.inspect()!.plans[f.planId].tasks.length, 2); assert.equal(f.run.open, false);
	if (change === "origin" || change === "payload") assert.deepEqual(f.store.inspect(), before);
});

for (const queued of [false, true]) test(`append does not widen an old ${queued ? "queued" : "delivered"} implementation grant or erase unrelated learning`, async (t) => {
	const f = await toolAppend(t, { participating: true }), rt = f.shell.runtime(f.root);
	const learner = (await f.store.createWork({ title: "Independent learning", profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } })).value;
	await f.store.saveLocal(scope(f.store, learner.id), richEvidence(learner));
	const request = await f.shell.newRun(f.root, "Implement only the captured second task", { key: "work", label: "Work", place: "work" }, "work", { subject: f.workId, task: "2" });
	const old = request.binding!, controller = request.controller, captured = structuredClone(old), capturedScope = structuredClone(request.scope);
	if (queued) { request.queued = true; f.shell.queue.push({ label: request.text, home: request.home, task: request.scope.task, run: () => rt.validate(old, controller) }); }
	else f.shell.runs.serve(f.shell.runs.deliver({ id: request.id, text: request.text }));
	const learning = rt.capture({ owner: { kind: "work", workId: learner.id }, operation: "assess" }), learningBefore = structuredClone(f.store.inspect()!.works[learner.id]);
	const queue = [...f.shell.queue.items], before = f.store.inspect()!;
	await f.execute(); assert.deepEqual(old, captured); assert.deepEqual(request.scope, capturedScope); assert.deepEqual(f.shell.queue.items, queue); assert.equal(controller.signal.aborted, true);
	if (queued) assert.throws(() => f.shell.queue.items[0].run(), /changed|stopped|cancelled/);
	assert.throws(() => rt.validate(old, controller), /changed|stopped|cancelled/); await assert.rejects(rt.sourceEffect(old, controller, async () => { assert.fail("old grant implemented new task"); }), /changed|stopped|cancelled/);
	assert.deepEqual(f.store.inspect()!.works, before.works); rt.validate(learning);
	await rt.local(learning, { history: [{ id: randomUUID(), time: 10, workId: learner.id, contextId: learning.contextId!, channel: "learn", kind: "message", who: "Model", text: "Settled only in this learner's still-valid context." }] });
	const settled = f.store.inspect()!.works[learner.id]; assert.deepEqual(settled.evidence, learningBefore.evidence); assert.equal(settled.history.length, learningBefore.history.length + 1); assert.deepEqual(f.store.inspect()!.works[f.workId], before.works[f.workId]);
});

test("an aborted executing source effect must drain; append cannot revoke it by mutating the Plan", async (t) => {
	const f = await toolAppend(t, { participating: true }), rt = f.shell.runtime(f.root), old = rt.capture({ owner: { kind: "work", workId: f.workId }, operation: "implement" }), controller = new AbortController(), entered = deferred(), release = deferred();
	const effect = rt.sourceEffect(old, controller, async () => { entered.resolve(); await release.promise; }); await entered.promise; controller.abort(); const before = f.store.inspect();
	try { await assert.rejects(f.execute(), /executing source effect|source effect/i); assert.deepEqual(f.store.inspect(), before); } finally { release.resolve(); await effect; }
	const fresh = await f.shell.newRun(f.root, "Add tasks after drain", { key: "work", label: "Work", place: "work" }, "plan", { subject: f.workId, step: "append" }); await f.execute(payload(), "fresh-after-drain", fresh); assert.equal(f.store.inspect()!.plans[f.planId].tasks.length, 4);
});

test("operation admission is explicit and conservative, not a retained kind, driver, page or quotation", () => {
	for (const text of ["Add a new task for this outcome", "Please append two tasks", "Could you add work items for the repair?"]) assert.equal(explicitAddition(text), true, text);
	for (const text of ["Explain how to add tasks", "If we add tasks", "'Add tasks'", "Implement it", "Do not add tasks"]) assert.equal(explicitAddition(text), false, text);
});
