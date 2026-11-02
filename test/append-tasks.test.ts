/** One batch-bound coordinator, reached through actual Plan/Work requests and the underlying tool. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { approved } from "../src/core/plan.ts";
import { liveAppend, toolAppend, payload, added, call, KEY, until, textOf, planToken, workToken, deferred } from "./fixtures/append.ts";
import { harness } from "./fixtures/shell.ts";
import { task } from "./workspace-fixtures.ts";

for (const route of ["plan", "chat", "tool"] as const) for (const driver of ["user", "model"] as const) for (const shared of [false, true]) for (const closed of [false, true]) {
	test(`${route}/${driver}/${shared ? "shared" : "single"}/${closed ? "closed" : "open"}: one finalized batch changes only the canonical Plan`, async (t) => {
		if (route === "tool") {
			const f = await toolAppend(t, { driver, shared, closed }), before = f.store.inspect()!, captured = structuredClone(f.run.binding), scope = structuredClone(f.run.scope);
			await f.shell.delivered(f.ctx, f.run); const result = await f.execute(); const after = f.store.inspect()!, plan = after.plans[f.planId];
			assert.deepEqual(after.works, before.works); assert.deepEqual(plan.tasks.slice(0, 2), before.plans[f.planId].tasks); assert.equal(plan.goal, before.plans[f.planId].goal);
			assert.equal(plan.tasks.length, 4); assert.ok(plan.tasks.slice(2).every(approved)); assert.equal(plan.closed, false); assert.equal(plan.revision, before.plans[f.planId].revision + 1);
			assert.deepEqual(f.run.binding, captured); assert.deepEqual(f.run.scope, scope); assert.equal(f.run.open, false); assert.equal(result.terminate, true);
			assert.equal(f.confirmations.length, shared ? 1 : 0); if (shared) { assert.equal(f.confirmations[0].options[0], "Cancel additions"); assert.match(f.confirmations[0].title, /Finished sibling.*finished/); }
			else assert.match(f.notices.join("\n"), /Visible to 1 linked Work/);
			assert.match([...f.notices, ...f.confirmations.map((x) => x.title)].join("\n"), closed ? /reopens only the closed Plan/ : /No Work starts/);
			await assert.rejects(f.execute(payload(), "repeat"), /changed|ended|unused|fresh|cancelled/i); assert.equal(f.store.inspect()!.plans[f.planId].tasks.length, 4);
		} else {
			const e = await liveAppend(t, { driver, shared, closed }), { h } = e, before = h.snapshot(), running = e.begin(route);
			if (shared) { const impact = await e.confirm(); assert.match(impact, /Finished sibling/); assert.match(impact, /finished/); assert.match(impact, /no work|No Work/); }
			await running; await h.turn(); assert.equal(h.result("append")?.isError, false, textOf(h.result("append")));
			const plan = h.snapshot().plans[h.planId]; assert.deepEqual(h.snapshot().works, before.works); assert.deepEqual(plan.tasks.slice(0, 2), before.plans[h.planId].tasks); assert.equal(plan.goal, before.plans[h.planId].goal);
			assert.deepEqual(plan.tasks.slice(2).map((x) => x.id), ["3", "4"]); assert.ok(plan.tasks.slice(2).every(approved)); assert.equal(plan.closed, false); assert.equal(plan.revision, before.plans[h.planId].revision + 1);
			assert.equal(e.confirmations(), shared ? 1 : 0); assert.ok(h.state.tools.some((tools) => tools.includes("pair_add_tasks") && !tools.includes("pair_plan_write") && !tools.includes("write")));
			assert.match(h.state.contracts[0], /single|entire finalized batch|Submit the entire/); assert.deepEqual(h.errors, []);
		}
	});
}

for (const denial of ["deny", "cancel", "abort"] as const) test(`${denial} ends consent, so automatic alternate tools cannot save or ask again`, async (t) => {
	const e = await liveAppend(t), { h } = e, before = h.snapshot();
	const running = e.begin("chat", [[call("append", "pair_add_tasks", payload())], [call("retry", "pair_add_tasks", payload()), call("rewrite", "pair_plan_write", { kind: "tasks", names: ["Bypass"] }), call("source", "write", { path: "a.txt", content: "no\n" })], []]);
	await until(() => h.text().includes("? questions"));
	if (denial === "deny") await e.confirm(false);
	else if (denial === "cancel") { h.key("?"); h.key(KEY.esc); }
	else await h.session.abort();
	await running; await h.turn(); assert.deepEqual(h.snapshot(), before); assert.equal(h.read("a.txt"), "before\n");
	for (const id of ["retry", "rewrite", "source"]) if (h.result(id)) assert.equal(h.result(id).isError, true);
	assert.ok(!h.text().includes("? questions")); assert.deepEqual(h.errors, []);
	// A genuinely new explicit request is not an automatic retry of the refused operation.
	if (denial === "deny") { const next = e.begin("chat"); await e.confirm(); await next; await h.turn(); assert.equal(h.result("append")?.isError, true, "old result remains independently addressable"); assert.equal(h.plan().tasks.length, 4); }
});

for (const change of ["add-link", "remove-link", "replace-link", "plan-revision", "close-reopen", "origin-context", "origin-detach", "path", "profile", "owner"] as const) test(`confirmation cannot be reused after ${change}`, async (t) => {
	const e = await liveAppend(t), { h } = e, original = h.plan(), running = e.begin("chat"); await until(() => h.text().includes("? questions"));
	if (change === "owner") { await h.session.prompt("/pair:stop"); await running; await h.turn(); assert.deepEqual(h.plan().tasks, original.tasks); return; }
	await h.edit(async (s) => {
		let state = s.inspect()!, plan = state.plans[h.planId], a = state.works[h.workId], b = Object.values(state.works).find((x) => x.id !== a.id)!;
		if (change === "add-link") await s.createWork({ title: "New link", plan: planToken(plan) });
		if (change === "remove-link" || change === "replace-link") { await s.deleteWork(workToken(b)); if (change === "replace-link") await s.createWork({ title: "Replacement", plan: planToken(s.inspect()!.plans[h.planId]) }); }
		if (change === "plan-revision") await s.editPlan(planToken(plan), { title: "Renamed during confirmation" });
		if (change === "close-reopen") { await s.setPlanClosed(planToken(plan), true); await s.setPlanClosed(planToken(s.inspect()!.plans[h.planId]), false); }
		if (change === "origin-context") await s.selectTask(workToken(a), planToken(plan), "1");
		if (change === "origin-detach") await s.detachWork(workToken(a), planToken(plan));
		if (change === "profile") await s.updateWork(workToken(a), { profile: { ...a.profile, help: "solution" } });
		if (change === "path") { const path = structuredClone(a.contexts[a.selectedContextId].path!); path.revision++; path.steps.push({ id: "later", title: "Later", expectation: "answer" }); await s.saveLocal({ workId: a.id, authorityEpoch: a.authorityEpoch, contextId: a.selectedContextId, plan: planToken(plan), path: { id: path.id, revision: path.revision - 1 } }, { path }); }
	});
	const changed = h.snapshot(); await e.confirm(); await running; await h.turn(); assert.equal(h.result("append")?.isError, true); assert.deepEqual(h.snapshot(), changed); assert.deepEqual(h.plan().tasks, original.tasks); assert.deepEqual(h.errors, []);
});

for (const change of ["dirty", "cancel", "disconnect", "link", "revision", "owner"] as const) test(`saved-buffer wait rechecks ${change} after affirmative consent without holding the workspace queue`, async (t) => {
	const e = await liveAppend(t, { editor: true }), { h } = e, original = h.plan(), entered = deferred(), release = deferred(); t.after(release.resolve); let held = false;
	h.state.bridgeGate = async (method) => { if (method === "buffer_state" && !held) { held = true; entered.resolve(); await release.promise; } };
	const running = e.begin("chat"); await e.confirm(); await entered.promise;
	if (change === "dirty") h.state.dirty = true;
	if (change === "link" || change === "revision") await h.edit(async (s) => { if (change === "link") await s.createWork({ title: "While editor waits", plan: planToken(s.inspect()!.plans[h.planId]) }); else await s.editPlan(planToken(s.inspect()!.plans[h.planId]), { title: "Changed during editor wait" }); });
	if (change === "disconnect") h.disconnect();
	const stopping = change === "cancel" ? h.session.abort() : change === "owner" ? h.session.prompt("/pair:stop") : undefined;
	release.resolve(); await stopping; await running; await h.turn(); assert.deepEqual(h.plan().tasks, original.tasks); if (h.result("append")) assert.equal(h.result("append").isError, true); assert.deepEqual(h.errors, []);
});

test("missing editor capability never becomes an editor-free append", async (t) => {
	const e = await liveAppend(t, { editor: true, bufferState: false, shared: false }), before = e.h.snapshot(); await e.begin("chat"); await e.h.turn(); assert.equal(e.h.result("append")?.isError, true); assert.match(textOf(e.h.result("append")), /cannot report unsaved/); assert.deepEqual(e.h.snapshot(), before);
});
for (const malformed of [{ tasks: [] }, { tasks: [{ ...added, id: "1" }] }, { tasks: [added], goal: "Replace" }, { tasks: [{ ...added, brief: " " }] }, { tasks: [added, { ...added, text: " " }] }, { tasks: [{ ...added, brief: "Incomplete" }] }]) test(`malformed finalized batch ends the operation before confirmation: ${JSON.stringify(malformed).slice(0, 65)}`, async (t) => {
	const e = await liveAppend(t), { h } = e, before = h.snapshot(); await e.begin("chat", [[call("bad", "pair_add_tasks", malformed)], [call("automatic", "pair_add_tasks", payload())], []]); await h.turn();
	assert.equal(h.result("bad")?.isError, true); assert.ok(!h.text().includes("? questions")); assert.deepEqual(h.snapshot(), before); if (h.result("automatic")) assert.equal(h.result("automatic").isError, true); assert.deepEqual(h.errors, []);
});

test("ordinary Work, teaching and native Chat cannot infer append authority from the visible Plan", async (t) => {
	const h = await harness(t), before = h.plan();
	for (const message of ["Explain adding a task", "If we add tasks later, what changes?", "Implement the current task", "'Add a task' is a quotation"]) { await h.say(message, [call(message, "pair_add_tasks", { tasks: [added] })], []); assert.equal(h.result(message)?.isError, true); }
	h.key("c"); await h.say("Add tasks to whatever Plan is visible", [call("native", "pair_add_tasks", { tasks: [added] })], []); assert.equal(h.result("native")?.isError, true); assert.deepEqual(h.plan(), before); assert.deepEqual(h.errors, []);
});

for (const wait of ["preparation", "confirmation"] as const) test(`a browsed Plan cannot borrow a changed origin Work during ${wait}`, async (t) => {
	const e = await liveAppend(t), { h } = e;
	const target = await h.edit(async (s) => {
		const plan = (await s.createPlan({ title: "Separate Plan", goal: "An independent target", tasks: [task()] })).value;
		for (const title of ["Target first", "Target second"]) await s.createWork({ title, plan: planToken(s.inspect()!.plans[plan.id]) });
		return plan.id;
	});
	h.key("p"); h.key(KEY.esc); h.click("Separate Plan", true); h.click("Add task");
	if (wait === "preparation") {
		await h.edit((s) => s.selectTask(workToken(s.inspect()!.works[h.workId]), planToken(s.inspect()!.plans[h.planId]), "1"));
		const changed = h.snapshot(); await h.session.prompt("Add the finalized outcomes"); await h.turn();
		assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.snapshot(), changed); assert.match(h.text(), /captured Work\/context authority changed/);
	} else {
		h.state.script = [[call("append", "pair_add_tasks", payload())]];
		const running = h.session.prompt("Add the finalized outcomes"); await until(() => h.text().includes("? questions"));
		await h.edit((s) => s.detachWork(workToken(s.inspect()!.works[h.workId]), planToken(s.inspect()!.plans[h.planId])));
		const changed = h.snapshot(); await e.confirm(); await running; await h.turn(); assert.equal(h.result("append")?.isError, true); assert.deepEqual(h.snapshot(), changed);
	}
	assert.equal(h.snapshot().plans[target].tasks.length, 1); assert.deepEqual(h.errors, []);
});

test("unused Plan keeps normal drafting and approval, never the used-Plan append exception", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }), before = h.plan(); await h.say("Add approved tasks directly", [call("not-used", "pair_add_tasks", { tasks: [added] })], []); assert.equal(h.result("not-used")?.isError, true); assert.deepEqual(h.plan(), before);
	h.click("Add task"); h.state.script = [[call("draft", "pair_plan_write", { kind: "tasks", names: ["Third"] })], []]; await h.session.prompt("Add a third draft"); await h.turn(); assert.equal(h.result("draft")?.isError, false); assert.equal(approved(h.plan().tasks[2]), false); assert.deepEqual(h.plan().tasks.slice(0, 2), before.tasks); assert.deepEqual(h.errors, []);
});
