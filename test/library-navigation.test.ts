/** Home owns collections; tabs retain passive Plan/Work workspaces. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { entries } from "../src/app/workspace.ts";
import { learningBadge, matching } from "../src/view/components/library.ts";
import { navigation, KEY, call } from "./fixtures/navigation.ts";
import { harness } from "./fixtures/shell.ts";

const selected = (text: string, title: string) => assert.ok(text.split("\n").some((line) => line.includes("▌") && line.includes(title)), `Missing selected ${title}:\n${text}`);

test("Home owns project choice and filtering; empty Plan/Work tabs do not open list pages", async (t) => {
	const h = await harness(t, { seed: false });
	assert.doesNotMatch(h.text(), /Choose project/);
	for (const key of ["p", "w"]) { h.key(key); assert.match(h.text().split("\n")[0], /\[Home\]/); assert.doesNotMatch(h.text(), /Status:|Learning:.*Any/); }
	h.key("f"); h.key("z"); assert.match(h.text(), /Filter \(f\)/); assert.match(h.text(), /z/); assert.match(h.text(), /New plan.*Start work.*Leave Pair/); h.key(KEY.esc);
	h.click("Start work"); assert.match(h.text(), /New work/); h.key(KEY.esc);
	assert.deepEqual(h.errors, []); assert.equal(h.state.contracts.length, 0);
});

test("w offers linked Works only until a Work is chosen, open newest first and finished last", async (t) => {
	const h = await harness(t, { place: "plan" });
	h.key("w"); assert.match(h.text(), /Start work.*make a Work/);
	const works = await h.edit(async (s) => {
		const make = async (title: string) => (await s.createWork({ title, plan: { planId: h.planId, revision: h.plan().revision } })).value;
		const first = await make("First build"), second = await make("Second build"), last = await make("Finished build");
		await s.updateWork({ workId: last.id, revision: last.revision }, { status: "finished" }); return [first, second, last];
	});
	const before = h.snapshot(), native = h.session.sessionFile;
	h.key("w"); const text = h.text(); assert.match(text, /First build/);
	const order = entries(h.cwd).filter((item) => works.some((work) => work.id === item.id)).sort((a, b) => Number(!a.open) - Number(!b.open) || b.changed.localeCompare(a.changed));
	assert.ok(text.indexOf(order[0].title) < text.indexOf(order[1].title)); assert.ok(text.indexOf(order[1].title) < text.indexOf("Finished build"));
	assert.match(text, /Build.*open/); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), new RegExp(order[0].title)); h.key("p"); h.key("w");
	assert.doesNotMatch(h.text(), /Works in this Plan/); assert.match(h.text(), new RegExp(order[0].title));
	assert.equal(h.session.sessionFile, native); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("w opens the only linked Work without adopting it", async (t) => {
	const h = await harness(t, { place: "plan" }), work = (await h.edit((s) => s.createWork({ title: "Only Work", plan: { planId: h.planId, revision: h.plan().revision } }))).value;
	const before = h.snapshot(), file = h.session.sessionFile; h.key("w"); await h.turn();
	assert.match(h.text(), /Only Work/); assert.doesNotMatch(h.text(), /Which Pi session|Works in this Plan/);
	assert.equal(h.session.sessionFile, file); assert.deepEqual(h.snapshot(), before); assert.equal(h.snapshot().works[work.id].selectedContextId, work.selectedContextId); assert.equal(h.state.contracts.length, 0);
});

test("chosen tabs retain their item and task when another Plan is opened", async (t) => {
	const e = await navigation(t), { h } = e;
	await h.pick("2  Second"); h.key("]"); h.key("p"); assert.match(h.text(), /Shimmer plugin/);
	e.list("plan"); e.search("Unused plan"); h.key(KEY.enter); assert.match(h.text(), /Unused plan/);
	h.key("w"); assert.match(h.text(), /Sketch alpha/); assert.match(h.text(), /Task 2 · Second/);
	h.key("p"); assert.match(h.text(), /Unused plan/); assert.equal(h.record().contexts[h.record().selectedContextId].binding.kind, "plan-task");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Home derives current badges, canonical totals and all-status links from stable identities", async (t) => {
	const e = await navigation(t), { h } = e, all = entries(h.cwd), plan = e.entry(h.planId);
	assert.equal(plan.taskTotal, 2); assert.equal(plan.acceptedTotal, 2); assert.equal(plan.linkedCount, 3);
	assert.equal(learningBadge(e.entry(e.beta)), "Learning"); assert.equal(learningBadge(e.entry(e.solo)), "Learning"); assert.equal(learningBadge(e.entry(e.study)), "Learning off");
	assert.equal(all.filter((item) => item.kind === "plan").length, 2); assert.equal(all.filter((item) => item.kind === "work").length, 5);
	e.list("work"); assert.match(h.text(), /Sketch alpha[^\n]*Current/); assert.match(h.text(), /Study Work/); assert.doesNotMatch(h.text(), /Status:|\bpaused\b/);
	e.search("Sketch beta"); assert.match(h.text(), /Shimmer plugin/); assert.match(h.text(), /Sketch beta[^\n]*Learning/);
	h.click("Sketch beta", true); assert.match(h.text(), /from Plan Shimmer plugin/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("renames update Home relationships and finished search without redirecting identities", async (t) => {
	const e = await navigation(t), { h } = e, before = h.snapshot().works[e.beta];
	await h.edit(async (s) => { await s.editPlan({ planId: h.planId, revision: h.plan().revision }, { title: "Renamed canonical" }); await s.updateWork({ workId: e.beta, revision: before.revision }, { title: "Sketch aardvark" }); });
	assert.equal(matching(entries(h.cwd), "Sketch aardvark")[0].id, e.beta); assert.equal(matching(entries(h.cwd), "Shimmer").length, 0);
	assert.equal(matching(entries(h.cwd), "Renamed canonical").filter((item) => item.kind === "work").length, 3);
	e.list("work"); e.search("Sketch aardvark"); selected(h.text(), "Sketch aardvark"); const file = h.session.sessionFile;
	h.key(KEY.enter); await h.turn(); assert.match(h.text(), /Sketch aardvark/); assert.equal(h.session.sessionFile, file);
	assert.equal(h.snapshot().works[e.beta].selectedContextId, before.selectedContextId); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("a first linked Work does not change its Plan's own activity date", async (t) => {
	const h = await harness(t, { place: "plan" }), before = entries(h.cwd).find((item) => item.id === h.planId)!.changed;
	await h.edit((s) => s.createWork({ title: "Hidden build", plan: { planId: h.planId, revision: h.plan().revision } }));
	assert.equal(entries(h.cwd).find((item) => item.id === h.planId)!.changed, before);
	assert.deepEqual(h.errors, []);
});

test("Home reports each Work's completion separately from accepted Plan tasks", async (t) => {
	const e = await navigation(t), { h } = e;
	await h.edit((s) => s.setWorkTaskDone({ workId: h.workId, revision: h.record().revision }, "1", true));
	assert.equal(e.entry(h.planId).acceptedTotal, 2); assert.equal(e.entry(h.workId).doneTotal, 1); assert.equal(e.entry(e.beta).doneTotal, 0);
	e.list("work");
	assert.match(h.text(), /Shimmer plugin[^\n]*all 2 accepted/);
	assert.match(h.text(), /Sketch alpha[^\n]*1\/2 done/); assert.match(h.text(), /Sketch beta[^\n]*0\/2 done/);
	assert.deepEqual(h.errors, []);
});

test("Home tree arrows clamp within a Plan, and its real filter edits at the cursor", async (t) => {
	const e = await navigation(t), { h } = e; e.list("plan"); e.search("Shimmer");
	// Search only actual names/goals/tasks: the Plan matches, but its children do not.
	selected(h.text(), "Shimmer plugin"); h.key(KEY.esc);
	h.click("Shimmer plugin"); h.key("h"); selected(h.text(), "Shimmer plugin");
	h.key(KEY.right); const child = h.text().split("\n").find((line) => line.includes("▌") && /Sketch|Finished work/.test(line)); assert.ok(child);
	for (let i = 0; i < 8; i++) h.key(KEY.down);
	const last = h.text().split("\n").find((line) => line.includes("▌")); h.key(KEY.down); assert.equal(h.text().split("\n").find((line) => line.includes("▌")), last);
	h.key(KEY.left); selected(h.text(), "Shimmer plugin");
	h.key("f"); for (const ch of "Sketch bet") h.key(ch); h.key(KEY.left); h.key("a"); h.key(KEY.enter);
	assert.match(h.text(), /No matches/);
	h.key("f"); h.key(KEY.esc); h.key("f"); for (const ch of "Sketch bet") h.key(ch); h.key("a"); h.key(KEY.enter); selected(h.text(), "Sketch beta");
	h.key("v"); assert.match(h.text(), /✓ Plans/); assert.match(h.text(), /✓ Without a plan/); h.key(KEY.enter); h.key(KEY.esc);
	assert.doesNotMatch(h.text(), /Shimmer plugin|└[^\n]*Sketch beta/);
	h.key(KEY.left); h.key(KEY.enter); h.key(KEY.esc); assert.match(h.text(), /Search…/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Home Manage changes a captured Work without adopting it; s starts Work from the selected Plan", async (t) => {
	const e = await navigation(t), { h } = e, owner = h.workId, file = h.session.sessionFile;
	e.list("work"); e.search("Study Work"); h.key("m"); assert.match(h.text(), /Manage Work/); assert.doesNotMatch(h.text(), /\bLeave\b(?! Pair)/);
	h.key(KEY.enter); await h.turn(); assert.equal(h.snapshot().works[e.study].status, "finished");
	assert.equal(h.session.sessionFile, file); assert.equal(h.record().id, owner);
	h.key("m"); assert.match(h.text(), /Reopen/); h.key(KEY.enter); await h.turn(); assert.equal(h.snapshot().works[e.study].status, "open");
	e.search("Shimmer"); h.key("s"); assert.match(h.text(), /New work/); assert.match(h.text(), /Shimmer plugin/); h.key(KEY.esc);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Home Leave Pair is immediate while idle and asks only while Pi is working", async (t) => {
	const idle = await harness(t); idle.key("h"); idle.key("l"); await idle.turn();
	assert.equal(idle.shown(), false); assert.ok(idle.notices.some((text) => text.includes("/pair:start")));
	const h = await harness(t), hold = h.block("abort"); h.state.script = [hold.step]; const running = h.session.prompt("Keep working"); await hold.entered;
	try {
		h.key("h"); h.key("l"); assert.match(h.text(), /Pi is still working\. Leave Pair and stop it\?/);
		h.key(KEY.esc); assert.equal(h.session.isStreaming, true);
		h.key("l"); h.key(KEY.enter); await running; await h.turn(); assert.equal(h.shown(), false); assert.equal(h.session.isStreaming, false);
	} finally { hold.release(); await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("Home Manage Plan names unaccepted tasks before finishing without adopting it", async (t) => {
	const h = await harness(t), task = structuredClone(h.plan().tasks[0]); delete task.approved; let id = "";
	await h.edit(async (s) => { id = (await s.createPlan({ title: "Needs acceptance", goal: "Review the saved draft", tasks: [task] })).value.id; });
	h.key("h"); h.key("f"); h.key("Needs acceptance"); h.key(KEY.enter); h.key("m");
	assert.match(h.text(), /Finish…/); assert.doesNotMatch(h.text(), /Leave\s+Finish/);
	h.key(KEY.enter); assert.match(h.text(), /First has not been accepted/); assert.equal(h.snapshot().plans[id].closed, false);
	h.key(KEY.enter); await h.turn(); assert.equal(h.snapshot().plans[id].closed, true);
	assert.equal(h.record().status, "open"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Plan task lists linked Works with their own completion and Enter opens one passively", async (t) => {
	const e = await navigation(t), { h } = e;
	await h.edit((s) => s.setWorkTaskDone({ workId: h.workId, revision: h.record().revision }, "1", true));
	e.list("plan"); e.search("Shimmer"); h.key(KEY.enter); const before = h.snapshot(), native = h.session.sessionFile;
	assert.match(h.text(), /Works doing this task/); assert.match(h.text(), /Sketch alpha[^\n]*Done/); assert.match(h.text(), /Sketch beta[^\n]*Not started/);
	h.click("Sketch beta"); await h.turn(); assert.match(h.text(), /Sketch beta/);
	assert.equal(h.session.sessionFile, native); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const ending of ["deliver", "cancel"] as const) test(`browsing and Esc cannot retarget or interrupt a held response (${ending})`, async (t) => {
	const e = await navigation(t), { h } = e, beta = h.snapshot().works[e.beta], ownerContext = h.record().selectedContextId;
	const hold = h.block(ending === "cancel" ? "abort" : "release", [call("a-report", "pair_report", { status: "implemented", summary: "A scoped delivery", checks: "Fixture only", commitMessage: "feat: A delivery" })]);
	h.state.script = [hold.step]; const running = h.session.prompt("Work explicitly on alpha"); await hold.entered;
	try {
		h.state.editorText = "Unsent alpha draft 界"; e.list("plan"); e.search("Shimmer"); h.click("Shimmer plugin");
		e.list("work"); e.search("Sketch beta"); h.click("Sketch beta", true);
		for (let i = 0; i < 5; i++) h.key(KEY.esc);
		assert.equal(h.session.isStreaming, true); assert.equal(h.state.editorText, "Unsent alpha draft 界");
		assert.equal(h.record().selectedContextId, ownerContext); assert.deepEqual(h.snapshot().works[e.beta], beta);
		if (ending === "cancel") await h.session.abort(); else hold.release(); await running; await h.turn();
		assert.deepEqual(h.snapshot().works[e.beta], beta); assert.equal(h.state.editorText, "Unsent alpha draft 界");
		if (ending === "deliver") { assert.match(JSON.stringify(h.record().history), /A scoped delivery/); assert.equal(h.result("a-report").isError, false); }
		assert.equal(h.state.contracts.length, 1);
	} finally { hold.release(); await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("removing a focused Home row never activates its substituted control", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work"); e.search("Study Work"); selected(h.text(), "Study Work");
	await h.edit((s) => s.deleteWork({ workId: e.study, revision: h.snapshot().works[e.study].revision }));
	h.key(KEY.enter); assert.match(h.text(), /No matches/); assert.doesNotMatch(h.text(), /Name this Work|Work setup/);
	assert.equal(h.state.contracts.length, 0); assert.equal(h.record().id, h.workId); assert.deepEqual(h.errors, []);
});

test("Esc goes centre to tasks to the originating Home row; Esc on Home is inert", async (t) => {
	const h = await harness(t), before = h.snapshot();
	h.key("g"); assert.match(h.text(), /Goal & progress/); h.key(KEY.esc);
	for (let i = 0; i < 5 && !h.text().split("\n")[0].includes("[Home]"); i++) h.key(KEY.esc);
	assert.match(h.text().split("\n")[0], /\[Home\]/); selected(h.text(), "Delivery A");
	const home = h.text(); h.key(KEY.esc); assert.equal(h.text(), home); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0);
});

test("task-list discussion opens by command without starting delivery or granting source edits", async (t) => {
	const h = await harness(t), before = h.snapshot(), context = h.record().selectedContextId, file = h.session.sessionFile;
	await h.command("/pair:start --tasks");
	assert.match(h.text(), /Task-list changes/); assert.match(h.nativeDock(), /Send to Task list/);
	assert.doesNotMatch(h.text(), /Start task|Step chat/); assert.deepEqual(h.snapshot(), before);
	assert.equal(h.session.sessionFile, file); assert.equal(h.state.contracts.length, 0);
	await h.say("Discuss the overall task order without implementing it", [call("discussion-write", "write", { path: "not-authorized.txt", content: "No source authority" })]);
	assert.equal(h.result("discussion-write").isError, true); assert.throws(() => h.read("not-authorized.txt"), /ENOENT/);
	assert.equal(h.record().selectedContextId, context); assert.deepEqual(h.plan().tasks, before.plans[h.planId].tasks);
	h.key("h"); h.key("w"); assert.match(h.text(), /Task-list changes/); assert.deepEqual(h.errors, []);
});

test("startup opens a known Build Work with its current task as the prompt destination", async (t) => {
	const h = await harness(t, { overview: true });
	assert.match(h.text(), /Delivery A.*Build Work/);
	assert.match(h.nativeDock(), /Send to First/);
	assert.equal(h.state.contracts.length, 0);
	assert.equal(h.record().contexts[h.record().selectedContextId].participates, false);
	assert.deepEqual(h.errors, []);
});

test("an unowned Pi can browse Works on Home without adopting one or replacing Pi", async (t) => {
	const h = await harness(t, { seed: false });
	await h.edit(async (s) => { await s.createWork({ title: "Solo build" }); await s.createWork({ title: "Other build" }); });
	const file = h.session.sessionFile, before = h.snapshot(); h.click("Solo build"); assert.match(h.text(), /Solo build/);
	h.key("h"); h.click("Other build"); await h.turn(); assert.match(h.text(), /Other build/);
	assert.equal(h.session.sessionFile, file); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
