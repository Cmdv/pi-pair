/** Current Work/Plan navigation, not continuity with the removed combined record UI. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { entries } from "../src/core/runtime-store.ts";
import { learningBadge, matching } from "../src/view/library.ts";
import { navigation, KEY, call, until } from "./fixtures/navigation.ts";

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
	assert.match(h.text(), /2 canonical tasks/); assert.match(h.text(), /3 linked work/); assert.match(h.text(), /Sketch alpha/); assert.match(h.text(), /Sketch beta/); assert.match(h.text(), /Closed work/);
	await h.pick("Start another work item"); h.key("Gamma delivery"); h.click("Continue to profile"); await h.pick("Create Work"); await h.turn();
	const gamma = Object.values(h.snapshot().works).find((work) => work.title === "Gamma delivery")!;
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
	assert.match(h.text(), /Research/); assert.match(h.text(), /Implementation brief/); h.key(KEY.tab); assert.equal(h.state.contracts.length, 0);
	e.list("work"); e.search("Sketch beta"); await h.pick("Profile · Tab"); assert.match(h.text(), /Explain as we go/); assert.match(h.text(), /Browse without starting/);
	h.click("Sketch beta", true); h.click("General work"); h.click("Learning", true); assert.match(h.text(), /Saved learning/); h.key(KEY.esc);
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

test("Home has two collection doors; opening either does not adopt a record", async (t) => {
	const e = await navigation(t), { h } = e; h.key("h");
	assert.doesNotMatch(h.text().split("\n")[0], /Learn/); h.key(KEY.enter); assert.match(h.text(), /Browse without starting/);
	h.key("h"); h.key(KEY.down); h.key(KEY.enter); assert.match(h.text(), /All work/); assert.equal(h.state.contracts.length, 0); assert.equal(h.record().id, h.workId);
	assert.deepEqual(h.errors, []);
});

test("long Unicode rows, relationships and actions remain reachable at narrow and short dimensions", async (t) => {
	const e = await navigation(t), { h } = e;
	await h.edit((s) => s.updateWork({ workId: e.beta, revision: h.snapshot().works[e.beta].revision }, { title: "Sketch beta 界 — long independent title" }));
	for (const width of [38, 42, 64, 80, 130]) for (const rows of [12, 16, 24, 30]) {
		h.resize(rows); e.list("work"); e.search("Sketch beta"); let reached = "";
		for (let i = 0; i < 8; i++) { const lines = h.draw(width); assert.ok(lines.length <= rows); assert.ok(lines.every((line) => visibleWidth(line) <= width)); reached += lines.map(stripTerminalSequences).join("\n"); h.key(KEY.down); }
		assert.match(reached, /Plan:/); assert.match(reached, /Shimmer/); assert.match(reached, /Learning/); assert.match(reached, /New work/);
		// Mouse activation uses this rendered width, not the fixture's default 130-column helper.
		h.resize(30); e.list("plan"); e.search("Shimmer"); const lines = h.draw(width).map(stripTerminalSequences), y = lines.findLastIndex((line, y) => y >= 3 && line.includes("Shimmer"));
		assert.ok(y >= 3); const x = visibleWidth(lines[y].slice(0, lines[y].indexOf("Shimmer"))) + 2;
		h.mouse({ type: "click", button: "left", x, y, width, height: 30 });
		for (const line of h.draw(width)) assert.ok(visibleWidth(line) <= width);
	}
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
