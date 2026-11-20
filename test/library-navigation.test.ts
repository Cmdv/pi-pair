/** Current Work/Plan navigation, not continuity with the removed combined record UI. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { entries } from "../src/app/workspace.ts";
import { learningBadge, matching } from "../src/view/components/library.ts";
import { move } from "../src/view/shell/navigation.ts";
import type { Rect, State } from "../src/view/shell/state.ts";
import { addTasks } from "../src/core/plans/plan.ts";
import { savePlan } from "./fixtures/records.ts";
import { navigation, KEY, call } from "./fixtures/navigation.ts";
import { harness } from "./fixtures/shell.ts";

const selected = (text: string, title: string) => assert.ok(text.split("\n").some((line) => line.includes("▌") && line.includes(title)), `Missing selected ${title}:\n${text}`);

test("project, filters, search and index actions work with keyboard focus at wide and narrow widths", async (t) => {
	const h = await harness(t, { seed: false });
	h.key(KEY.up); selected(h.text(), "Project"); h.key(KEY.enter);
	assert.match(h.text(), /Choose project/); h.key(KEY.down); h.key(KEY.enter);
	assert.doesNotMatch(h.text(), /Choose project/);
	h.key("w"); selected(h.text(), "Project");
	h.key(KEY.down); selected(h.text(), "Status: All"); h.key(KEY.enter);
	assert.match(h.text(), /Status/); h.key(KEY.down); h.key(KEY.enter); assert.match(h.text(), /Status: Open/);
	h.key(KEY.right); selected(h.text(), "Learning: Any"); h.key(KEY.enter); h.key(KEY.down); h.key(KEY.enter); assert.match(h.text(), /Learning: On/);
	h.key(KEY.right); selected(h.text(), "Find by name"); h.key(KEY.enter); h.key("z"); assert.match(h.text(), /Find: z/); h.key(KEY.esc);
	h.key(KEY.down); selected(h.text(), "New work"); h.key(KEY.enter); assert.match(h.text(), /New work/); h.key(KEY.esc);
	h.key("p"); h.key(KEY.down); selected(h.text(), "Status: All"); h.key(KEY.right); selected(h.text(), "Find by name");
	h.key("w"); h.text(38);
	for (let i = 0; i < 8 && !h.text(38).split("\n").some((line) => line.includes("▌") && line.includes("Status: Open")); i++) { h.key(KEY.up); h.text(38); }
	selected(h.text(38), "Status: Open"); h.key(KEY.down); selected(h.text(38), "Learning: On"); h.key(KEY.down); selected(h.text(38), "Find by name");
	assert.deepEqual(h.errors, []);
});

test("Plan card arrows follow the visible row and column without crossing grid edges", () => {
	const directions = ["left", "right", "up", "down"] as const;
	for (const columns of [1, 2, 3]) {
		// Negative y represents a scrolled-off row. Side and footer controls must never enter the grid.
		const cards: Rect[] = Array.from({ length: 7 }, (_, index) => ({ id: `task:${index + 1}`, region: "page", scroll: "plan:main",
			x: index % columns * 32 + 1, y: Math.floor(index / columns) * 7 - 21, w: 30, h: 6 }));
		const s = { place: "plan", listing: { plan: false }, sel: { plan: "task:1" }, navRects: [
			{ id: "create", region: "page", x: 99, y: -21, w: 20, h: 1 },
			...cards, { id: "task:other-panel", region: "page", lane: "side", x: 120, y: -21, w: 20, h: 6 },
		] } as State;
		for (let index = 0; index < cards.length; index++) for (const dir of directions) {
			s.sel.plan = cards[index].id;
			move(s, dir, true); // Foreign Plan previews normally request linear traversal.
			const target = dir === "left" ? index % columns ? index - 1 : index
				: dir === "right" ? index % columns < columns - 1 && index + 1 < cards.length ? index + 1 : index
				: dir === "up" ? index >= columns ? index - columns : index
				: index + columns < cards.length ? index + columns : index;
			assert.equal(s.sel.plan, cards[target].id, `${columns} columns, card ${index + 1}, ${dir}`);
		}
		// A changed width uses its current rects rather than the previous grid's row or column.
		if (columns === 3) { s.sel.plan = "task:3"; s.navRects = cards.map((r, index) => ({ ...r, x: index % 2 * 32 + 1, y: Math.floor(index / 2) * 7 - 21 }));
			move(s, "down"); assert.equal(s.sel.plan, "task:5"); }
	}
});

test("rendered Plan cards keep directional focus on reflow and scroll; only Enter opens a task", async (t) => {
	const h = await harness(t, { place: "plan" });
	await savePlan(h, (plan) => addTasks(plan, ["Third", "Fourth", "Fifth", "Sixth", "Seventh"]));
	const before = h.plan().tasks;
	const open = (id: number, width: number) => {
		assert.match(h.text(width).split("\n")[2], /Plans › Flow\s*$/, "an arrow never opens a task");
		h.key(KEY.enter); assert.match(h.text(width), new RegExp(`Plans › Flow › Task ${id}`));
		h.key("b"); h.text(width);
	};
	h.text(130); h.key(KEY.right); open(2, 130); h.key(KEY.right); open(3, 130);
	h.key(KEY.right); open(3, 130); // Right edge does not jump to another row or panel.
	h.key(KEY.down); open(6, 130); h.key(KEY.down); open(6, 130); // No third-column card in the final row.
	h.key(KEY.left); open(5, 130);
	h.resize(16); h.text(130); h.key(KEY.down); open(5, 130); // Offscreen last row has no card below column two.
	h.text(80); h.key(KEY.down); open(7, 80); // Reflow: card five now has a card below in column one.
	h.key(KEY.up); open(5, 80); h.key(KEY.right); open(6, 80); h.key(KEY.down); open(6, 80); // No second-column card below.
	h.text(58); h.key(KEY.left); open(6, 58); h.key(KEY.up); open(5, 58);
	h.key("m"); assert.match(h.text(58), /Plan actions/, "other overview controls remain reachable by their keys"); h.key(KEY.esc);
	assert.deepEqual(h.plan().tasks, before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("collections derive current badges, canonical totals and all-status link counts from stable identities", async (t) => {
	const e = await navigation(t), { h } = e, all = entries(h.cwd), plan = e.entry(h.planId);
	assert.equal(plan.taskTotal, 2); assert.equal(plan.acceptedTotal, 0); assert.equal(plan.linkedCount, 3);
	assert.equal(learningBadge(e.entry(e.beta)), "Learning"); assert.equal(learningBadge(e.entry(e.solo)), "Learning");
	assert.equal(learningBadge(e.entry(e.paused)), "Learning paused"); assert.equal(learningBadge(e.entry(h.workId)), "");
	assert.equal(all.filter((item) => item.kind === "plan").length, 2); assert.equal(all.filter((item) => item.kind === "work").length, 5);
	assert.equal(e.entry(e.beta).open, false); assert.equal(e.entry(e.finished).open, false); assert.equal(e.entry(e.paused).open, true);
	e.list("work"); assert.match(h.text(), /Status: All ▾[\s\S]*Learning: Any ▾/);
	assert.match(h.text(), /Sketch alpha[^\n]*Plan: Shimmer plugin[^\n]*This session/); assert.match(h.text(), /Paused study[^\n]*Paused · Learning paused/);
	assert.doesNotMatch(h.text(), /plan·work|plan·lesson|Lessons|Profile|Model drives|You drive|\bopen\b|\bfinished\b/);
	e.search("Sketch beta"); assert.match(h.text(), /Sketch beta[^\n]*Learning[^\n]*Plan: Shimmer plugin/); assert.doesNotMatch(h.text(), /Guided walkthrough|Help level/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("lifecycle and optional Learning filters combine, including saved-path Off and finished Work", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work");
	const choose = (control: string, option: string) => { h.click(control); h.draw(); h.click(option, true); h.draw(); };
	choose("Status: All", "Open");
	assert.match(h.text(), /Status: Open/); assert.match(h.text(), /Sketch alpha/); assert.match(h.text(), /Paused study/); assert.match(h.text(), /Standalone/); assert.doesNotMatch(h.text(), /Sketch beta|Finished work/);
	choose("Status: Open", "Finished"); assert.match(h.text(), /Sketch beta/); assert.match(h.text(), /Finished work/); assert.doesNotMatch(h.text(), /Sketch alpha|Paused study|Standalone/);
	choose("Learning: Any", "On"); assert.match(h.text(), /Sketch beta/); assert.doesNotMatch(h.text(), /Finished work/);
	choose("Status: Finished", "All"); assert.match(h.text(), /Sketch beta/); assert.match(h.text(), /Standalone/); assert.doesNotMatch(h.text(), /Sketch alpha|Paused study|Finished work/);
	choose("Learning: On", "Off"); assert.match(h.text(), /Paused study/); assert.match(h.text(), /Sketch alpha/); assert.match(h.text(), /Finished work/); assert.doesNotMatch(h.text(), /Sketch beta|Standalone/);
	const beta = h.snapshot().works[e.beta];
	await h.edit((s) => s.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...h.record().profile, learning: { enabled: true, approach: "checked" } } }));
	h.text(); assert.doesNotMatch(h.text(), /Sketch alpha/); choose("Learning: Off", "Any"); assert.match(h.text(), /Sketch alpha/);
	assert.deepEqual(h.snapshot().works[e.beta], beta); assert.match(h.text(), /Finished work/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("independent renames update relationships and search without redirecting similarly named rows", async (t) => {
	const e = await navigation(t), { h } = e, before = h.snapshot().works[e.beta];
	await h.edit(async (s) => { await s.editPlan({ planId: h.planId, revision: h.plan().revision }, { title: "Renamed canonical" }); await s.updateWork({ workId: e.beta, revision: before.revision }, { title: "Sketch aardvark" }); });
	const current = entries(h.cwd); assert.equal(matching(current, "Sketch aardvark")[0].id, e.beta); assert.equal(matching(current, "Shimmer").length, 0);
	assert.equal(matching(current, "Renamed canonical").filter((item) => item.kind === "work").length, 3);
	e.list("work"); e.search("Sketch aardvark"); selected(h.text(), "Sketch aardvark"); const first = h.session.sessionManager.getSessionId();
	h.key(KEY.enter); await h.turn();
	assert.equal(h.session.sessionManager.getSessionId(), first); assert.match(h.text(), /Sketch aardvark/);
	assert.doesNotMatch(h.text(), /Browsing only|Read only|Open work|Which Pi session/);
	assert.equal(h.snapshot().works[e.beta].selectedContextId, before.selectedContextId); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Plan details list linked Work once and create another without consuming or renaming the Plan", async (t) => {
	const e = await navigation(t), { h } = e, plan = h.plan(); e.list("plan"); e.search("Shimmer"); h.key(KEY.enter);
	assert.match(h.text(), /2 of 2 approved/); assert.match(h.text(), /Linked work\s+3/); assert.match(h.text(), /Sketch alpha/); assert.match(h.text(), /Sketch beta/); assert.match(h.text(), /Finished work/);
	const before = new Set(Object.keys(h.snapshot().works)); await h.pick("Create new work");
	assert.match(h.text(), /New work · Profile/); assert.doesNotMatch(h.text(), /Work name|Continue to profile|Suggested/);
	await h.pick("Continue to start"); await h.pick("Keep current session"); await h.turn();
	const gamma = Object.values(h.snapshot().works).find((work) => !before.has(work.id))!; assert.equal(gamma.title, plan.title);
	assert.ok(gamma); assert.equal(gamma.planId, h.planId); assert.equal(h.plan().title, "Shimmer plugin"); assert.deepEqual(h.plan().tasks, plan.tasks);
	assert.equal(e.entry(h.planId).linkedCount, 4); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const ending of ["deliver", "cancel"] as const) test(`browsing Plan and sibling Work cannot retarget a held A response (${ending})`, async (t) => {
	const e = await navigation(t), { h } = e, beta = h.snapshot().works[e.beta], ownerContext = h.record().selectedContextId;
	const hold = h.block(ending === "cancel" ? "abort" : "release", [call("a-report", "pair_report", { status: "implemented", summary: "A scoped delivery", checks: "Fixture only", commitMessage: "feat: A delivery" })]);
	h.state.script = [hold.step]; const running = h.session.prompt("Work explicitly on alpha"); await hold.entered;
	try {
		h.state.editorText = "Unsent alpha draft 界"; e.list("plan"); e.search("Shimmer"); h.click("Shimmer plugin"); assert.match(h.text(), /Plan in use.*Task revisions are shared/s);
		e.list("work"); e.search("Sketch beta"); h.click("Sketch beta", true); assert.match(h.text(), /Sketch beta/); assert.doesNotMatch(h.text(), /Browsing only|Read only|Open work|Finish or stop the model|Which Pi session/);
		assert.equal(h.state.editorText, "Unsent alpha draft 界");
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

test("task details and Work collection rows are passive and never activate a row", async (t) => {
	const e = await navigation(t), { h } = e, a = h.record(), b = h.snapshot().works[e.beta];
	e.list("plan"); e.search("Shimmer"); h.key(KEY.enter); await h.pick("1  First");
	assert.match(h.text(), /Research/); assert.match(h.text(), /Implementation brief/);
	h.key("r"); assert.match(h.text(), /Use saved source/); h.key(KEY.esc);
	h.key("e"); assert.match(h.text(), /Done when: stored/); h.key(KEY.esc); h.key(KEY.tab); assert.equal(h.state.contracts.length, 0);
	e.list("work"); e.search("Sketch beta"); h.key(KEY.tab); assert.doesNotMatch(h.text(), /Profile|Guided walkthrough|Opening starts nothing/); assert.match(h.text(), /You are driving.*project:/); assert.doesNotMatch(h.text(), /Choose project|Switch project…/);
	assert.deepEqual(h.record(), a); assert.deepEqual(h.snapshot().works[e.beta], b); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("removing a focused row refreshes focus without activating the newly substituted control", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work"); e.search("Sketch beta"); selected(h.text(), "Sketch beta");
	await h.edit((s) => s.deleteWork({ workId: e.beta, revision: h.snapshot().works[e.beta].revision }));
	h.key(KEY.enter); assert.match(h.text(), /No matches/); assert.doesNotMatch(h.text(), /Name this Work|Work setup/);
	h.key(KEY.esc); h.text(); h.key(KEY.down); h.key(KEY.up); assert.equal(h.state.contracts.length, 0); assert.equal(h.record().id, h.workId); assert.deepEqual(h.errors, []);
});

test("finished and detached refreshes retain independent record identity and current relationships", async (t) => {
	const e = await navigation(t), { h } = e, beta = h.snapshot().works[e.beta];
	await h.edit((s) => s.detachWork({ workId: e.beta, revision: beta.revision }, { planId: h.planId, revision: h.plan().revision }));
	assert.equal(e.entry(e.beta).planId, undefined); assert.equal(e.entry(h.planId).linkedCount, 2);
	e.list("work"); e.search("Sketch beta"); assert.match(h.text(), /Sketch beta/); const first = h.session.sessionManager.getSessionId(); h.key(KEY.enter);
	await h.turn(); assert.equal(h.session.sessionManager.getSessionId(), first);
	assert.match(h.text(), /Sketch beta/); assert.equal(h.snapshot().works[e.beta].id, beta.id); assert.deepEqual(h.record().evidence, {}); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Home's two session doors return to the current Plan and Work without adopting a record", async (t) => {
	const e = await navigation(t), { h } = e; h.key("h");
	assert.doesNotMatch(h.text().split("\n")[0], /Learn/); h.key(KEY.enter); assert.match(h.text(), /2 of 2 approved/);
	h.key("h"); h.key(KEY.right); h.key(KEY.enter); assert.match(h.text(), /Sketch alpha/); assert.doesNotMatch(h.text(), /Opening starts nothing/);
	assert.equal(h.state.contracts.length, 0); assert.equal(h.record().id, h.workId); assert.deepEqual(h.errors, []);
});

test("a session without an owner can browse several Works without adopting one or replacing Pi", async (t) => {
	const h = await harness(t, { seed: false });
	await h.edit(async (storage) => { await storage.createWork({ title: "Solo build" }); await storage.createWork({ title: "Other build" }); });
	const first = h.session.sessionManager.getSessionId();
	h.key("w"); h.click("Solo build"); assert.match(h.text(), /Solo build/); assert.doesNotMatch(h.text(), /not open in this Pi session/);
	assert.equal(h.session.sessionManager.getSessionId(), first);
	h.key("w"); for (let i = 0; i < 3 && !h.text().includes("Other build"); i++) h.key(KEY.esc);
	h.click("Other build"); await h.turn();
	assert.equal(h.session.sessionManager.getSessionId(), first); assert.match(h.text(), /Other build/);
	assert.doesNotMatch(h.text(), /Browsing only|Read only|Open work|Which Pi session/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
