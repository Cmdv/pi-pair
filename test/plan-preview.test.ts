/** Passive Plan browsing must retain questions; answering is the explicit session boundary. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { harness, until } from "./fixtures/shell.ts";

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
		assert.match(h.text(width), /Preview/); assert.match(h.text(width), /Which details should be emphasized/);
		assert.match(h.text(width), /A concise summary/); assert.match(h.text(width), /All metadata visible by default/);
		assert.match(h.text(width), /Not answered/); assert.match(h.text(width), /Answer question/);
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
	assert.match(h.text(), /Preview/); assert.match(h.text(), /Answer question/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const choice of ["Keep current session", "Start new session"] as const) test(`preview Answer resumes the captured task after ${choice}`, async (t) => {
	const { h, plan } = await preview(t), session = h.session, original = h.plan(), work = h.record();
	await h.pick("Answer question"); await h.pick(choice);
	await until(() => h.text().includes("Question 1 of 1"), "answer dialog after explicit session choice");
	assert.equal(h.session === session, choice === "Keep current session"); assert.equal(owner(h), plan.id);
	assert.match(h.text(), /Which details should be emphasized/); assert.equal(h.state.contracts.length, 0);
	assert.equal(h.snapshot().plans[plan.id].tasks[0].questions[0].answer, undefined);
	await h.pick("A concise summary with optional details", true);
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming, "task answer followup"); await h.turn();
	assert.equal(h.snapshot().plans[plan.id].tasks[0].questions[0].answer, "A concise summary with optional details");
	assert.match(h.state.contracts[0], /Answered 1 question/); assert.match(h.state.contracts[0], /task 1/i);
	assert.deepEqual(h.snapshot().plans[plan.id].tasks[1], plan.tasks[1]);
	assert.deepEqual(h.plan(), original); assert.deepEqual(h.record(), work); assert.deepEqual(h.errors, []);
});

test("closed Plan preview still shows choices but cannot open Answer through its button or hotkey", async (t) => {
	const { h, plan } = await preview(t);
	await h.edit((storage) => storage.setPlanClosed({ planId: plan.id, revision: plan.revision }, true));
	assert.match(h.text(), /Plan closed/); assert.match(h.text(), /A concise summary/);
	assert.doesNotMatch(h.text(), /Answer question/); h.key("?"); await h.turn();
	assert.doesNotMatch(h.text(), /Which Pi session|Question 1 of/);
	assert.equal(owner(h), h.workId); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
