import assert from "node:assert/strict";
import { test } from "node:test";
import { backgroundAnsi, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { paletteFor } from "../src/view/theme/palette.ts";
import { freezeAppend } from "../src/core/plans/append.ts";
import { move } from "../src/view/shell/navigation.ts";
import type { Rect, State } from "../src/view/shell/state.ts";

const report = { status: "implemented", summary: "Delivery is implemented, not accepted.", checks: "Fixture check only", commitMessage: "feat: deliver task one", changes: [{ path: "a.txt", why: "Task one delivery" }] };

test("linked Learning Work creation retains canonical Plan identity and starts learning on the first task", async (t) => {
	const h = await harness(t, { place: "plan" }), original = h.plan();
	h.state.editorText = "Keep this unsent draft"; h.click("new Work", true);
	assert.match(h.text(), /New work/); assert.match(h.text(), /Work name/); await h.pick("Continue to profile");
	for (const label of ["Code writer", "Learning", "Model pauses", "Tests"]) assert.match(h.text(), new RegExp(label));
	for (const [current, next] of [["Model", "Human"], ["Off", "On"]]) { h.click(`[ ${current}`); h.click(`○ ${next}`); }
	h.click("Tests"); h.click("[ Only when asked"); h.click("○ With changes");
	await h.pick("Continue to start");
	const gate = h.block("release", [{ type: "text", text: "Setup reviewed." }]); h.state.script = [gate.step]; h.click("Start work");
	await until(() => h.text().includes("Which Pi session"), "session choice before teaching"); h.click("Keep current session");
	try { await gate.entered; assert.match(h.text(), /Start learning|Learning/); assert.doesNotMatch(h.text(), /Set up learning|0 of 0 tasks/); }
	finally { gate.release(); await h.turn(); }
	const state = h.snapshot(), works = Object.values(state.works);
	assert.equal(works.length, 1); assert.notEqual(works[0].id, h.planId); assert.equal(works[0].planId, h.planId); assert.equal(works[0].title, original.title);
	assert.ok(!works[0].history.some((entry) => entry.kind === "message" && entry.who === "You"), "automatic learning does not impersonate the user");
	assert.equal(works[0].profile.driver, "user"); assert.equal(works[0].profile.learning.enabled, true); assert.equal(works[0].profile.create, "with"); assert.deepEqual(works[0].learningGoals, []);
	assert.deepEqual(h.plan().tasks, original.tasks); assert.equal(!!h.plan().closed, false);
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Begin a Guided walkthrough/);
	assert.equal(works[0].route, undefined); assert.ok(works[0].history.some(entry => entry.channel === "learn" && entry.contextId === works[0].selectedContextId));
	assert.equal(h.state.editorText, "Keep this unsent draft"); assert.deepEqual(h.errors, []);
});

test("opening and selecting linked tasks is passive; only a deliberate request participates", async (t) => {
	const h = await harness(t, { overview: true });
	await h.pick("1  First"); assert.equal(h.state.contracts.length, 0); assert.equal(h.record().contexts[h.record().selectedContextId].participates, false);
	await h.pick("2  Second");
	assert.equal(h.state.contracts.length, 0); assert.ok(Object.values(h.work().progress).every((progress) => !progress.started));
	await h.say("Start task two explicitly");
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Second/); assert.equal(h.record().contexts[h.record().selectedContextId].participates, true);
	const active = h.record().selectedContextId;
	await h.pick("1  First");
	assert.equal(h.state.contracts.length, 1); assert.equal(h.record().selectedContextId, active, "browsing does not change the active context");
	assert.equal(h.session.sessionManager.getSessionName(), "Delivery A");
	const saved = h.snapshot(), file = h.session.sessionFile, messages = [...h.session.messages]; h.state.editorText = "Keep my unsent draft";
	h.click("Manage Work");
	assert.ok(h.draw().map(stripTerminalSequences).some((line) => line.includes("leave") && line.includes("finish…") && line.includes("delete…")), "primary actions share a row");
	assert.match(h.text(), /▏leave\s+finish…\s+delete…\s+cancel/); assert.doesNotMatch(h.text(), /Detach|Pause work|Resume work|Stop work/);
	assert.match(h.text().replace(/[│\s]+/g, " "), /Leave Work takes you Home\. This Work stays saved and open\./);
	for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	h.key(KEY.enter); await h.turn();
	const owner = () => { const entry = h.session.sessionManager.getBranch().filter((entry) => entry.type === "custom" && entry.customType === "pi-pair").at(-1); return entry?.type === "custom" ? entry.data as { subject?: string } | undefined : undefined; };
	assert.equal(owner()?.subject, undefined, "Enter on Leave clears the real session owner");
	assert.match(h.text(), /Home/); assert.equal(h.record().status, "open");
	assert.ok(!h.session.sessionManager.getSessionName(), "Leave clears Pair's Pi name");
	assert.deepEqual(h.snapshot(), saved, "leaving does not pause, finish or rewrite any Work or Plan");
	assert.equal(h.session.sessionFile, file); assert.deepEqual(h.session.messages, messages); assert.equal(h.state.editorText, "Keep my unsent draft");
	await h.command(`/pair:start ${h.workId}`);
	assert.equal(owner()?.subject, undefined, "browsing the saved Work does not silently restart it");
	assert.match(h.text(), /1 First/); h.key("m"); assert.match(h.text(), /▏finish…\s+delete…\s+cancel/); assert.doesNotMatch(h.text(), /\bleave\b/);
	h.key(KEY.enter); assert.match(h.text(), /First and Second aren't done/); h.key(KEY.esc);
	assert.deepEqual(h.snapshot(), saved); assert.equal(h.state.contracts.length, 1);
	assert.deepEqual(h.errors, []);
});

test("adopting a different item updates only a Pair-owned Pi name; Leave preserves a manual name", async (t) => {
	const h = await harness(t, { place: "plan" });
	assert.equal(h.session.sessionManager.getSessionName(), "Flow");
	const work = (await h.edit((store) => store.createWork({ title: "Delivery B" }))).value;
	await h.command(`/pair:start --activate ${JSON.stringify({ id: work.id, place: "work", resume: h.session.sessionManager.getSessionId() })}`);
	assert.equal(h.session.sessionManager.getSessionName(), "Delivery B");
	h.session.sessionManager.appendSessionInfo("My session name");
	await h.command(`/pair:start --activate ${JSON.stringify({ id: h.planId, place: "plan", resume: h.session.sessionManager.getSessionId() })}`);
	assert.equal(h.session.sessionManager.getSessionName(), "My session name");
	h.click("Manage Plan"); h.key(KEY.right); h.key(KEY.enter); await h.turn();
	assert.match(h.text().split("\n")[0], /\[home\]/); assert.equal(h.session.sessionManager.getSessionName(), "My session name");
	assert.deepEqual(h.errors, []);
});

test("report, Work-local task completion and Work finish are three distinct actions", async (t) => {
	const h = await harness(t); await h.say("Finish implementation", [call("ready", "pair_report", report)]);
	assert.equal(h.result("ready").isError, false); assert.equal(h.record().completedTasks, undefined); assert.equal(!!h.plan().closed, false); assert.equal(h.record().status, "open");
	await h.say("What was the commit message?"); assert.match(h.text(), /mark task completed/);
	h.key("a"); await h.turn(); assert.equal(h.record().completedTasks, undefined);
	h.key("c"); await h.turn(); assert.deepEqual(h.record().completedTasks, ["1"]); assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false);
	assert.equal(h.state.contracts.length, 2); assert.deepEqual(h.errors, []);
});

for (const choice of ["keep", "escape", "close"] as const) test(`Finish work offers independent Plan closure: ${choice}`, async (t) => {
	const h = await harness(t, { overview: true }), sibling = await h.edit(async (storage) => (await storage.createWork({ title: "Open sibling", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	h.click("Manage Work"); h.key(KEY.right); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /First and Second aren't done\. Finish anyway\?/); assert.equal(h.record().status, "open");
	h.key(KEY.enter); await h.turn();
	const text = h.text().replace(/[│\s]+/g, " "); assert.match(text, /Finish anything else/); assert.match(text, /finish work “Open sibling”/); assert.match(text, /finish plan/);
	assert.doesNotMatch(text, /canonical|open · active|Close Plan|captured/); assert.ok(!text.includes(sibling.id)); assert.ok(!text.includes(h.workId));
	assert.equal(h.record().status, "finished"); assert.equal(!!h.plan().closed, false);
	if (choice === "keep") await h.pick("Cancel", true); else if (choice === "escape") h.key(KEY.esc);
	else {
		const readyFill = backgroundAnsi(paletteFor(h.theme).ready.bg, h.theme.getColorMode());
		const footer = () => h.draw().find(row => /finish\s+cancel/.test(stripTerminalSequences(row)))!;
		// In 256-color mode the modal surface and Ready fill quantize to the same color.
		// Inspect the fill active at the button label, not unrelated row backgrounds.
		const finishFill = () => footer().split("finish")[0].match(/\x1b\[48;[\d;]+m/g)?.at(-1);
		assert.match(h.text(), /▏○ finish plan/); assert.notEqual(finishFill(), readyFill); h.key(KEY.enter);
		assert.match(h.text(), /● finish plan/); assert.match(stripTerminalSequences(footer()), /▏finish\s+cancel/); assert.equal(finishFill(), readyFill);
		assert.ok(!h.plan().closed, "selecting a row focuses Finish without confirming it"); h.key(KEY.enter);
	}
	await h.turn(); assert.equal(!!h.plan().closed, choice === "close"); assert.equal(h.record().status, "finished"); assert.deepEqual(h.snapshot().works[sibling.id], sibling);
	const binding = h.session.sessionManager.getBranch().findLast(entry => entry.type === "custom" && entry.customType === "pi-pair");
	assert.equal(binding?.type === "custom" && (binding.data as { subject?: string }).subject, undefined);
	h.key("h"); assert.doesNotMatch(h.text(), /\[Current\]/);
	assert.equal(h.record().completedTasks, undefined); assert.deepEqual(h.errors, []);
});

test("finishing Work can finish chosen siblings without changing other Works or task completion", async (t) => {
	const h = await harness(t, { overview: true });
	const [active, other, finished, left] = await h.edit(async (storage) => {
		const add = async (title: string) => (await storage.createWork({ title, plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value;
		const a = await add("Active sibling"), b = await add("Other open sibling"), c = await add("Finished sibling"), d = await add("Unselected sibling");
		await storage.updateWork({ workId: c.id, revision: c.revision }, { status: "finished" });
		return [a, b, c, d];
	});
	const original = h.snapshot().works[left.id]; h.click("Manage Work"); await h.pick("Finish…"); h.key(KEY.enter); await h.turn();
	await h.pick("finish work “Active sibling”"); await h.pick("finish work “Other open sibling”");
	assert.match(h.text(), /● finish work “Active sibling”/); assert.match(h.text(), /● finish work “Other open sibling”/);
	await h.pick("Finish", true);
	const text = h.text().replace(/[│\s]+/g, " ");
	for (const title of ["Delivery A", "Active sibling", "Other open sibling"]) assert.match(text, new RegExp(title));
	assert.doesNotMatch(text, /open · active|canonical|captured|Close Plan/);
	for (const work of [active, other, finished, left]) assert.ok(!text.includes(work.id));
	assert.match(text, /Active sibling: First and Second aren't done/); assert.match(text, /Other open sibling: First and Second aren't done/);
	assert.equal(h.snapshot().works[active.id].status, "open"); h.key(KEY.enter); await h.turn();
	assert.equal(h.snapshot().works[active.id].status, "finished"); assert.equal(h.snapshot().works[other.id].status, "finished");
	assert.deepEqual(h.snapshot().works[finished.id].status, "finished"); assert.deepEqual(h.snapshot().works[left.id], original);
	assert.equal(!!h.plan().closed, false); assert.equal(h.record().completedTasks, undefined); assert.equal(h.state.contracts.length, 0);
});

test("the separate offer finishes selected siblings without another prompt when none have open tasks", async (t) => {
	const h = await harness(t, { overview: true });
	const sibling = await h.edit(async (s) => {
		const sibling = (await s.createWork({ title: "Complete sibling", plan: { planId: h.planId, revision: s.inspect()!.plans[h.planId].revision } })).value;
		for (const workId of [h.workId, sibling.id]) for (const task of h.plan().tasks) await s.setWorkTaskDone({ workId, revision: s.inspect()!.works[workId].revision }, task.id, true);
		return sibling;
	});
	h.key("m"); h.key(KEY.right); h.key(KEY.enter); await h.turn(); assert.equal(h.record().status, "finished");
	await h.pick("finish work “Complete sibling”"); assert.equal(h.snapshot().works[sibling.id].status, "open"); assert.match(h.text(), /● finish work “Complete sibling”/);
	await h.pick("Finish", true); assert.equal(h.snapshot().works[sibling.id].status, "finished"); assert.ok(!h.plan().closed);
});

test("a changed linked Work invalidates the final multi-closure choice without partial saves", async (t) => {
	const h = await harness(t, { overview: true }), sibling = await h.edit(async (storage) => (await storage.createWork({ title: "Changing sibling", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	h.click("Manage Work"); await h.pick("Finish…"); h.key(KEY.enter); await h.turn(); await h.pick("finish work “Changing sibling”"); await h.pick(`finish plan “${h.plan().title}”`); await h.pick("Finish", true);
	await h.edit((storage) => storage.updateWork({ workId: sibling.id, revision: sibling.revision }, { title: "Changed elsewhere" }));
	h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /This changed while you were looking at it/); assert.equal(!!h.plan().closed, false); assert.equal(h.snapshot().works[sibling.id].status, "open");
	assert.equal(h.record().status, "finished"); assert.equal(h.record().completedTasks, undefined);
});

test("Finish warns only for open tasks and cannot apply a stale disclosure", async (t) => {
	const h = await harness(t, { overview: true });
	const complete = (id: string) => h.edit((s) => s.setWorkTaskDone({ workId: h.workId, revision: h.record().revision }, id, true));
	await complete("1"); h.click("Manage Work"); h.key(KEY.right); h.key(KEY.right); h.key(KEY.left); h.key(KEY.enter);
	assert.match(h.text(), /Second isn't done\. Finish anyway\?/); assert.doesNotMatch(h.text(), /First and Second/);
	h.key(KEY.right); h.key(KEY.enter); assert.equal(h.record().status, "open");
	h.click("Manage Work"); h.click("Finish…"); await complete("2"); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /changed/); assert.equal(h.record().status, "open"); h.key(KEY.esc);
	h.key("m"); assert.match(h.text(), /leave.*finish.*delete…/); assert.doesNotMatch(h.text(), /finish…/); h.key(KEY.right); h.key(KEY.enter); await h.turn();
	assert.equal(h.record().status, "finished"); assert.match(h.text(), /Finish anything else/); assert.deepEqual(h.errors, []);
});

test("the taskless page-bar f finishes on one press without opening Manage", async (t) => {
	const h = await harness(t, { seed: false }), solo = (await h.edit((s) => s.createWork({ title: "Small change" }))).value;
	await h.command(`/pair:start --session ${JSON.stringify({ id: solo.id, ready: true })}`); h.key(KEY.esc); h.key("w");
	await h.say("Deliver the change", [call("ready", "pair_report", report)]); assert.equal(h.result("ready").isError, false);
	assert.match(h.text(), /finish work/); h.key("f"); await h.turn();
	assert.equal(h.snapshot().works[solo.id].status, "finished"); assert.deepEqual(h.errors, []);
});

test("a closed Plan still permits fresh eligible linked implementation without reopening it", async (t) => {
	const h = await harness(t);
	await h.edit((storage) => storage.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true));
	await h.say("Continue the linked Work while the Plan stays closed", [call("allowed", "write", { path: "created.txt", content: "created" })]);
	assert.equal(h.result("allowed")?.isError, false, h.text() + h.notices.join("\n")); assert.equal(h.read("created.txt"), "created"); assert.equal(!!h.plan().closed, true);
	assert.equal(h.record().completedTasks, undefined);
});

test("task rail arrows are vertical, bounded and cannot enter another panel", () => {
	const tasks: Rect[] = Array.from({ length: 7 }, (_, index) => ({ id: `work-task:${index + 1}`, region: "page", scroll: "work:rail", x: 0, y: index * 3 - 9, w: 26, h: 3 }));
	const s = { place: "work", listFocus: true, sel: { work: "work-task:1" }, navRects: [...tasks,
		{ id: "work-task:other", region: "page", scroll: "work:side", lane: "side", x: 100, y: 0, w: 30, h: 2 },
	] } as State;
	for (let index = 0; index < tasks.length; index++) for (const dir of ["up", "down"] as const) {
		s.sel.work = tasks[index].id; move(s, dir);
		assert.equal(s.sel.work, tasks[Math.max(0, Math.min(tasks.length - 1, index + (dir === "up" ? -1 : 1)))].id);
	}
});

test("task rails browse without selecting contexts across the full width and height matrix", async (t) => {
	const h = await harness(t);
	await h.edit((storage) => storage.appendPlan(freezeAppend(storage.inspect()!, h.planId, h.plan().revision, {
		tasks: ["Third", "Fourth", "Fifth", "Sixth", "Seventh"].map((name) => ({ name, text: `${name} task.`, brief: "Done when: delivered. Start from: the task. Checks: verify." })),
	})));
	const before = h.snapshot();
	for (const width of [38, 64, 80, 95, 96, 130]) for (const rows of [12, 30]) {
		h.resize(rows); const lines = h.draw(width);
		assert.ok(lines.length <= rows); assert.ok(lines.every((line) => visibleWidth(line) <= width));
		assert.doesNotMatch(lines.map(stripTerminalSequences).join("\n"), /Unavailable in a saved Work view|Cannot read|is not a function/);
	}
	h.resize(48); h.text(130); await h.pick("2  Second"); assert.match(h.text(), /Second [─━]+/);
	h.key(KEY.down); assert.match(h.text(), /Third [─━]+/); h.key(KEY.up); assert.match(h.text(), /Second [─━]+/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
