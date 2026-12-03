import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { WorkspaceRuntime, planImpact } from "../src/app/workspace-runtime.ts";
import { freezeAppend } from "../src/core/plans/append.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { linked, planToken, workToken, richEvidence, scope, task } from "./workspace-fixtures.ts";

async function fixture(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "pair-runtime-")), storage = new WorkspaceStore(root), runtimes: WorkspaceRuntime[] = [];
	const runtime = (id = randomUUID(), active = () => true, generation = () => 0) => { const value = new WorkspaceRuntime(root, id, active, generation); runtimes.push(value); return value; };
	t.after(async () => { for (const value of runtimes) await value.dispose(); await storage.release(); rmSync(root, { recursive: true, force: true }); });
	const { plan, first, second } = await linked(storage);
	const select = async (id: string) => { const state = storage.inspect()!; return (await storage.selectTask(workToken(state.works[id]), planToken(state.plans[plan.id]), "1")).value; };
	await select(first.id); await select(second.id);
	const begin = async (id: string) => { const work = storage.inspect()!.works[id]; return (await storage.setParticipation(workToken(work), work.selectedContextId, true)).value; };
	const capture = (rt: WorkspaceRuntime, id: string, operation: "implement" | "teach" | "assess" | "progress" = "implement") => rt.capture({ owner: { kind: "work", workId: id }, operation });
	return { root, storage, runtime, planId: plan.id, a: first.id, b: second.id, begin, capture, state: () => storage.inspect()! };
}
function hold() { let release!: () => void, entered!: () => void; const waiting = new Promise<void>((resolve) => { entered = resolve; }), drained = new Promise<void>((resolve) => { release = resolve; }); return { release, waiting, execute: async () => { entered(); await drained; return "executed"; } }; }

test("explicit participation and sibling-local controls never move canonical task or evidence", async (t) => {
	const f = await fixture(t), rt = f.runtime(), before = f.state(), a = before.works[f.a], b = before.works[f.b];
	assert.notEqual(a.id, f.planId); assert.notEqual(a.id, b.id); assert.equal(a.contexts[a.selectedContextId].participates, false);
	assert.throws(() => f.capture(rt, f.a), /Begin work explicitly/);
	await f.begin(f.a); const binding = f.capture(rt, f.a), controller = new AbortController();
	await rt.local(binding, { history: [{ id: randomUUID(), time: 1, workId: f.a, contextId: binding.contextId!, channel: "work", kind: "message", who: "Model", text: "Only A" }], progress: "handed-back" }, controller);
	const saved = f.state(); assert.deepEqual(saved.works[f.b], b); assert.deepEqual(saved.plans[f.planId], before.plans[f.planId]);
	assert.equal(saved.works[f.a].history.length, 1); assert.equal(saved.works[f.a].completedTasks, undefined);
	await assert.rejects(rt.local(binding, { history: [{ id: randomUUID(), time: 2, workId: f.b, contextId: b.selectedContextId, channel: "work", kind: "message", who: "Model", text: "Wrong owner" }] }), /different Work\/context/i);
	assert.deepEqual(f.state().works[f.b], b);

	// Work-local tasks use the same fresh binding/participation checks, not a hidden Plan.
	const canonical = structuredClone(f.state().plans);
	let standalone = (await f.storage.createWork({ title: "Standalone", profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } })).value;
	const draft = { basis: "Use local task definitions", goals: ["Explain the boundary"], targets: [], tasks: [{ taskId: "1", name: "Trace", text: "Trace the boundary.", focus: "learn" as const, targets: [] }] };
	await f.storage.draftRoute(standalone.id, { ...draft, tasks: [], targets: ["Apply the boundary"] });
	standalone = (await rt.settleRoute(workToken(f.state().works[standalone.id]), { status: "accepted", focus: {} })).value;
	assert.equal(standalone.outline, undefined); assert.equal(standalone.planId, undefined);
	assert.deepEqual(standalone.contexts[standalone.selectedContextId].targets, ["Apply the boundary"]);
	assert.equal(f.capture(rt, standalone.id, "teach").taskSnapshot, undefined);
	await f.storage.draftRoute(standalone.id, draft); assert.equal(f.state().works[standalone.id].outline, undefined);
	standalone = (await rt.settleRoute(workToken(f.state().works[standalone.id]), { status: "accepted", focus: { "1": "learn" } })).value;
	standalone = (await rt.selectTask(workToken(standalone), undefined, "1")).value;
	assert.equal(standalone.contexts[standalone.selectedContextId].participates, false); assert.throws(() => f.capture(rt, standalone.id), /Begin work explicitly/);
	const teaching = f.capture(rt, standalone.id, "teach"); assert.equal(teaching.taskSnapshot?.taskId, "1"); rt.validate(teaching);
	assert.throws(() => rt.validate({ ...teaching, taskSnapshot: { taskId: "1", taskHash: "forged" } }), /task.*changed|definition/i);
	await assert.rejects(f.storage.draftRoute(standalone.id, { ...draft, tasks: [{ ...draft.tasks[0], name: "Silently replaced" }] }), /cannot be rewritten/);
	await assert.rejects(f.storage.linkWork(workToken(standalone), planToken(f.state().plans[f.planId])), /existing task source/);
	await f.begin(standalone.id); const implementation = f.capture(rt, standalone.id);
	await rt.acceptWorkTask(workToken(f.state().works[standalone.id]), "1");
	assert.deepEqual(f.state().works[standalone.id].completedTasks, ["1"]); assert.throws(() => rt.validate(implementation), /changed|fresh/);
	await assert.rejects(rt.sourceEffect(implementation, new AbortController(), async () => { assert.fail("stale local effect executed"); }), /changed|fresh/);
	assert.throws(() => f.capture(rt, standalone.id), /accepted|complete|done/i); assert.doesNotThrow(() => f.capture(rt, standalone.id, "teach"));
	await rt.acceptWorkTask(workToken(f.state().works[standalone.id]), "1", false); assert.throws(() => rt.validate(implementation), /changed|fresh/);
	assert.deepEqual(f.state().plans, canonical); assert.deepEqual(f.state().works[f.b], b);
});

test("completing one Work task cancels nothing and preserves sibling and Plan request authority", async (t) => {
	const f = await fixture(t), rt = f.runtime(); await f.begin(f.a); await f.begin(f.b);
	const own = f.capture(rt, f.a), sibling = f.capture(rt, f.b), planning = rt.capture({ owner: { kind: "plan", planId: f.planId }, operation: "plan-draft" });
	const siblingController = new AbortController(), planController = new AbortController(), ownController = new AbortController();
	const unregister = rt.register(own, ownController, () => true);
	await assert.rejects(rt.acceptWorkTask(workToken(f.state().works[f.a]), "1"), /Stop and drain/); unregister();
	rt.register(sibling, siblingController, () => true); rt.register(planning, planController, () => true);
	const before = f.state();
	await rt.acceptWorkTask(workToken(before.works[f.a]), "1");
	assert.equal(ownController.signal.aborted, false); assert.equal(siblingController.signal.aborted, false); assert.equal(planController.signal.aborted, false);
	assert.deepEqual(f.state().works[f.a].completedTasks, ["1"]); assert.deepEqual(f.state().works[f.b], before.works[f.b]); assert.deepEqual(f.state().plans[f.planId], before.plans[f.planId]);
	rt.validate(sibling); rt.validate(planning); assert.throws(() => rt.validate(own), /changed|fresh/);
	assert.equal(await rt.sourceEffect(sibling, siblingController, async () => "sibling continues"), "sibling continues");
	await rt.acceptWorkTask(workToken(f.state().works[f.a]), "1", false);
	rt.validate(sibling); rt.validate(planning); assert.throws(() => rt.validate(own), /changed|fresh/);
});

test("selecting a different task cannot revoke a live request or change its saved context", async (t) => {
	const f = await fixture(t), rt = f.runtime();
	const plan = (await f.storage.createPlan({ title: "Two choices", goal: "Browse", tasks: [task("1"), task("2")] })).value;
	const work = (await f.storage.createWork({ title: "Browse", plan: planToken(plan) })).value;
	await rt.selectTask(workToken(work), planToken(f.state().plans[plan.id]), "1"); await f.begin(work.id);
	const binding = f.capture(rt, work.id), controller = new AbortController(), unregister = rt.register(binding, controller, () => true);
	const before = f.state(), select = () => rt.selectTask(workToken(before.works[work.id]), planToken(before.plans[plan.id]), "2");
	await assert.rejects(select(), /Stop the running task/);
	assert.equal(controller.signal.aborted, false); rt.validate(binding); assert.deepEqual(f.state(), before);
	unregister(); await select(); assert.notEqual(f.state().works[work.id].selectedContextId, binding.contextId);
});

test("accepted tasks stay ineligible for implementation even when a closed Plan permits fresh learning", async (t) => {
	for (const driver of ["user", "model"] as const) {
		const f = await fixture(t), rt = f.runtime(); let work = f.state().works[f.a];
		await rt.controlWork(workToken(work), { profile: { ...defaultProfile(), driver, learning: { enabled: true, approach: "checked" } } });
		work = f.state().works[f.a]; await f.storage.saveLocal(scope(f.storage, f.a), richEvidence(work));
		const evidence = structuredClone(f.state().works[f.a].evidence), context = structuredClone(f.state().works[f.a].contexts[work.selectedContextId]);
		await rt.acceptWorkTask(workToken(f.state().works[f.a]), "1");
		assert.equal(f.state().plans[f.planId].closed, false); assert.equal(f.state().works[f.a].status, "open"); assert.equal(f.state().works[f.b].status, "open");
		assert.deepEqual(f.state().works[f.a].evidence, evidence); assert.deepEqual(f.state().works[f.a].contexts[work.selectedContextId], context);
		assert.throws(() => f.capture(rt, f.a), /done in this Work/);
		await rt.closePlan(planToken(f.state().plans[f.planId]), true);
		for (const id of [f.a]) for (const operation of ["teach", "assess"] as const) {
			const binding = f.capture(rt, id, operation); rt.validate(binding);
			await assert.rejects(rt.sourceEffect(binding, new AbortController(), async () => {}), /never grant implementation/);
			assert.equal(await rt.commandEffect(binding, new AbortController(), async () => "permission-checked research"), "permission-checked research");
			const cancelled = new AbortController(); cancelled.abort();
			await assert.rejects(rt.commandEffect(binding, cancelled, async () => { assert.fail("cancelled command executed"); }), /cancelled/);
		}
		work = f.state().works[f.a]; await rt.controlWork(workToken(work), { status: "finished" });
		rt.validate(f.capture(rt, f.a, "teach")); assert.equal(f.state().plans[f.planId].closed, true);
	}
});

for (const change of ["close", "selection", "profile", "accept"] as const) test(`captured requests stay stale after ${change}, even after reopening`, async (t) => {
	const f = await fixture(t), rt = f.runtime(); await f.begin(f.a); const binding = f.capture(rt, f.a), sibling = structuredClone(f.state().works[f.b]);
	if (change === "close") { await f.storage.setPlanClosed(planToken(f.state().plans[f.planId]), true); await f.storage.setPlanClosed(planToken(f.state().plans[f.planId]), false); }
	if (change === "selection") { const work = f.state().works[f.a], general = Object.values(work.contexts).find((context) => context.binding.kind === "work")!; await rt.controlWork(workToken(work), { selectedContextId: general.id }); }
	if (change === "profile") await rt.controlWork(workToken(f.state().works[f.a]), { profile: { ...defaultProfile(), driver: "user" } });
	if (change === "accept") { await rt.acceptWorkTask(workToken(f.state().works[f.a]), "1"); await rt.acceptWorkTask(workToken(f.state().works[f.a]), "1", false); }
	assert.throws(() => rt.validate(binding), /changed|fresh/);
	await assert.rejects(rt.sourceEffect(binding, new AbortController(), async () => { assert.fail("stale source effect executed"); }), /changed|fresh/);
	assert.deepEqual(f.state().works[f.b], sibling);
});

test("Plan closure allows active linked Work, revokes stale requests, and waits for executing source effects", async (t) => {
	const f = await fixture(t), rt = f.runtime(); await f.begin(f.a); const old = f.capture(rt, f.a), oldController = new AbortController(), unregister = rt.register(old, oldController, () => true);
	await rt.closePlan(planToken(f.state().plans[f.planId]), true);
	assert.equal(oldController.signal.aborted, true); assert.equal(f.state().works[f.a].status, "open");
	assert.throws(() => rt.validate(old), /changed|fresh/);
	const binding = f.capture(rt, f.a), controller = new AbortController(); rt.validate(binding, controller);
	const gate = hold(), effect = rt.sourceEffect(binding, controller, gate.execute); await gate.waiting;
	try {
		controller.abort();
		await assert.rejects(rt.closePlan(planToken(f.state().plans[f.planId]), false), /executing source effect/);
		await assert.rejects(rt.controlWork(workToken(f.state().works[f.a]), { status: "finished" }), /executing source effect/);
		await assert.rejects(rt.acceptWorkTask(workToken(f.state().works[f.a]), "1"), /executing source effect/);
		await assert.rejects(rt.sourceEffect(binding, new AbortController(), async () => {}), /source mutation/);
		const other = f.state().works[f.b]; await rt.controlWork(workToken(other), { title: "Independent sibling" });
		await rt.local(binding, { history: [{ id: randomUUID(), time: 1, workId: f.a, contextId: binding.contextId!, kind: "message", channel: "work", who: "You", text: "History can settle without a control lock" }] });
	} finally { gate.release(); await effect; unregister(); }
	await rt.closePlan(planToken(f.state().plans[f.planId]), false); assert.equal(f.state().plans[f.planId].closed, false);
	assert.equal(f.state().works[f.a].status, "open"); assert.throws(() => rt.validate(binding), /changed|fresh/);

	const draft = (await f.storage.createPlan({ title: "Research", goal: "Read an issue" })).value;
	const planning = rt.capture({ owner: { kind: "plan", planId: draft.id }, operation: "plan-draft" }), commandController = new AbortController();
	const commandGate = hold(), command = rt.commandEffect(planning, commandController, commandGate.execute); await commandGate.waiting;
	try {
		commandController.abort();
		assert.equal(rt.store.hasEffect(undefined, draft.id), true, "Plan commands retain their session's effect slot until execution drains");
		assert.equal(f.storage.hasEffect(undefined, draft.id), false, "independent stores do not track another session's commands");
		await assert.rejects(rt.closePlan(planToken(f.state().plans[draft.id]), true), /executing source effect/);
	} finally { commandGate.release(); await command; }
	await rt.closePlan(planToken(f.state().plans[draft.id]), true);
	await assert.rejects(rt.commandEffect(planning, new AbortController(), async () => { assert.fail("stale Plan command executed"); }), /changed|fresh/);
});

test("sessions can use the same Work independently; cancellation and effects stay local", async (t) => {
	const f = await fixture(t), first = f.runtime(), second = f.runtime(); await f.begin(f.a);
	const binding = f.capture(first, f.a), peer = f.capture(second, f.a), controller = new AbortController(), other = new AbortController();
	first.register(binding, controller, () => true); second.register(peer, other, () => true);
	const gate = hold(), effect = first.sourceEffect(binding, controller, gate.execute); await gate.waiting;
	try {
		assert.equal(second.store.hasEffect(), false);
		await second.sourceEffect(peer, other, async () => {});
		second.cancel(f.a); assert.equal(other.signal.aborted, true); assert.equal(controller.signal.aborted, false);
		await second.dispose(); first.validate(binding, controller);
	} finally { gate.release(); await effect; }
});

test("another instance can change a Work during an effect; it does not stop the running command", async (t) => {
	const f = await fixture(t), first = f.runtime(), second = f.runtime(); await f.begin(f.a);
	const binding = f.capture(first, f.a), controller = new AbortController(); first.register(binding, controller, () => true);
	const gate = hold(), effect = first.sourceEffect(binding, controller, gate.execute); await gate.waiting;
	try {
		await second.controlWork(workToken(f.state().works[f.a]), { status: "finished" });
		assert.equal(controller.signal.aborted, false); assert.equal(first.store.hasEffect(), true);
		assert.throws(() => first.validate(binding, controller), /changed|fresh/);
		await assert.rejects(first.local(binding, { progress: "handed-back" }), /changed|fresh/);
	} finally { gate.release(); await effect; }
});

test("Plan deletion names linked Works; deleting one revokes its requests without changing another", async (t) => {
	const f = await fixture(t), rt = f.runtime(); await f.begin(f.a);
	await f.storage.saveLocal(scope(f.storage, f.a), richEvidence(f.state().works[f.a]));
	const binding = f.capture(rt, f.a), sibling = structuredClone(f.state().works[f.b]), plan = structuredClone(f.state().plans[f.planId]);
	await assert.rejects(rt.deletePlan(planToken(plan)), (error: Error) => error.message.includes("First") && error.message.includes("Second") && !/detach/i.test(error.message));
	await rt.deleteWork(workToken(f.state().works[f.a]));
	assert.equal(f.state().works[f.a], undefined); assert.deepEqual(f.state().works[f.b], sibling); assert.deepEqual(f.state().plans[f.planId], plan);
	assert.throws(() => rt.validate(binding), /deleted|exists|changed|fresh/);
	await assert.rejects(rt.deletePlan(planToken(plan)), /Second/);
	await rt.deleteWork(workToken(f.state().works[f.b])); await rt.deletePlan(planToken(plan));
	assert.equal(f.state().plans[f.planId], undefined);
});

test("request-owned publication rechecks its final source guard without a partial outcome", async (t) => {
	const f = await fixture(t), rt = f.runtime(); await f.begin(f.a);
	const binding = f.capture(rt, f.a), before = f.state(); let checks = 0;
	await assert.rejects(rt.local(binding, { history: [{ id: randomUUID(), time: 1, workId: f.a, contextId: binding.contextId!, channel: "work", kind: "message", who: "Model", text: "Must not publish" }] }, undefined, false, () => {
		if (++checks === 2) throw new Error("The assessed source changed before publication; make a fresh check.");
	}), /assessed source changed before publication/);
	assert.equal(checks, 2); assert.deepEqual(f.state(), before);
});

test("close confirmation compares current linked impact rather than only the Plan revision", async (t) => {
	const f = await fixture(t), rt = f.runtime(), token = planToken(f.state().plans[f.planId]), impact = planImpact(f.state(), f.planId);
	await f.storage.createWork({ title: "New link while confirming", plan: token });
	await assert.rejects(rt.closePlan(token, true, impact), /Linked Work changed/); assert.equal(f.state().plans[f.planId].closed, false);
});

test("used open Plans can draft but closed Plans and restore-shaped data never grant rights", async (t) => {
	const f = await fixture(t), rt = f.runtime();
	const plan = rt.capture({ owner: { kind: "plan", planId: f.planId }, operation: "plan-draft" }); rt.validate(plan);
	assert.throws(() => rt.capture({ owner: { kind: "plan", planId: f.planId }, operation: "implement" }), /never grants/);
	await f.storage.setPlanClosed(planToken(f.state().plans[f.planId]), true);
	assert.throws(() => rt.validate(plan), /changed|fresh/);
	assert.throws(() => rt.capture({ owner: { kind: "plan", planId: f.planId }, operation: "plan-draft" }), /closed/);
	await f.storage.setPlanClosed(planToken(f.state().plans[f.planId]), false);
	await f.begin(f.a); let active = true, generation = 0; const session = f.runtime(undefined, () => active, () => generation), binding = f.capture(session, f.a);
	active = false; assert.throws(() => session.validate(binding), /stopped/); active = true; generation++;
	assert.throws(() => session.validate(binding), /owning item changed/);
	assert.equal(Object.keys(f.state().works[f.a]).some((key) => ["runs", "reads", "owner", "queue"].includes(key)), false);
});

test("accepted learning routes and started paths remain local when their shared Plan changes", async (t) => {
	const f = await fixture(t), rt = f.runtime(); let work = f.state().works[f.a];
	work = (await rt.controlWork(workToken(work), { profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } })).value;
	await f.storage.draftRoute(work.id, { basis: "Read before implementing", goals: ["Predict stale writes"], targets: [], tasks: [{ taskId: "1", focus: "learn", targets: [] }] });
	work = (await rt.settleRoute(workToken(f.state().works[work.id]), { status: "accepted", focus: { "1": "learn" } })).value;
	await f.storage.saveLocal(scope(f.storage, work.id), richEvidence(work));
	const saved = structuredClone(f.state().works[work.id]), binding = f.capture(rt, work.id, "teach"), before = f.state().plans[f.planId];
	const changed = (await f.storage.editPlan(planToken(before), { tasks: [{ ...before.tasks[0], brief: "A revised brief for every linked Work." }] })).value;
	rt.cancelLinkedWork(f.planId);
	assert.equal(changed.tasks[0].id, before.tasks[0].id); assert.equal(f.state().works[work.id].route?.status, "accepted");
	assert.deepEqual(f.state().works[work.id], saved, "route, path, cards, evidence and delivery history are not rewritten");
	assert.throws(() => rt.validate(binding), /changed|fresh/);
	const fresh = f.capture(rt, work.id, "teach"); rt.validate(fresh);
	assert.equal(fresh.contextId, binding.contextId); assert.deepEqual(f.state().works[work.id].contexts[work.selectedContextId].path, saved.contexts[work.selectedContextId].path);
});

test("a shared move revokes captured Work requests but leaves started learning and delivery attached to IDs", async (t) => {
	const f = await fixture(t), writer = f.runtime(), first = f.runtime(), second = f.runtime();
	let work = f.state().works[f.a];
	work = (await first.controlWork(workToken(work), { profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } })).value;
	await f.storage.draftRoute(work.id, { basis: "Understand the first task", goals: ["Explain the boundary"], targets: [], tasks: [{ taskId: "1", focus: "learn", targets: [] }] });
	work = (await first.settleRoute(workToken(f.state().works[work.id]), { status: "accepted", focus: { "1": "learn" } })).value;
	await f.storage.saveLocal(scope(f.storage, work.id), richEvidence(work));
	const plan = f.state().plans[f.planId];
	await f.storage.appendPlan(freezeAppend(f.state(), f.planId, plan.revision, { tasks: [{ name: "A later draft", questions: [{ q: "Which result?", options: ["A", "B"] }] }] }));
	await f.begin(f.a); await f.begin(f.b);
	const before = f.state(), savedWorks = structuredClone(before.works), savedTasks = structuredClone(before.plans[f.planId].tasks);
	const running = f.capture(first, f.a), queued = f.capture(second, f.b), learning = f.capture(first, f.a, "teach");
	const writerBinding = writer.capture({ owner: { kind: "plan", planId: f.planId }, operation: "plan-draft" });
	const a = new AbortController(), b = new AbortController(), p = new AbortController();
	const remove = [first.register(running, a, () => true), second.register(queued, b, () => true), writer.register(writerBinding, p, () => true)];
	try {
		const moved = (await f.storage.reorderPlan(planToken(before.plans[f.planId]), ["2", "1"])).value;
		first.cancelLinkedWork(f.planId);
		assert.equal(a.signal.aborted, true); assert.equal(b.signal.aborted, false); assert.equal(p.signal.aborted, false);
		assert.deepEqual(moved.tasks, [savedTasks[1], savedTasks[0]]);
		assert.deepEqual(f.state().works, savedWorks);
		for (const [rt, binding, controller] of [[first, running, a], [second, queued, b]] as const) {
			assert.throws(() => rt.validate(binding, controller), /cancelled|changed|fresh/);
			await assert.rejects(rt.sourceEffect(binding, new AbortController(), async () => { assert.fail("stale request wrote source"); }), /changed|fresh/);
		}
		assert.throws(() => first.validate(learning), /changed|fresh/);
		const refreshed = f.capture(first, f.a, "teach"); first.validate(refreshed);
		assert.equal(refreshed.contextId, learning.contextId);
		assert.deepEqual(f.state().works[work.id].contexts[work.selectedContextId].path, savedWorks[work.id].contexts[work.selectedContextId].path);
	} finally { for (const unregister of remove) unregister(); }
});

test("a shared Plan revision revokes running and queued Work bindings across sessions without stopping its Plan writer", async (t) => {
	const f = await fixture(t), writer = f.runtime(), first = f.runtime(), second = f.runtime();
	await f.begin(f.a); await f.begin(f.b);
	const writing = writer.capture({ owner: { kind: "plan", planId: f.planId }, operation: "plan-draft" });
	const running = f.capture(first, f.a), queued = f.capture(second, f.b), a = new AbortController(), b = new AbortController(), p = new AbortController();
	const unregister = [first.register(running, a, () => true), second.register(queued, b, () => true), writer.register(writing, p, () => true)];
	try {
		const before = f.state().plans[f.planId];
		const changed = (await f.storage.editPlan(planToken(before), { tasks: [{ ...before.tasks[0], text: "Revised shared definition." }] })).value;
		first.cancelLinkedWork(f.planId);
		assert.equal(a.signal.aborted, true); assert.equal(b.signal.aborted, false); assert.equal(p.signal.aborted, false);
		assert.equal(changed.tasks[0].id, before.tasks[0].id); assert.equal(changed.tasks[0].approved, before.tasks[0].approved);
		for (const [rt, binding, controller] of [[first, running, a], [second, queued, b]] as const) {
			assert.throws(() => rt.validate(binding, controller), /cancelled|changed|fresh/);
			await assert.rejects(rt.local(binding, { progress: "handed-back" }), /changed|fresh|cancelled/);
			await assert.rejects(rt.sourceEffect(binding, new AbortController(), async () => { assert.fail("stale source effect executed"); }), /changed|fresh/);
		}
		assert.throws(() => writer.validate(writing), /changed|fresh/, "the Plan writer must refresh its own binding after writing");
		const fresh = f.capture(first, f.a, "progress"); first.validate(fresh);
		const reverted = (await f.storage.editPlan(planToken(changed), { tasks: before.tasks })).value;
		assert.equal(reverted.tasks[0].text, before.tasks[0].text);
		assert.throws(() => first.validate(running), /changed|fresh|cancelled/);
		assert.throws(() => second.validate(queued), /changed|fresh|cancelled/);
		assert.throws(() => first.validate(fresh), /changed|fresh/);
	} finally { for (const remove of unregister) remove(); }
});
