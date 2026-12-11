/** Saved Plan questions are passive; submitting answers is the explicit prompt/session boundary. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { harness, KEY, modalWords, until } from "./fixtures/shell.ts";
import { planToken, task, workToken } from "./workspace-fixtures.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const rightChat = (h: Harness) => h.text().split("\n").map((row) => row.split("┆").at(-1)).join(" ").replace(/\s+/g, " ");
const owner = (h: Harness) => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject;
async function preview(t: TestContext) {
	const h = await harness(t);
	const plan = (await h.edit((storage) => storage.createPlan({ title: "Plan export polish", goal: "Readable exports", tasks: [
		{ id: "1", name: "Metadata", text: "Choose which metadata to show.", questions: [{ id: "Q1", q: "Which details should be emphasized?", options: ["A concise summary with optional details", "All metadata visible by default"] }] },
		{ id: "2", name: "Other task", text: "Unrelated task.", questions: [] },
	] }))).value;
	await h.command(`/pair:start ${plan.id}`); await h.pick("1  Metadata");
	return { h, plan };
}

test("Plan preview shows inline questions and choices without claiming or changing anything", async (t) => {
	const { h } = await preview(t), session = h.session, overlay = h.pair, before = h.snapshot();
	h.state.editorText = "Unsent draft";
	for (const width of [90, 130, 200]) {
		assert.match(h.text(width), /Send to Plan/); assert.match(h.text(width), /Questions/);
		assert.match(h.text(width), /Which details/);
		assert.match(h.text(width), /All metadata/);
		assert.match(h.text(width), /0 of 1 answered/);
	}
	assert.equal(h.session, session); assert.equal(h.pair, overlay); assert.equal(owner(h), h.workId);
	assert.equal(h.state.editorText, "Unsent draft"); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});

for (const trigger of ["button", "keyboard"] as const) test(`preview Questions via ${trigger} stays inline without a session choice`, async (t) => {
	const { h } = await preview(t), session = h.session, before = h.snapshot();
	if (trigger === "button") await h.pick("Questions"); else { h.key("?"); await h.turn(); }
	assert.doesNotMatch(h.text(), /Which Pi session/); assert.match(h.text(), /Which details should be emphasized/);
	assert.equal(h.session, session); assert.equal(owner(h), h.workId);
	assert.equal(h.state.contracts.length, 0);
	assert.match(h.text(), /Send to Plan/); assert.match(h.text(), /0 of 1 answered/);
	assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});

for (const choice of ["Keep current session", "Start new session"] as const) test(`preview Submit answers resumes the captured task after ${choice}`,  async (t) => {
	const { h, plan } = await preview(t), session = h.session, original = h.plan(), work = h.record();
	assert.doesNotMatch(h.text(), /Which Pi session/);
	await until(() => /○ Which details/.test(h.text()), "inline saved questions");
	assert.equal(h.session, session); assert.equal(owner(h), h.workId);
	assert.match(h.text(), /Which details should be emphasized/); assert.equal(h.state.contracts.length, 0);
	assert.equal(h.snapshot().plans[plan.id].tasks[0].questions[0].answer, undefined);
	await h.pick("A concise summary", true);
	await until(() => h.text().includes("1 answer not submitted yet"), "saved, unsubmitted answer"); assert.equal(h.state.contracts.length, 0);
	assert.equal(h.session, session); assert.equal(owner(h), h.workId);
	const saved = h.snapshot();
	await h.pick("Submit answers", true);
	assert.match(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.snapshot(), saved); assert.equal(owner(h), h.workId);
	assert.deepEqual(h.snapshot().plans[plan.id].tasks[0].pendingAnswers, { Q1: null });
	await h.pick("Cancel"); assert.match(h.text(), /1 answer not submitted yet/);
	await h.pick("Submit answers", true); await h.pick(choice);
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming, "task answer followup"); await h.turn();
	assert.equal(h.session === session, choice === "Keep current session"); assert.equal(owner(h), plan.id);
	assert.equal(h.snapshot().plans[plan.id].tasks[0].questions[0].answer, "A concise summary with optional details");
	assert.equal(h.snapshot().plans[plan.id].tasks[0].pendingAnswers, undefined);
	assert.match(h.state.contracts[0], /Answered 1 question/); assert.match(h.state.contracts[0], /task 1/i);
	assert.deepEqual(h.snapshot().plans[plan.id].tasks[1], plan.tasks[1]);
	assert.deepEqual(h.plan(), original); assert.deepEqual(h.record(), work); assert.deepEqual(h.errors, []);
});

test("a saved answer changed during the session choice refuses the stale Submit without losing pending state", async (t) => {
	const { h, plan } = await preview(t);
	await h.pick("A concise summary", true);
	await h.pick("Submit answers", true); assert.match(h.text(), /Which Pi session/);
	await h.edit((storage) => storage.answerPlanQuestions(planToken(storage.inspect()!.plans[plan.id]), "1", { Q1: "All metadata visible by default" }));
	await h.pick("Keep current session");
	assert.equal(h.state.contracts.length, 0); assert.equal(h.snapshot().plans[plan.id].tasks[0].questions[0].answer, "All metadata visible by default");
	assert.deepEqual(h.snapshot().plans[plan.id].tasks[0].pendingAnswers, { Q1: null }); assert.deepEqual(h.errors, []);
});

test("finished Plan preview keeps questions read-only without a session choice", async (t) => {
	const { h, plan } = await preview(t);
	await h.edit((storage) => storage.setPlanClosed({ planId: plan.id, revision: plan.revision }, true));
	assert.match(h.text(), /Pi \(finished Plan\)/);
	assert.match(h.text(), /Questions/); assert.match(h.text(), /Which details should be emphasized/);
	h.key("?"); await h.turn();
	assert.doesNotMatch(h.text(), /Which Pi session|submit answers/);
	assert.equal(h.snapshot().plans[plan.id].tasks[0].questions[0].answer, undefined);
	assert.equal(owner(h), h.workId); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

async function readyPreview(t: TestContext, editor = false) {
	const h = await harness(t, { editor });
	const plan = (await h.edit((storage) => storage.createPlan({ title: "Saved passive Plan", goal: "Only displayed actions target this Plan", tasks: [task()] }))).value;
	await h.command(`/pair:start ${plan.id}`);
	return { h, plan };
}

test("saved unused Plan overview opens its own file and closes, reopens and deletes without adopting it", async (t) => {
	// Exercise Pair's reader explicitly; a connected editor may open the file instead.
	const { h, plan } = await readyPreview(t), session = h.session, original = h.plan(), work = h.record();
	h.state.editorText = "Unsent Work draft";
	assert.match(rightChat(h), /Preview/); assert.match(h.text(), /Saved passive Plan/);
	assert.match(h.nativeDock(), /Send to Plan · Saved passive Plan/);
	h.key("m"); h.click("Plan file"); await h.pick("View plan file");
	await until(() => h.text().includes("Plan file · Saved passive Plan"), "Plan file reader");
	assert.match(h.text(), /Plan file · Saved passive Plan/);
	assert.ok(modalWords(h.text()).replace(/\s+/g, "").includes(`${plan.id}.md`), "reader shows the displayed Plan's file even when its path wraps");
	assert.match(h.text(), /Saved passive Plan/); h.key(KEY.esc);
	assert.equal(owner(h), h.workId); assert.equal(h.session, session); assert.equal(h.state.editorText, "Unsent Work draft");
	h.key("m"); assert.match(h.text(), /finish plan/); h.key(KEY.right); h.key(KEY.enter); await h.turn();
	assert.equal(h.snapshot().plans[plan.id].closed, true); assert.match(h.text(), /Preview/); assert.match(h.text(), /Plan finished/);
	assert.match(h.nativeDock(), /Send to Pi \(finished Plan\)/);
	assert.doesNotMatch(h.text(), /Pair can add and reword tasks/);
	h.key("m"); await h.pick("Reopen Plan"); assert.equal(h.snapshot().plans[plan.id].closed, false);
	h.key("m"); h.click("Delete"); await h.pick("Delete Plan…"); assert.match(h.text(), /Delete Saved passive Plan/);
	h.key(KEY.enter); await h.turn();
	assert.equal(h.snapshot().plans[plan.id], undefined);
	assert.deepEqual(h.plan(), original); assert.deepEqual(h.record(), work);
	assert.equal(owner(h), h.workId); assert.equal(h.session, session); assert.equal(h.state.editorText, "Unsent Work draft");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("an eligible displayed Plan creates linked Work only after explicit setup", async (t) => {
	const { h, plan } = await readyPreview(t), original = h.plan(), previous = h.record(), session = h.session;
	h.state.editorText = "Keep this draft";
	h.click("new Work", true); assert.match(h.text(), /New work/); assert.match(h.text(), /Work name/);
	assert.equal(owner(h), h.workId); assert.equal(h.session, session); assert.equal(Object.keys(h.snapshot().works).length, 1);
	await h.pick("Continue to profile"); await h.pick("Continue to start"); await h.pick("Start work"); assert.match(h.text(), /Which Pi session/); await h.pick("Cancel"); await h.turn();
	const linked = Object.values(h.snapshot().works).filter((work) => work.planId === plan.id);
	assert.equal(linked.length, 1); assert.equal(owner(h), h.workId); assert.equal(h.session, session);
	assert.doesNotMatch(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.plan(), original); assert.deepEqual(h.record(), previous);
	assert.equal(h.state.editorText, "Keep this draft"); assert.deepEqual(h.errors, []);
});

test("used Plan overview actions act on the displayed Plan or explain unavailable deletion", async (t) => {
	const h = await harness(t), session = h.session, work = h.record();
	await h.command(`/pair:start ${h.planId}`);
	assert.match(rightChat(h), /Preview/); assert.match(rightChat(h), /Plan in use/);
	assert.match(rightChat(h), /Task edits and new drafts are shared with linked Works/); assert.match(h.text(), /edit plan/);
	// A single saved user prompt is already a conversation, even when browsing from Work with no reply.
	await h.edit((store) => store.rememberPlan(h.planId, [{ id: "outline-prompt", time: 10, who: "You", text: "Outline tasks" }]));
	assert.match(rightChat(h), /Outline tasks/); assert.doesNotMatch(rightChat(h), /Preview|Talk about|Plan in use|Task edits and new drafts/);
	h.draw(38); h.key("]"); assert.match(h.text(38), /Outline tasks/); assert.doesNotMatch(h.text(38), /No messages yet/); h.key(KEY.esc);
	assert.match(h.nativeDock(), /Send to Plan/);
	assert.match(h.text(), /new Work/);
	h.key("m"); h.click("Delete"); await h.pick("Delete Plan…");
	assert.match(h.text(), /Works are linked/); assert.match(h.text(), /Delivery A/); assert.doesNotMatch(h.text(), /Detach|canonical/); h.key(KEY.esc);
	assert.ok(h.snapshot().plans[h.planId]); assert.equal(owner(h), h.workId);
	h.key("m"); h.key(KEY.right); h.key(KEY.enter); await h.turn();
	assert.equal(h.snapshot().plans[h.planId].closed, true); assert.match(rightChat(h), /Outline tasks/);
	assert.doesNotMatch(rightChat(h), /Prompts open Pi|Talk about|Plan in use/); assert.match(h.nativeDock(), /Send to Pi \(finished Plan\)/);
	h.key("m"); await h.pick("Reopen Plan"); assert.equal(h.snapshot().plans[h.planId].closed, false);
	const sending = h.session.prompt("Discuss the linked Plan");
	await until(() => h.text().includes("Which Pi session"), "explicit used-Plan session choice");
	assert.match(modalWords(h.text()), /Send to Plan · Flow/); assert.match(modalWords(h.text()), /leaves Work · Delivery A saved/);
	await h.pick("Cancel"); await sending; await h.turn();
	assert.equal(h.state.editorText, "Discuss the linked Plan");
	assert.deepEqual(h.record(), work); assert.equal(h.session, session); assert.equal(owner(h), h.workId);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("finishing the current Plan releases its session without discarding the draft or Plan", async t => {
	const h = await harness(t, { place: "plan" }), tasks = h.plan().tasks, session = h.session;
	assert.equal(owner(h), h.planId); h.state.editorText = "Keep this draft";
	h.key("m"); h.click("Finish"); await h.pick("Finish Plan");
	assert.equal(h.plan().closed, true); assert.deepEqual(h.plan().tasks, tasks); assert.equal(owner(h), undefined);
	h.key("h"); assert.match(h.text(), /Finished/); assert.doesNotMatch(h.text(), /\[Current\]/);
	assert.equal(h.session, session); assert.equal(h.state.editorText, "Keep this draft"); assert.deepEqual(h.errors, []);
});

test("Plan Manage shares lifecycle controls, preserves linked Works and refuses their deletion", async (t) => {
	const h = await harness(t), session = h.session, original = h.record(), contracts = h.state.contracts.length;
	const [other, finished] = await h.edit(async (storage) => {
		const a = (await storage.createWork({ title: "Other open sibling", plan: planToken(storage.inspect()!.plans[h.planId]) })).value;
		const b = (await storage.createWork({ title: "Finished sibling", plan: planToken(storage.inspect()!.plans[h.planId]) })).value;
		await storage.updateWork(workToken(b), { status: "finished" });
		return [a.id, b.id];
	});
	await h.command(`/pair:start ${h.planId}`);
	h.key("m");
	const dialogText = () => h.text(180).split("\n").map((line) => line.split("│")[1]?.trim()).filter(Boolean).join(" ");
	const impact = dialogText();
	assert.match(impact, /Flow/); assert.match(impact, /Finish/); assert.match(impact, /Delete/);
	for (const id of [h.workId, other, finished]) assert.ok(!impact.includes(id));
	assert.doesNotMatch(impact, /canonical|open · active|captured|Tasks needing|Close Plan/);
	h.key(KEY.right); h.key(KEY.enter); await h.turn();
	assert.equal(h.plan().closed, true); assert.deepEqual(h.record(), original); assert.equal(owner(h), h.workId);
	h.key("m"); await h.pick("Reopen Plan");
	assert.equal(!!h.plan().closed, false); assert.deepEqual(h.record(), original); assert.equal(h.session, session); assert.equal(h.state.contracts.length, contracts);
	h.key("m"); h.click("Delete"); await h.pick("Delete Plan…");
	const denied = dialogText();
	for (const name of ["Delivery A", "Other open sibling", "Finished sibling"]) assert.match(denied, new RegExp(name));
	assert.match(denied, /Works are linked/); assert.doesNotMatch(denied, /Detach|canonical/); h.key(KEY.esc);
	await h.edit(async (storage) => {
		for (const id of [h.workId, other, finished]) {
			const state = storage.inspect()!;
			await storage.deleteWork(workToken(state.works[id]));
		}
	});
	h.key("m"); h.click("Delete"); await h.pick("Delete Plan…"); assert.match(h.text(), /Delete this Plan and its Pair conversation/);
	h.key(KEY.enter); await h.turn();
	assert.equal(h.snapshot().plans[h.planId], undefined); assert.equal(h.state.contracts.length, contracts);
	assert.equal(h.snapshot().works[h.workId], undefined); assert.deepEqual(h.errors, []);
});

test("a used Plan browsed from unrelated Work does not offer additions without a linked owner", async (t) => {
	const { h, plan } = await readyPreview(t), session = h.session, original = h.record();
	await h.edit((storage) => storage.createWork({ title: "Elsewhere", plan: planToken(storage.inspect()!.plans[plan.id]) }));
	assert.match(rightChat(h), /Plan in use/); assert.match(rightChat(h), /Task edits and new drafts/); assert.match(rightChat(h), /shared with linked Works/);
	assert.doesNotMatch(h.text(), /\bAdd task\b/);
	h.state.editorText = "Unsent unrelated draft";
	h.click("new Work"); assert.match(h.text(), /New work/); assert.match(h.text(), /Name this Work/);
	assert.equal(owner(h), h.workId); h.key(KEY.esc);
	assert.equal(owner(h), h.workId); assert.equal(h.session, session);
	assert.equal(h.state.editorText, "Unsent unrelated draft"); assert.deepEqual(h.record(), original);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("an active used Plan invites shared revision, while a closed Plan does not promise editing", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit((storage) => storage.createWork({ title: "Linked", plan: planToken(storage.inspect()!.plans[h.planId]) }));
	assert.match(rightChat(h), /Task edits and new drafts are shared/); assert.match(rightChat(h), /Accept new tasks before starting them in a Work/); assert.doesNotMatch(rightChat(h), /task IDs|revisions/);
	const plan = h.snapshot().plans[h.planId];
	await h.edit((storage) => storage.setPlanClosed(planToken(plan), true));
	assert.match(h.text(), /Plan finished/); assert.match(rightChat(h), /Plan in use/);
	assert.match(rightChat(h), /Prompts open Pi, not Plan drafting/); assert.match(rightChat(h), /before editing; New task can reopen only this Plan/);
	assert.doesNotMatch(h.text(), /Edit plan/);
	assert.equal(owner(h), h.planId); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const closed of [false, true]) test(`preview prompt on ${closed ? "closed" : "open"} Plan requires a session and Cancel restores native input`, async (t) => {
	const { h, plan } = await readyPreview(t), session = h.session;
	if (closed) await h.edit((storage) => storage.setPlanClosed({ planId: plan.id, revision: plan.revision }, true));
	const current = h.snapshot();
	assert.match(h.text(), /Preview/); assert.match(h.nativeDock(), closed ? /Send to Pi \(finished Plan\)/ : /Send to Plan/);
	const sending = h.session.prompt("Discuss the displayed Plan");
	await until(() => h.text().includes("Which Pi session"), "explicit preview session choice");
	assert.match(modalWords(h.text()), /Plan · Saved passive Plan/);
	assert.equal(!!h.snapshot().plans[plan.id].closed, closed, "starting discussion never reopens the Plan");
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
	assert.match(rightChat(h), /Discuss this saved Plan/); assert.doesNotMatch(rightChat(h), /Talk about|Pair can reword|Pair can add/);
	assert.doesNotMatch(h.text(), /╌╌ Activity|Task draft saved/);
	assert.deepEqual(h.snapshot().plans[plan.id], saved); assert.deepEqual(h.record(), work);
	assert.deepEqual(h.errors, []);
});
