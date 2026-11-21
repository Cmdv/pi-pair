/** Passive Plan browsing must retain questions; answering is the explicit session boundary. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { harness, KEY, until } from "./fixtures/shell.ts";
import { planToken, task, workToken } from "./workspace-fixtures.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const owner = (h: Harness) => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject;
async function preview(t: TestContext) {
	const h = await harness(t);
	const plan = (await h.edit((storage) => storage.createPlan({ title: "Plan export polish", goal: "Readable exports", tasks: [
		{ id: "1", name: "Choose metadata", text: "Choose which metadata to show.", questions: [{ id: "Q1", q: "Which details should be emphasized?", options: ["A concise summary with optional details", "All metadata visible by default"] }] },
		{ id: "2", name: "Keep other task", text: "Unrelated task.", questions: [] },
	] }))).value;
	await h.command(`/pair:start ${plan.id}`); await h.pick("1  Choose metadata");
	return { h, plan };
}

test("Plan preview shows saved questions, choices and Answer without claiming or changing anything", async (t) => {
	const { h } = await preview(t), session = h.session, overlay = h.pair, before = h.snapshot();
	h.state.editorText = "Unsent draft";
	for (const width of [90, 130, 200]) {
		assert.match(h.text(width), /Choose session for Plan task 1/); assert.match(h.text(width), /Question Q1/);
		assert.match(h.text(width), /Which details should be emphasized/);
		assert.doesNotMatch(h.text(width), /Not answered|All metadata visible by default|Questions & answers/);
		assert.match(h.text(width), /Answer question/);
	}
	assert.equal(h.session, session); assert.equal(h.pair, overlay); assert.equal(owner(h), h.workId);
	assert.equal(h.state.editorText, "Unsent draft"); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});

for (const trigger of ["button", "keyboard"] as const) test(`preview Answer via ${trigger} asks for a session, and Cancel is passive`, async (t) => {
	const { h } = await preview(t), session = h.session, before = h.snapshot();
	if (trigger === "button") await h.pick("Answer question"); else { h.key("?"); await h.turn(); }
	assert.match(h.text(), /Which Pi session/); assert.equal(h.session, session); assert.equal(owner(h), h.workId);
	assert.equal(h.state.contracts.length, 0); await h.pick("Cancel");
	assert.match(h.text(), /Choose session for Plan task 1/); assert.match(h.text(), /Answer question/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const choice of ["Keep current session", "Start new session"] as const) test(`preview Answer resumes the captured task after ${choice}`, async (t) => {
	const { h, plan } = await preview(t), session = h.session, original = h.plan(), work = h.record();
	await h.pick("Answer question"); await h.pick(choice);
	await until(() => /\d ☐ Q\d/.test(h.text()), "answer dialog after explicit session choice");
	assert.equal(h.session === session, choice === "Keep current session"); assert.equal(owner(h), plan.id);
	assert.match(h.text(), /Which details should be emphasized/); assert.equal(h.state.contracts.length, 0);
	assert.equal(h.snapshot().plans[plan.id].tasks[0].questions[0].answer, undefined);
	await h.pick("A concise summary with optional details", true);
	await until(() => h.text().includes("Send answers"), "answer review"); assert.equal(h.state.contracts.length, 0, "a saved answer is not sent until Send answers");
	await h.pick("Send answers");
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming, "task answer followup"); await h.turn();
	assert.equal(h.snapshot().plans[plan.id].tasks[0].questions[0].answer, "A concise summary with optional details");
	assert.match(h.state.contracts[0], /Answered 1 question/); assert.match(h.state.contracts[0], /task 1/i);
	assert.deepEqual(h.snapshot().plans[plan.id].tasks[1], plan.tasks[1]);
	assert.deepEqual(h.plan(), original); assert.deepEqual(h.record(), work); assert.deepEqual(h.errors, []);
});

test("closed Plan preview still shows choices but cannot open Answer through its button or hotkey", async (t) => {
	const { h, plan } = await preview(t);
	await h.edit((storage) => storage.setPlanClosed({ planId: plan.id, revision: plan.revision }, true));
	assert.match(h.text(), /Pi \(closed Plan\)/);
	assert.match(h.text(), /Question Q1/); assert.match(h.text(), /Which details should be emphasized/);
	assert.doesNotMatch(h.text(), /Answer question/); h.key("?"); await h.turn();
	assert.doesNotMatch(h.text(), /Which Pi session|Question 1 of/);
	assert.equal(owner(h), h.workId); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

async function readyPreview(t: TestContext, editor = false) {
	const h = await harness(t, { editor });
	const plan = (await h.edit((storage) => storage.createPlan({ title: "Saved passive Plan", goal: "Only displayed actions target this Plan", tasks: [task()] }))).value;
	await h.command(`/pair:start ${plan.id}`);
	return { h, plan };
}

test("saved unused Plan overview opens its own file and closes, reopens and deletes without adopting it", async (t) => {
	const { h, plan } = await readyPreview(t, true), session = h.session, original = h.plan(), work = h.record();
	h.state.editorText = "Unsent Work draft";
	assert.match(h.text(), /Preview · Pi session unchanged/); assert.match(h.text(), /Saved passive Plan/);
	assert.match(h.nativeDock(), /Choose session for Plan/);
	h.click("More"); await h.pick("View plan file");
	assert.match(h.text(), /Plan file · Saved passive Plan/);
	assert.match(h.text(), new RegExp(`${plan.id}\\.md`));
	assert.match(h.text(), /Only displayed actions target this Plan/); h.key(KEY.esc);
	assert.equal(owner(h), h.workId); assert.equal(h.session, session); assert.equal(h.state.editorText, "Unsent Work draft");
	h.click("More"); await h.pick("Close plan"); assert.match(h.text(), /Close Plan separately/); h.click("Close Plan", true); await h.turn();
	assert.equal(h.snapshot().plans[plan.id].closed, true); assert.match(h.text(), /Preview/); assert.match(h.text(), /Plan closed/);
	assert.match(h.nativeDock(), /Choose session for Pi \(closed Plan\)/);
	assert.doesNotMatch(h.text(), /Pair can add and reword tasks/);
	h.click("Reopen plan"); await h.turn(); assert.equal(h.snapshot().plans[plan.id].closed, false);
	h.click("More"); await h.pick("Delete plan"); assert.match(h.text(), /Delete Saved passive Plan/);
	h.click("Delete plan", true); await h.turn();
	assert.equal(h.snapshot().plans[plan.id], undefined);
	assert.deepEqual(h.plan(), original); assert.deepEqual(h.record(), work);
	assert.equal(owner(h), h.workId); assert.equal(h.session, session); assert.equal(h.state.editorText, "Unsent Work draft");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("an eligible displayed Plan creates linked Work only after explicit setup", async (t) => {
	const { h, plan } = await readyPreview(t), original = h.plan(), previous = h.record(), session = h.session;
	h.state.editorText = "Keep this draft";
	h.click("Create new work"); assert.match(h.text(), /New work · Profile/);
	assert.equal(owner(h), h.workId); assert.equal(h.session, session); assert.equal(Object.keys(h.snapshot().works).length, 1);
	await h.pick("Continue to start"); await h.pick("Keep current session"); await h.turn();
	const linked = Object.values(h.snapshot().works).filter((work) => work.planId === plan.id);
	assert.equal(linked.length, 1); assert.equal(owner(h), linked[0].id); assert.equal(h.session, session);
	assert.deepEqual(h.plan(), original); assert.deepEqual(h.record(), previous);
	assert.equal(h.state.editorText, "Keep this draft"); assert.deepEqual(h.errors, []);
});

test("used Plan overview actions act on the displayed Plan or explain unavailable deletion", async (t) => {
	const h = await harness(t), session = h.session, work = h.record();
	await h.command(`/pair:start ${h.planId}`);
	assert.match(h.text(), /Preview · Pi session unchanged/); assert.match(h.text(), /Plan in use/);
	assert.match(h.text(), /Task revisions and draft additions are shared immediately with linked Works/); assert.match(h.text(), /Edit plan/);
	assert.match(h.nativeDock(), /Choose session for Plan/);
	assert.match(h.text(), /Create new work/);
	h.click("More"); await h.pick("Delete plan");
	assert.match(h.text(), /Detach every linked Work explicitly before deleting this Plan/); assert.match(h.text(), /Delivery A \(open/); h.key(KEY.esc);
	assert.ok(h.snapshot().plans[h.planId]); assert.equal(owner(h), h.workId);
	h.click("More"); await h.pick("Close plan"); h.click("Close Plan", true); await h.turn();
	assert.equal(h.snapshot().plans[h.planId].closed, true); assert.match(h.text(), /Plan closed/);
	assert.match(h.text(), /Plan in use/); assert.match(h.nativeDock(), /Choose session for Pi \(closed Plan\)/);
	h.click("Reopen plan"); await h.turn(); assert.equal(h.snapshot().plans[h.planId].closed, false);
	const sending = h.session.prompt("Discuss the linked Plan");
	await until(() => h.text().includes("Which Pi session"), "explicit used-Plan session choice");
	assert.match(h.text(), /Edit Flow/); assert.match(h.text(), /definitions are shared with linked Works/);
	await h.pick("Cancel"); await sending; await h.turn();
	assert.equal(h.state.editorText, "Discuss the linked Plan");
	assert.deepEqual(h.record(), work); assert.equal(h.session, session); assert.equal(owner(h), h.workId);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("preview closure discloses every linked status, and deletion names every blocker until detached", async (t) => {
	const h = await harness(t), session = h.session, original = h.record(), contracts = h.state.contracts.length;
	const [paused, finished] = await h.edit(async (storage) => {
		const a = (await storage.createWork({ title: "Paused sibling", plan: planToken(storage.inspect()!.plans[h.planId]) })).value;
		const b = (await storage.createWork({ title: "Finished sibling", plan: planToken(storage.inspect()!.plans[h.planId]) })).value;
		await storage.updateWork(workToken(a), { status: "paused" });
		await storage.updateWork(workToken(b), { status: "finished" });
		return [a.id, b.id];
	});
	await h.command(`/pair:start ${h.planId}`);
	h.click("More"); await h.pick("Close plan");
	const impact = h.text(180).replace(/[│\s]+/g, " ");
	for (const [id, name, status] of [[h.workId, "Delivery A", "open"], [paused, "Paused sibling", "paused"], [finished, "Finished sibling", "finished"]]) {
		assert.match(impact, new RegExp(name)); assert.match(impact, new RegExp(id)); assert.match(impact, new RegExp(status === "open" ? "open · active" : `\\(${status},`));
	}
	assert.match(impact, /can continue eligible implementation without reopening/);
	h.click("Close Plan", true); await h.turn();
	assert.equal(h.plan().closed, true); assert.deepEqual(h.record(), original); assert.equal(owner(h), h.workId);
	h.click("Reopen plan"); await h.turn();
	assert.equal(!!h.plan().closed, false); assert.deepEqual(h.record(), original); assert.equal(h.session, session); assert.equal(h.state.contracts.length, contracts);
	h.click("More"); await h.pick("Delete plan");
	const denied = h.text(180).replace(/[│\s]+/g, " ");
	for (const [id, name, status] of [[h.workId, "Delivery A", "open"], [paused, "Paused sibling", "paused"], [finished, "Finished sibling", "finished"]]) {
		assert.match(denied, new RegExp(name)); assert.match(denied, new RegExp(`\\(${status}, ${id}\\)`));
	}
	assert.match(denied, /Detach every linked Work explicitly/); h.key(KEY.esc);
	await h.edit(async (storage) => {
		for (const id of [h.workId, paused, finished]) {
			const state = storage.inspect()!;
			await storage.detachWork(workToken(state.works[id]), planToken(state.plans[h.planId]));
		}
	});
	h.click("More"); await h.pick("Delete plan"); assert.match(h.text(), /Delete this canonical Plan only/);
	await h.pick("Delete plan"); await h.turn();
	assert.equal(h.snapshot().plans[h.planId], undefined); assert.equal(h.state.contracts.length, contracts);
	assert.ok(h.snapshot().works[h.workId]); assert.deepEqual(h.errors, []);
});

test("a used Plan browsed from unrelated Work does not offer additions without a linked owner", async (t) => {
	const { h, plan } = await readyPreview(t), session = h.session, original = h.record();
	await h.edit((storage) => storage.createWork({ title: "Elsewhere", plan: planToken(storage.inspect()!.plans[plan.id]) }));
	assert.match(h.text(), /Plan in use/); assert.match(h.text(), /draft additions are shared immediately with linked Works/);
	assert.doesNotMatch(h.text(), /\bAdd task\b/);
	h.state.editorText = "Unsent unrelated draft";
	h.click("Create new work"); assert.match(h.text(), /New work · Profile/);
	assert.equal(owner(h), h.workId); h.key(KEY.esc);
	assert.equal(owner(h), h.workId); assert.equal(h.session, session);
	assert.equal(h.state.editorText, "Unsent unrelated draft"); assert.deepEqual(h.record(), original);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("an active used Plan invites shared revision, while a closed Plan does not promise editing", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit((storage) => storage.createWork({ title: "Linked", plan: planToken(storage.inspect()!.plans[h.planId]) }));
	h.key("]"); assert.match(h.text(), /Task revisions and draft additions are shared immediately/); assert.match(h.text(), /new tasks need Accept/); assert.match(h.text(), /Plan-level reorder keeps task IDs/);
	const plan = h.snapshot().plans[h.planId];
	await h.edit((storage) => storage.setPlanClosed(planToken(plan), true));
	assert.match(h.text(), /Plan closed/); assert.match(h.text(), /Plan in use/);
	assert.match(h.text(), /Talk about the plan in Pi/); assert.match(h.text(), /before editing; Add task can reopen only this Plan/);
	assert.doesNotMatch(h.text(), /Edit plan/);
	assert.equal(owner(h), h.planId); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const closed of [false, true]) test(`preview prompt on ${closed ? "closed" : "open"} Plan requires a session and Cancel restores native input`, async (t) => {
	const { h, plan } = await readyPreview(t), session = h.session;
	if (closed) await h.edit((storage) => storage.setPlanClosed({ planId: plan.id, revision: plan.revision }, true));
	const current = h.snapshot();
	assert.match(h.text(), /Preview/); assert.match(h.nativeDock(), closed ? /Choose session for Pi \(closed Plan\)/ : /Choose session for Plan/);
	const sending = h.session.prompt("Discuss the displayed Plan");
	await until(() => h.text().includes("Which Pi session"), "explicit preview session choice");
	if (closed) { assert.match(h.text(), /This Plan is closed/); assert.match(h.text(), /reopen it before/); assert.match(h.text(), /editing tasks/); }
	assert.equal(owner(h), h.workId); await h.pick("Cancel"); await sending; await h.turn();
	assert.equal(h.state.editorText, "Discuss the displayed Plan"); assert.deepEqual(h.snapshot(), current);
	assert.equal(owner(h), h.workId); assert.equal(h.session, session); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.errors, []);
});

test("submitting preview input adopts the displayed Plan only after the explicit session choice", async (t) => {
	const { h, plan } = await readyPreview(t), session = h.session, work = h.record(), saved = h.snapshot().plans[plan.id];
	h.state.script = [[]]; const sending = h.session.prompt("Discuss this saved Plan");
	await until(() => h.text().includes("Which Pi session"), "explicit Plan session choice");
	assert.equal(owner(h), h.workId); assert.equal(h.state.contracts.length, 0);
	await h.pick("Keep current session"); await sending;
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming, "submitted Plan discussion"); await h.turn();
	assert.equal(h.session, session); assert.equal(owner(h), plan.id);
	assert.match(h.state.contracts[0], /Discuss this saved Plan/);
	assert.deepEqual(h.snapshot().plans[plan.id], saved); assert.deepEqual(h.record(), work);
	assert.deepEqual(h.errors, []);
});
