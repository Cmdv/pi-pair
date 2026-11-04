/** Current Work/Plan navigation, not continuity with the removed combined record UI. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { entries } from "../src/core/runtime-store.ts";
import { learningBadge, matching } from "../src/view/library.ts";
import { navigation, KEY, call } from "./fixtures/navigation.ts";

const selected = (text: string, title: string) => assert.ok(text.split("\n").some((line) => line.includes("▌") && line.includes(title)), `Missing selected ${title}:\n${text}`);

test("collections derive current badges, canonical totals and all-status link counts from stable identities", async (t) => {
	const e = await navigation(t), { h } = e, all = entries(h.cwd), plan = e.entry(h.planId);
	assert.equal(plan.taskTotal, 2); assert.equal(plan.acceptedTotal, 0); assert.equal(plan.linkedCount, 3);
	assert.equal(learningBadge(e.entry(e.beta)), "Learning"); assert.equal(learningBadge(e.entry(e.solo)), "Learning");
	assert.equal(learningBadge(e.entry(e.paused)), "Learning paused"); assert.equal(learningBadge(e.entry(h.workId)), "");
	assert.equal(all.filter((item) => item.kind === "plan").length, 2); assert.equal(all.filter((item) => item.kind === "work").length, 5);
	e.list("work"); assert.match(h.text(), /All work[\s\S]*Learning on[\s\S]*Learning off/);
	assert.match(h.text(), /Sketch alpha[\s\S]*Plan: Shimmer plugin/); assert.match(h.text(), /paused · You drive · Learning paused/);
	assert.doesNotMatch(h.text(), /plan·work|plan·lesson|Lessons/);
	e.search("Sketch beta"); await h.pick("Profile · Tab"); assert.match(h.text(), /Explain as we go/); assert.match(h.text(), /Help level: examples/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Learning filters use the current setting, including saved-path Off and closed work", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work"); h.key("1");
	assert.match(h.text(), /Sketch beta/); assert.match(h.text(), /Standalone/); assert.doesNotMatch(h.text(), /Sketch alpha|Paused study|Closed work/);
	h.key("2"); assert.match(h.text(), /Paused study/); assert.match(h.text(), /Sketch alpha/); assert.match(h.text(), /Closed work/); assert.doesNotMatch(h.text(), /Sketch beta|Standalone/);
	const beta = h.snapshot().works[e.beta];
	await h.edit((s) => s.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...h.record().profile, learning: { enabled: true, approach: "checked" } } }));
	h.text(); assert.doesNotMatch(h.text(), /Sketch alpha/); h.key("1"); assert.match(h.text(), /Sketch alpha/);
	assert.deepEqual(h.snapshot().works[e.beta], beta); h.key("0"); assert.match(h.text(), /Closed work/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("independent renames update relationships and search without redirecting similarly named rows", async (t) => {
	const e = await navigation(t), { h } = e, before = h.snapshot().works[e.beta];
	await h.edit(async (s) => { await s.editPlan({ planId: h.planId, revision: h.plan().revision }, { title: "Renamed canonical" }); await s.updateWork({ workId: e.beta, revision: before.revision }, { title: "Sketch aardvark" }); });
	const current = entries(h.cwd); assert.equal(matching(current, "Sketch aardvark")[0].id, e.beta); assert.equal(matching(current, "Shimmer").length, 0);
	assert.equal(matching(current, "Renamed canonical").filter((item) => item.kind === "work").length, 3);
	e.list("work"); e.search("Sketch aardvark"); selected(h.text(), "Sketch aardvark"); h.key(KEY.enter);
	assert.match(h.text(), /Browsing saved state only/); assert.match(h.text(), /Beta's independently saved draft discussion/); assert.match(h.text(), /Plan: Renamed canonical/);
	assert.equal(h.record().id, h.workId); assert.equal(h.snapshot().works[e.beta].selectedContextId, before.selectedContextId);
	h.key(KEY.esc); selected(h.text(), "Sketch aardvark"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Plan details list linked Work once and create another without consuming or renaming the Plan", async (t) => {
	const e = await navigation(t), { h } = e, plan = h.plan(); e.list("plan"); e.search("Shimmer"); h.key(KEY.enter);
	assert.match(h.text(), /2 of 2 approved/); assert.match(h.text(), /Linked work\s+3/); assert.match(h.text(), /Sketch alpha/); assert.match(h.text(), /Sketch beta/); assert.match(h.text(), /Closed work/);
	const before = new Set(Object.keys(h.snapshot().works)); await h.pick("Start another work item");
	assert.match(h.text(), /New work · Profile/); assert.doesNotMatch(h.text(), /Work name|Continue to profile|Suggested/);
	await h.pick("Create Work"); await h.turn();
	const gamma = Object.values(h.snapshot().works).find((work) => !before.has(work.id))!; assert.equal(gamma.title, plan.title);
	assert.ok(gamma); assert.equal(gamma.planId, h.planId); assert.equal(h.plan().title, "Shimmer plugin"); assert.deepEqual(h.plan().tasks, plan.tasks);
	assert.equal(e.entry(h.planId).linkedCount, 4); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const ending of ["deliver", "cancel"] as const) test(`browsing Plan and sibling Work cannot retarget a held A response (${ending})`, async (t) => {
	const e = await navigation(t), { h } = e, beta = h.snapshot().works[e.beta], ownerContext = h.record().selectedContextId;
	const hold = h.block(ending === "cancel" ? "abort" : "release", [call("a-report", "pair_report", { status: "implemented", summary: "A scoped delivery", checks: "Fixture only", commitMessage: "feat: A delivery" })]);
	h.state.script = [hold.step]; const running = h.session.prompt("Work explicitly on alpha"); await hold.entered;
	try {
		h.state.editorText = "Unsent alpha draft 界"; e.list("plan"); e.search("Shimmer"); h.click("Shimmer plugin"); assert.match(h.text(), /Read only/);
		e.list("work"); e.search("Sketch beta"); h.click("Sketch beta", true); assert.match(h.text(), /Browsing saved state only/);
		h.click("Learning", true); assert.match(h.text(), /Saved learning/); assert.equal(h.state.editorText, "Unsent alpha draft 界");
		assert.equal(h.record().selectedContextId, ownerContext); assert.deepEqual(h.snapshot().works[e.beta], beta);
		if (ending === "cancel") await h.session.abort(); else hold.release(); await running; await h.turn();
		assert.equal(h.state.contracts.length, 1); assert.deepEqual(h.snapshot().works[e.beta], beta); assert.equal(h.state.editorText, "Unsent alpha draft 界");
		assert.doesNotMatch(h.text(), /A scoped delivery/);
		if (ending === "deliver") { assert.match(JSON.stringify(h.record().history), /A scoped delivery/); assert.equal(h.result("a-report").isError, false); }
		const calls = h.state.contracts.length;
		await h.command(`/pair:start --session ${JSON.stringify({ id: e.beta })}`); h.key(KEY.focus); h.key("w");
		assert.equal(h.state.contracts.length, calls); assert.equal(Object.keys(h.snapshot().works).length, 5); assert.deepEqual(h.snapshot().works[e.beta], beta);
	} finally { hold.release(); await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("task details, sibling contexts and integrated learning are passive and expansion never activates a row", async (t) => {
	const e = await navigation(t), { h } = e, a = h.record(), b = h.snapshot().works[e.beta];
	e.list("plan"); e.search("Shimmer"); h.key(KEY.enter); await h.pick("1  First");
	assert.match(h.text(), /Research/); assert.match(h.text(), /Implementation brief/);
	h.key("r"); assert.match(h.text(), /Use saved source/); h.key(KEY.esc);
	h.key("e"); assert.match(h.text(), /Done when: stored/); h.key(KEY.esc); h.key(KEY.tab); assert.equal(h.state.contracts.length, 0);
	e.list("work"); e.search("Sketch beta"); await h.pick("Profile · Tab"); assert.match(h.text(), /Explain as we go/); assert.match(h.text(), /Browse without starting/);
	h.click("Sketch beta", true); h.click("General work");
	const panelAboveFooter = (label: string) => {
		const text = h.text().split("\n"), panel = text.findIndex((line) => line.includes(label) && line.includes("│")), footer = text.findIndex((line) => line.includes("Open work session"));
		assert.equal(panel, footer - 2); assert.match(text[panel - 1], /╭─/); assert.match(text[panel + 1], /╰─/);
		assert.doesNotMatch(text.slice(footer).join("\n"), /Learning|Conversation|[╭╮╰╯]/);
	};
	panelAboveFooter("Learning"); h.click("Learning", true); assert.match(h.text(), /Saved learning/); panelAboveFooter("Conversation");
	h.key("r"); panelAboveFooter("Learning"); h.key(KEY.esc);
	assert.deepEqual(h.record(), a); assert.deepEqual(h.snapshot().works[e.beta], b); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("removing a focused row refreshes focus without activating the newly substituted control", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work"); e.search("Sketch beta"); selected(h.text(), "Sketch beta");
	await h.edit((s) => s.deleteWork({ workId: e.beta, revision: h.snapshot().works[e.beta].revision }));
	h.key(KEY.enter); assert.match(h.text(), /Browse without starting/); assert.doesNotMatch(h.text(), /Name this Work|Work setup/);
	h.key(KEY.esc); h.text(); h.key(KEY.down); h.key(KEY.up); assert.equal(h.state.contracts.length, 0); assert.equal(h.record().id, h.workId); assert.deepEqual(h.errors, []);
});

test("closed and detached refreshes retain independent record identity and current relationships", async (t) => {
	const e = await navigation(t), { h } = e, beta = h.snapshot().works[e.beta];
	await h.edit((s) => s.detachWork({ workId: e.beta, revision: beta.revision }, { planId: h.planId, revision: h.plan().revision }));
	assert.equal(e.entry(e.beta).planId, undefined); assert.equal(e.entry(h.planId).linkedCount, 2);
	e.list("work"); e.search("Sketch beta"); h.key(KEY.enter); assert.match(h.text(), /No plan/); assert.match(h.text(), /historical/);
	assert.equal(h.snapshot().works[e.beta].id, beta.id); assert.deepEqual(h.record().evidence, {}); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Home's two session doors return to the current Plan and Work without adopting a record", async (t) => {
	const e = await navigation(t), { h } = e; h.key("h");
	assert.doesNotMatch(h.text().split("\n")[0], /Learn/); h.key(KEY.enter); assert.match(h.text(), /2 of 2 approved/);
	h.key("h"); h.key(KEY.right); h.key(KEY.enter); assert.match(h.text(), /Sketch alpha/); assert.doesNotMatch(h.text(), /Browse without starting/);
	assert.equal(h.state.contracts.length, 0); assert.equal(h.record().id, h.workId); assert.deepEqual(h.errors, []);
});
