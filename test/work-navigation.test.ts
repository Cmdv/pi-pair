import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { freezeAppend } from "../src/core/plans/append.ts";
import { move } from "../src/view/shell/navigation.ts";
import type { Rect, State } from "../src/view/shell/state.ts";

const report = { status: "implemented", summary: "Delivery is implemented, not accepted.", checks: "Fixture check only", commitMessage: "feat: deliver task one" };

test("linked Learning Work creation retains canonical Plan identity and starts only route setup", async (t) => {
	const h = await harness(t, { place: "plan" }), original = h.plan();
	h.state.editorText = "Keep this unsent draft"; h.click("Start work");
	assert.match(h.text(), /New work · Profile/); assert.match(h.text(), /Driving/); assert.match(h.text(), /Learning/); assert.match(h.text(), /Test style/);
	assert.doesNotMatch(h.text(), /Work name|Continue to profile|Back to name|Suggested|Model pauses|Run tests/);
	h.click("You drive"); h.click("On"); h.click("With changes"); await h.pick("Continue to start");
	const gate = h.block("release", [{ type: "text", text: "Setup reviewed." }]); h.state.script = [gate.step]; h.click("Create Work");
	await until(() => h.text().includes("Which Pi session"), "conflicting route setup"); h.click("Keep current session");
	try { await gate.entered; assert.match(h.text(), /Working out your learning setup/); assert.doesNotMatch(h.text(), /Set up learning|0 of 0 tasks/); }
	finally { gate.release(); await h.turn(); }
	const state = h.snapshot(), works = Object.values(state.works);
	assert.equal(works.length, 1); assert.notEqual(works[0].id, h.planId); assert.equal(works[0].planId, h.planId); assert.equal(works[0].title, original.title);
	assert.ok(!works[0].history.some((entry) => entry.kind === "message" && entry.who === "You"), "automatic setup does not impersonate the user");
	assert.equal(works[0].profile.driver, "user"); assert.equal(works[0].profile.learning.enabled, true); assert.equal(works[0].profile.create, "with"); assert.deepEqual(works[0].learningGoals, []);
	assert.deepEqual(h.plan().tasks, original.tasks); assert.equal(!!h.plan().closed, false);
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Work out my learning route/);
	assert.ok(Object.values(works[0].contexts).every((context) => !context.participates && context.progress === "idle" && !context.path));
	assert.equal(h.state.editorText, "Keep this unsent draft"); assert.deepEqual(h.errors, []);
});

test("opening and selecting linked tasks is passive; only a deliberate request participates", async (t) => {
	const h = await harness(t, { overview: true });
	await h.pick("1  First"); assert.equal(h.state.contracts.length, 0); assert.equal(h.record().contexts[h.record().selectedContextId].participates, false);
	await h.pick("Choose task"); await h.pick("2  Second");
	assert.equal(h.state.contracts.length, 0); assert.ok(Object.values(h.work().progress).every((progress) => !progress.started));
	await h.say("Start task two explicitly");
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Second/); assert.equal(h.record().contexts[h.record().selectedContextId].participates, true);
	await h.pick("Choose task"); await h.pick("1  First");
	assert.equal(h.state.contracts.length, 1); assert.equal(h.record().contexts[h.record().selectedContextId].participates, false);
	assert.equal(h.session.sessionManager.getSessionName(), "Delivery A");
	const saved = h.snapshot(), file = h.session.sessionFile, messages = [...h.session.messages]; h.state.editorText = "Keep my unsent draft";
	h.click("Manage Work");
	assert.ok(h.draw().map(stripTerminalSequences).some((line) => line.includes("Leave") && line.includes("Finish…") && line.includes("Delete…")), "primary actions share a row");
	assert.match(h.text(), /▏ Leave\s+Finish…\s+Delete…\s+Cancel/); assert.doesNotMatch(h.text(), /Detach|Pause work|Resume work|Stop work/);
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
	assert.match(h.text(), /1  First/); h.key("m"); assert.match(h.text(), /▏ Finish…\s+Delete…\s+Cancel/); assert.doesNotMatch(h.text(), /\bLeave\b/);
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
	h.click("Manage Plan"); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /No current plan/i); assert.equal(h.session.sessionManager.getSessionName(), "My session name");
	assert.deepEqual(h.errors, []);
});

test("report, Work-local task completion and Work finish are three distinct actions", async (t) => {
	const h = await harness(t); await h.say("Finish implementation", [call("ready", "pair_report", report)]);
	assert.equal(h.result("ready").isError, false); assert.equal(h.record().completedTasks, undefined); assert.equal(!!h.plan().closed, false); assert.equal(h.record().status, "open");
	await h.say("What was the commit message?"); assert.match(h.text(), /Complete task/);
	h.key("c"); await h.turn(); assert.deepEqual(h.record().completedTasks, ["1"]); assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false);
	assert.equal(h.state.contracts.length, 2); assert.deepEqual(h.errors, []);
});

for (const choice of ["keep", "escape", "close"] as const) test(`Finish work offers independent Plan closure: ${choice}`, async (t) => {
	const h = await harness(t, { overview: true }), sibling = await h.edit(async (storage) => (await storage.createWork({ title: "Open sibling", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	h.click("Manage Work"); h.key(KEY.right); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /First and Second aren't done\. Finish anyway\?/); assert.equal(h.record().status, "open");
	h.key(KEY.enter); await h.turn();
	const text = h.text().replace(/[│\s]+/g, " "); assert.match(text, /Finish anything else/); assert.match(text, /Finish Work “Open sibling”/); assert.match(text, /Finish Plan/);
	assert.doesNotMatch(text, /canonical|open · active|Close Plan|captured/); assert.ok(!text.includes(sibling.id)); assert.ok(!text.includes(h.workId));
	assert.equal(h.record().status, "finished"); assert.equal(!!h.plan().closed, false);
	if (choice === "keep") await h.pick("Cancel", true); else if (choice === "escape") h.key(KEY.esc);
	else { await h.pick(`Finish Plan “${h.plan().title}”`); await h.pick("Finish", true); }
	await h.turn(); assert.equal(!!h.plan().closed, choice === "close"); assert.equal(h.record().status, "finished"); assert.deepEqual(h.snapshot().works[sibling.id], sibling);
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
	await h.pick("Finish Work “Active sibling”"); await h.pick("Finish Work “Other open sibling”");
	assert.match(h.text(), /● Finish Work “Active sibling”/); assert.match(h.text(), /● Finish Work “Other open sibling”/);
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
	await h.pick("Finish Work “Complete sibling”"); assert.equal(h.snapshot().works[sibling.id].status, "open"); assert.match(h.text(), /● Finish Work “Complete sibling”/);
	await h.pick("Finish", true); assert.equal(h.snapshot().works[sibling.id].status, "finished"); assert.ok(!h.plan().closed);
});

test("a changed linked Work invalidates the final multi-closure choice without partial saves", async (t) => {
	const h = await harness(t, { overview: true }), sibling = await h.edit(async (storage) => (await storage.createWork({ title: "Changing sibling", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	h.click("Manage Work"); await h.pick("Finish…"); h.key(KEY.enter); await h.turn(); await h.pick("Finish Work “Changing sibling”"); await h.pick(`Finish Plan “${h.plan().title}”`); await h.pick("Finish", true);
	await h.edit((storage) => storage.updateWork({ workId: sibling.id, revision: sibling.revision }, { title: "Changed elsewhere" }));
	h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /Linked Work changed during confirmation/); assert.equal(!!h.plan().closed, false); assert.equal(h.snapshot().works[sibling.id].status, "open");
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
	h.key("m"); assert.match(h.text(), /Leave.*Finish.*Delete…/); assert.doesNotMatch(h.text(), /Finish…/); h.key(KEY.right); h.key(KEY.enter); await h.turn();
	assert.equal(h.record().status, "finished"); assert.match(h.text(), /Finish anything else/); assert.deepEqual(h.errors, []);
});

test("the taskless page-bar f finishes on one press without opening Manage", async (t) => {
	const h = await harness(t, { seed: false }), solo = (await h.edit((s) => s.createWork({ title: "Small change" }))).value;
	await h.command(`/pair:start --session ${JSON.stringify({ id: solo.id, ready: true })}`); h.key(KEY.esc); h.key("w");
	await h.say("Deliver the change", [call("ready", "pair_report", report)]); assert.equal(h.result("ready").isError, false);
	assert.match(h.text(), /Finish Work/); h.key("f"); await h.turn();
	assert.equal(h.snapshot().works[solo.id].status, "finished"); assert.deepEqual(h.errors, []);
});

test("a closed Plan still permits fresh eligible linked implementation without reopening it", async (t) => {
	const h = await harness(t);
	await h.edit((storage) => storage.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true));
	await h.say("Continue the linked Work while the Plan stays closed", [call("allowed", "write", { path: "created.txt", content: "created" })]);
	assert.equal(h.result("allowed")?.isError, false, h.text() + h.notices.join("\n")); assert.equal(h.read("created.txt"), "created"); assert.equal(!!h.plan().closed, true);
	assert.equal(h.record().completedTasks, undefined);
});

test("Work Tasks card arrows follow the visual grid with bounded edges", () => {
	const directions = ["left", "right", "up", "down"] as const;
	for (const columns of [1, 2, 3]) {
		const cards: Rect[] = Array.from({ length: 7 }, (_, index) => ({ id: `work-task:${index + 1}`, region: "page", scroll: "work:main",
			x: index % columns * 32 + 1, y: Math.floor(index / columns) * 7 - 21, w: 30, h: 6 }));
		const s = { place: "work", listing: { work: false }, sel: { work: "work-task:1" }, navRects: [
			{ id: "next", region: "page", x: 1, y: -30, w: 30, h: 1 }, ...cards,
			{ id: "work-task:other-panel", region: "page", lane: "side", x: 120, y: -21, w: 20, h: 6 },
		] } as State;
		for (let index = 0; index < cards.length; index++) for (const dir of directions) {
			s.sel.work = cards[index].id;
			move(s, dir);
			const target = dir === "left" ? index % columns ? index - 1 : index
				: dir === "right" ? index % columns < columns - 1 && index + 1 < cards.length ? index + 1 : index
				: dir === "up" ? index >= columns ? index - columns : index
				: index + columns < cards.length ? index + columns : index;
			assert.equal(s.sel.work, cards[target].id, `${columns} columns, card ${index + 1}, ${dir}`);
		}
		if (columns === 3) {
			s.sel.work = "work-task:3";
			s.navRects = cards.map((r, index) => ({ ...r, x: index % 2 * 32 + 1, y: Math.floor(index / 2) * 7 - 21 }));
			move(s, "down"); assert.equal(s.sel.work, "work-task:5", "resize uses the current two-column layout");
		}
	}
});

test("Work task cards remain bounded on scroll and resize; only Enter opens a task", async (t) => {
	const h = await harness(t, { overview: true });
	await h.edit((storage) => storage.appendPlan(freezeAppend(storage.inspect()!, h.planId, h.plan().revision, {
		tasks: ["Third", "Fourth", "Fifth", "Sixth", "Seventh"].map((name) => ({ name, text: `${name} task.`, brief: "Done when: delivered. Start from: the task. Checks: verify." })),
	})));
	for (const width of [38, 64, 130]) for (const rows of [12, 30]) {
		h.resize(rows); const lines = h.draw(width), text = lines.map(stripTerminalSequences);
		assert.ok(lines.length <= rows); assert.ok(lines.every((line) => visibleWidth(line) <= width)); assert.match(text.at(-1)!, /Back/);
	}
	const before = h.snapshot(), open = async (id: number, width: number) => {
		h.text(width); h.key(KEY.enter); await h.turn();
		const binding = h.record().contexts[h.record().selectedContextId].binding;
		assert.ok(binding.kind === "plan-task" && binding.taskId === String(id), `Enter opens task ${id}, not an arrow`);
		h.key("b"); await h.turn(); // Back retains the card just opened.
	};
	h.resize(48); h.text(130);
	h.key(KEY.right); assert.deepEqual(h.snapshot(), before, "arrow focus alone does not change Plan or Work state");
	await open(2, 130); h.key(KEY.right); await open(3, 130); h.key(KEY.right); await open(3, 130);
	h.key(KEY.down); await open(6, 130); h.key(KEY.down); await open(6, 130); // No third-column card in the last row.
	h.key(KEY.left); await open(5, 130);
	h.resize(16); h.text(130); h.key(KEY.down); await open(5, 130); // Offscreen last row lacks a second-column card.
	h.text(80); h.key(KEY.down); await open(7, 80); h.key(KEY.up); await open(5, 80); h.key(KEY.right); await open(6, 80);
	h.key(KEY.down); await open(6, 80); // No second-column card in the last row.
	h.text(58); h.key(KEY.left); await open(6, 58); h.key(KEY.up); await open(5, 58); h.key(KEY.right); await open(5, 58);
	h.key("m"); assert.match(h.text(58), /Leave/, "other Work controls remain reachable by their keys"); h.key(KEY.esc);
	assert.deepEqual(h.plan().tasks, before.plans[h.planId].tasks); assert.equal(h.state.contracts.length, 0);
	assert.ok(Object.values(h.work().progress).every((progress) => !progress.started)); assert.deepEqual(h.errors, []);
});
