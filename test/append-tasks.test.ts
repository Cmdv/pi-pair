/** One batch-bound coordinator, reached through actual Plan/Work requests and the underlying tool. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { approved } from "../src/core/plans/plan.ts";
import { liveAppend, toolAppend, payload, added, call, KEY, until, textOf, planToken, workToken, deferred, requestDraft } from "./fixtures/append.ts";
import { harness } from "./fixtures/shell.ts";
import { task } from "./workspace-fixtures.ts";

for (const route of ["plan", "chat", "tool"] as const) for (const driver of ["user", "model"] as const) for (const shared of [false, true]) for (const closed of [false, true]) {
	test(`${route}/${driver}/${shared ? "shared" : "single"}/${closed ? "closed" : "open"}: one draft batch changes only the canonical Plan`, async (t) => {
		if (route === "tool") {
			const f = await toolAppend(t, { driver, shared, closed }), before = f.store.inspect()!, captured = structuredClone(f.run.binding), scope = structuredClone(f.run.scope);
			await f.shell.delivered(f.ctx, f.run); const result = await f.execute(); const after = f.store.inspect()!, plan = after.plans[f.planId];
			assert.deepEqual(after.works, before.works); assert.deepEqual(plan.tasks.slice(0, 2), before.plans[f.planId].tasks); assert.equal(plan.goal, before.plans[f.planId].goal);
			assert.equal(plan.tasks.length, 4); assert.ok(plan.tasks.slice(2).every((task) => !approved(task))); assert.equal(plan.closed, false); assert.equal(plan.revision, before.plans[f.planId].revision + 1);
			assert.deepEqual(f.run.binding, captured); assert.deepEqual(f.run.scope, scope); assert.equal(f.run.open, false); assert.equal(result.terminate, true);
			assert.equal(f.confirmations.length, 1); assert.equal(f.confirmations[0].options[0], "Cancel additions");
			assert.match(f.confirmations[0].title, shared ? /Finished sibling.*Finished/ : /Visible immediately to 1 linked Work/);
			assert.doesNotMatch(f.confirmations[0].title, /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|\bclosed\b/);
			assert.match(f.confirmations[0].title, closed ? /reopens only the finished Plan/ : /No Work starts/);
			await assert.rejects(f.execute(payload(), "repeat"), /changed|ended|unused|fresh|cancelled/i); assert.equal(f.store.inspect()!.plans[f.planId].tasks.length, 4);
		} else {
			const e = await liveAppend(t, { driver, shared, closed }), { h } = e, before = h.snapshot(), running = e.begin(route);
			{ const impact = await e.confirm(); assert.match(impact, shared ? /Finished sibling/ : /Visible immediately to 1 linked Work/); assert.match(impact, /No Work starts/); }
			await running; await h.turn(); assert.equal(h.result("append")?.isError, false, textOf(h.result("append")));
			const plan = h.snapshot().plans[h.planId]; assert.deepEqual(h.snapshot().works, before.works); assert.deepEqual(plan.tasks.slice(0, 2), before.plans[h.planId].tasks); assert.equal(plan.goal, before.plans[h.planId].goal);
			assert.deepEqual(plan.tasks.slice(2).map((x) => x.id), ["3", "4"]); assert.ok(plan.tasks.slice(2).every((task) => !approved(task))); assert.equal(plan.closed, false); assert.equal(plan.revision, before.plans[h.planId].revision + 1);
			assert.equal(e.confirmations(), 1); assert.ok(h.state.tools.some((tools) => tools.includes("pair_add_tasks") && !tools.includes("pair_plan_write") && !tools.includes("write")));
			assert.match(h.state.contracts[0], /explicit|proposed batch|Submit the/); assert.deepEqual(h.errors, []);
		}
	});
}

for (const denial of ["deny", "cancel", "abort"] as const) test(`${denial} ends consent, so automatic alternate tools cannot save or ask again`, async (t) => {
	const e = await liveAppend(t), { h } = e, before = h.snapshot();
	const running = e.begin("chat", [[call("append", "pair_add_tasks", payload())], [call("retry", "pair_add_tasks", payload()), call("rewrite", "pair_plan_write", { kind: "tasks", names: ["Bypass"] }), call("source", "write", { path: "a.txt", content: "no\n" })], []]);
	await until(() => h.text().includes("? questions"));
	if (denial === "deny") await e.confirm(false);
	else if (denial === "cancel") { h.key("?"); h.key(KEY.esc); assert.deepEqual(h.snapshot(), before); }
	else await h.session.abort();
	await running; await h.turn(); assert.deepEqual(h.snapshot(), before); assert.equal(h.read("a.txt"), "before\n");
	for (const id of ["retry", "rewrite", "source"]) if (h.result(id)) assert.equal(h.result(id).isError, true);
	assert.ok(!h.text().includes("? questions")); assert.deepEqual(h.errors, []);
	// A genuinely new explicit request is not an automatic retry of the refused operation.
	if (denial === "deny") { const next = e.begin("chat"); await e.confirm(); await next; await h.turn(); assert.equal(h.result("append")?.isError, true, "old result remains independently addressable"); assert.equal(h.plan().tasks.length, 4); }
});

for (const change of ["add-link", "remove-link", "replace-link", "plan-revision", "close-reopen", "origin-context", "path", "profile", "owner"] as const) test(`confirmation cannot be reused after ${change}`, async (t) => {
	const e = await liveAppend(t), { h } = e, original = h.plan(), running = e.begin("chat"); await until(() => h.text().includes("? questions"));
	if (change === "owner") { await h.session.prompt("/pair:stop"); await running; await h.turn(); assert.deepEqual(h.plan().tasks, original.tasks); return; }
	await h.edit(async (s) => {
		let state = s.inspect()!, plan = state.plans[h.planId], a = state.works[h.workId], b = Object.values(state.works).find((x) => x.id !== a.id)!;
		if (change === "add-link") await s.createWork({ title: "New link", plan: planToken(plan) });
		if (change === "remove-link" || change === "replace-link") { await s.deleteWork(workToken(b)); if (change === "replace-link") await s.createWork({ title: "Replacement", plan: planToken(s.inspect()!.plans[h.planId]) }); }
		if (change === "plan-revision") await s.editPlan(planToken(plan), { title: "Renamed during confirmation" });
		if (change === "close-reopen") { await s.setPlanClosed(planToken(plan), true); await s.setPlanClosed(planToken(s.inspect()!.plans[h.planId]), false); }
		if (change === "origin-context") await s.selectTask(workToken(a), planToken(plan), "1");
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
	const e = await liveAppend(t, { editor: true, bufferState: false, shared: false }), before = e.h.snapshot(); const running = e.begin("chat"); await e.confirm(); await running; await e.h.turn(); assert.equal(e.h.result("append")?.isError, true); assert.match(textOf(e.h.result("append")), /Unsaved file changes cannot be checked/); assert.deepEqual(e.h.snapshot(), before);
});
for (const malformed of [{ tasks: [] }, { tasks: [{ ...added, id: "1" }] }, { tasks: [added], goal: "Replace" }, { tasks: [{ ...added, name: " " }] }, { tasks: [{ name: "Question", questions: [{ q: " " }] }] }, { tasks: [{ name: "Question", questions: [{ q: "Pick", options: [" "] }] }] }]) test(`malformed draft batch ends the operation before confirmation: ${JSON.stringify(malformed).slice(0, 65)}`, async (t) => {
	const e = await liveAppend(t), { h } = e, before = h.snapshot(); await e.begin("chat", [[call("bad", "pair_add_tasks", malformed)], [call("automatic", "pair_add_tasks", payload())], []]); await h.turn();
	assert.equal(h.result("bad")?.isError, true); assert.ok(!h.text().includes("? questions")); assert.deepEqual(h.snapshot(), before); if (h.result("automatic")) assert.equal(h.result("automatic").isError, true); assert.deepEqual(h.errors, []);
});

test("ordinary Work, teaching and native Chat cannot infer append authority from the visible Plan", async (t) => {
	const h = await harness(t), before = h.plan();
	for (const message of ["Explain adding a task", "If we add tasks later, what changes?", "Implement the current task", "'Add a task' is a quotation"]) { await h.say(message, [call(message, "pair_add_tasks", { tasks: [added] })], []); assert.equal(h.result(message)?.isError, true); }
	h.key("π"); await h.say("Add tasks to whatever Plan is visible", [call("native", "pair_add_tasks", { tasks: [added] })], []); assert.equal(h.result("native")?.isError, true); assert.deepEqual(h.plan(), before); assert.deepEqual(h.errors, []);
});

test("another Plan browses passively; only an explicit new session replaces the Work", async (t) => {
	const e = await liveAppend(t), { h } = e;
	const target = await h.edit(async (s) => {
		const plan = (await s.createPlan({ title: "Separate Plan", goal: "An independent target", tasks: [task()] })).value;
		for (const title of ["Target first", "Target second"]) await s.createWork({ title, plan: planToken(s.inspect()!.plans[plan.id]) });
		return plan.id;
	});
	const first = h.session.sessionManager.getSessionId(), work = h.snapshot().works[h.workId];
	h.key("p"); h.key(KEY.esc); h.click("Separate Plan", true); await h.turn();
	assert.equal(h.session.sessionManager.getSessionId(), first); assert.equal(h.state.contracts.length, 0);
	await h.command(`/pair:start --session ${JSON.stringify({ id: target, start: true })}`);
	await until(() => h.session.sessionManager.getSessionId() !== first, "the explicitly requested Plan session");
	await until(() => /Separate Plan\s+Plan/.test(h.text()), "the Plan's page");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.snapshot().works[h.workId], work);
	assert.equal(h.snapshot().plans[target].tasks.length, 1); assert.deepEqual(h.errors, []);
});

test("closed unused Plan Add task asks before reopening only the Plan; cancellation saves nothing", async (t) => {
	const h = await harness(t, { place: "plan" }); await h.edit((s) => s.setPlanClosed(planToken(h.snapshot().plans[h.planId]), true));
	const before = h.snapshot(); h.click("New task", true);
	h.state.script = [[call("declined", "pair_add_tasks", { tasks: [{ name: "Later" }] })], []]; requestDraft(h, "Later", "Request a later draft");
	await until(() => h.text().includes("? questions"), "closed Plan disclosure"); h.key("?"); const detail = h.text().split("\n").map((line) => line.split("│")[2]?.trim()).filter(Boolean).join(" ");
	assert.match(detail, /No linked Work is affected/); assert.match(detail, /This reopens only the finished Plan; no Work reopens/);
	h.key(KEY.right); h.key(KEY.enter); h.key(KEY.enter); await h.turn(); assert.equal(h.result("declined")?.isError, true); assert.deepEqual(h.snapshot(), before);
	h.click("New task", true); h.state.script = [[call("saved", "pair_add_tasks", { tasks: [{ name: "Later" }] })], []]; requestDraft(h, "Later", "Request a later draft");
	await until(() => h.text().includes("? questions"), "fresh closed Plan disclosure"); h.key("?"); h.key(KEY.right); h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); await h.turn();
	assert.ok(h.result("saved")); assert.notEqual(h.result("saved")?.isError, true); assert.equal(h.plan().tasks.length, 3); assert.notEqual(h.plan().closed, true); assert.equal(!!approved(h.plan().tasks[2]), false); assert.deepEqual(h.snapshot().works, {}); assert.deepEqual(h.errors, []);
});

test("used Plan owner adds a draft and Accepts it without changing the linked Work", async (t) => {
	const h = await harness(t, { place: "plan" }); await h.edit((s) => s.createWork({ title: "Linked", plan: planToken(s.inspect()!.plans[h.planId]) }));
	const before = h.snapshot(), earlier = before.plans[h.planId].tasks; h.click("New task", true);
	h.state.script = [[call("used-draft", "pair_add_tasks", { tasks: [added] })], []]; requestDraft(h, added.name, "Add the third outcome");
	await until(() => h.text().includes("? questions"), "one linked Work disclosure"); h.key("?"); assert.match(h.text(), /“Linked”/); h.key(KEY.right); h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); await h.turn();
	assert.notEqual(h.result("used-draft")?.isError, true); assert.deepEqual(h.plan().tasks.slice(0, 2), earlier); assert.equal(!!approved(h.plan().tasks[2]), false); assert.deepEqual(h.snapshot().works, before.works);
	h.click("3  Third", true); const calls = h.state.contracts.length; h.key("a"); await until(() => approved(h.plan().tasks[2]), "shared draft accepted");
	assert.equal(h.state.contracts.length, calls); assert.deepEqual(h.snapshot().works, before.works); assert.deepEqual(h.errors, []);
});

test("unused Plan Add task saves questions, waits for brief and Accept, then permits new Work", async (t) => {
	const h = await harness(t, { place: "plan" }), before = h.plan(); await h.say("Add approved tasks directly", [call("not-used", "pair_add_tasks", { tasks: [added] })], []); assert.equal(h.result("not-used")?.isError, true); assert.deepEqual(h.plan(), before);
	h.click("New task", true); h.state.script = [[call("draft", "pair_add_tasks", { tasks: [{ name: "Third", questions: [{ q: "Which outcome?", options: ["One", "Two"] }] }] })], []]; requestDraft(h, "Third", "Add a third draft"); await h.turn();
	assert.equal(h.result("draft")?.isError, false); assert.equal(approved(h.plan().tasks[2]), false); assert.equal(h.plan().tasks[2].questions.length, 1); assert.deepEqual(h.plan().tasks.slice(0, 2), before.tasks);
	assert.equal(h.snapshot().works && Object.keys(h.snapshot().works).length, 0); assert.doesNotMatch(h.text(), /Start work/);
	h.click("3  Third", true); h.state.script = [[]]; h.key("?"); h.click("One"); await until(() => h.plan().tasks[2].questions[0].answer === "One", "recorded draft answer"); h.click("Submit answers", true); await h.turn();
	await h.say("Prepare this draft", [call("prepared", "pair_plan_write", { kind: "task", id: "3", text: "Third outcome is visible.", brief: "Done when: third outcome works. Start from: a.txt. Checks: test the outcome." })], []);
	assert.equal(h.result("prepared")?.isError, false); assert.equal(approved(h.plan().tasks[2]), false); const count = h.state.contracts.length;
	h.key("a"); await until(() => approved(h.plan().tasks[2]), "draft accepted"); assert.equal(h.state.contracts.length, count); assert.deepEqual(h.snapshot().works, {});
	h.key(KEY.esc); assert.match(h.text(), /Start work/); assert.deepEqual(h.errors, []);
});
