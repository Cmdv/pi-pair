/** Browsing is passive; first prompts and destination changes choose where to run. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { workRecord } from "../src/app/workspace.ts";
import { task } from "./workspace-fixtures.ts";
import { navigation } from "./fixtures/navigation.ts";
import { harness, KEY, call, modalWords, textOf, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const owner = (h: Harness) => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject;
const messages = (h: Harness, text: string) => h.session.messages.filter((message) => message.role === "user").filter((message) => textOf(message).trimEnd() === text);

test("same-project Plan/Work browsing retains the overlay, native session, owner and unsent draft", async (t) => {
	const e = await navigation(t), { h } = e, before = h.snapshot(), session = h.session, overlay = h.pair;
	h.state.editorText = "Unsent original draft 界";
	for (const id of [e.beta, e.otherPlan, e.solo, h.planId, h.workId]) {
		await h.command(`/pair:start ${id}`);
		assert.equal(h.session, session); assert.equal(h.pair, overlay); assert.equal(h.shown(), true);
		assert.equal(owner(h), h.workId); assert.equal(h.state.editorText, "Unsent original draft 界");
		assert.doesNotMatch(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, 0);
	}
	assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});

test("another Work shows its saved tasks and conversation without starting anything", async (t) => {
	const e = await navigation(t), { h } = e, before = h.snapshot().works[e.beta];
	await h.command(`/pair:start ${e.beta}`);
	assert.doesNotMatch(h.text(), /Browsing only|Read only|Open work/); assert.match(h.text(), /1 First/);
	await h.pick("1  First");
	assert.match(h.text().split("\n").map((row) => row.split("┆").at(-1)).join(" ").replace(/▐/g, "").replace(/\s+/g, " "), /Beta's independently saved draft discussion/);
	assert.equal(owner(h), h.workId); assert.deepEqual(h.snapshot().works[e.beta], before);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
	await h.say("Keep this task draft");
	assert.match(h.text(), /Which Pi session/); assert.equal(h.state.seen.length, 0);
	await h.pick("Cancel"); assert.equal(h.state.editorText, "Keep this task draft");
	assert.equal(h.key("x"), false); assert.deepEqual(h.snapshot().works[e.beta], before);
});

for (const occupied of [false, true]) for (const choice of ["Keep current session", "Start new session"] as const) test(`a model action asks first and runs once after confirmation: ${choice}, occupied=${occupied}`, async (t) => {
	const e = await navigation(t), { h } = e, before = h.snapshot().works[e.solo];
	await h.say("Keep this native conversation"); const turns = h.state.seen.length;
	if (!occupied) { await h.runtime.newSession(); h.state.editorText = "Separate unsent draft"; }
	const previous = h.session.sessionManager.getSessionId(), previousOwner = owner(h);
	await h.command(`/pair:start ${e.solo}`); await h.pick("Start learning", true);
	assert.match(h.text(), /Which Pi session/); assert.equal(owner(h), previousOwner);
	assert.equal(h.session.sessionManager.getSessionId(), previous); assert.equal(h.state.seen.length, turns);
	assert.deepEqual(h.snapshot().works[e.solo], before);
	await h.pick(choice); await until(() => h.state.seen.length === turns + 1 && !h.session.isStreaming, "confirmed Work action"); await h.turn();
	assert.equal(owner(h), e.solo); assert.equal(h.state.seen.length, turns + 1);
	assert.equal(h.session.sessionManager.getSessionId() === previous, choice === "Keep current session");
	assert.equal(messages(h, "Keep this native conversation").length, occupied && choice === "Keep current session" ? 1 : 0);
	assert.match(JSON.stringify(h.session.messages), /Guided walkthrough|Guided practice/, "the captured learning action survives session replay");
	assert.deepEqual(h.errors, []);
});

test("Start learning reuses an idle empty unowned conversation with no resumable alternative", async t => {
	const e = await navigation(t), { h } = e; await h.runtime.newSession(); const session = h.session;
	await h.command(`/pair:start ${e.solo}`); assert.equal(owner(h), undefined); assert.equal(h.state.seen.length, 0);
	await h.pick("Start learning", true); await until(() => h.state.contracts.length === 1 && !session.isStreaming);
	assert.equal(h.session, session); assert.equal(owner(h), e.solo); assert.doesNotMatch(h.text(), /Which Pi session/);
	assert.match(h.state.contracts[0], /Guided walkthrough|Guided practice/); assert.deepEqual(h.errors, []);
});

test("existing native chat keeps the chooser even with no Pair owner or previous session", async t => {
	const h = await harness(t, { seed: false }); await h.say("Native chat");
	const item = (await h.edit(db => db.createWork({ title: "Later Work" }))).value;
	await h.command(`/pair:start ${item.id}`); await h.say("Hold this first Work send");
	assert.equal(owner(h), undefined); assert.match(h.text(), /Which Pi session/); assert.doesNotMatch(h.text(), /Resume previous/);
	h.key(KEY.esc); await h.turn(); assert.equal(h.state.editorText, "Hold this first Work send");
	assert.equal(messages(h, "Native chat").length, 1); assert.equal(messages(h, "Hold this first Work send").length, 0);
});

test("a missing provider holds the owned first message and image across configuration; only Retry sends", async t => {
	const h = await harness(t), available = t.mock.method(h.session.modelRuntime, "hasConfiguredAuth", () => false);
	const image = { type: "image" as const, mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==" };
	await h.session.prompt("My first Work message", { images: [image] });
	assert.match(h.text(), /no configured credentials for pair-fixture/); assert.match(h.text(), /Work · Delivery A/);
	assert.equal(h.state.seen.length, 0); await h.pick("Retry send", true); assert.equal(h.state.seen.length, 0);
	await h.pick("Configure in Pi"); assert.equal(h.shown(), false); available.mock.restore();
	await h.command("/pair:start"); assert.match(h.text(), /Set up a model/); assert.equal(h.state.contracts.length, 0);
	h.state.editorText = "A newer unrelated draft"; await h.pick("Retry send", true);
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming); const sent = messages(h, "My first Work message");
	assert.equal(sent.length, 1); assert.ok(Array.isArray(sent[0].content) && sent[0].content.some(part => part.type === "image" && part.data === image.data));
	assert.equal(h.state.editorText, "A newer unrelated draft"); assert.deepEqual(h.errors, []);
});

test("a saved same-named Work retries its original start once after configuration", async t => {
	const h = await harness(t, { place: "plan" }), session = h.session;
	const auth = t.mock.method(session.modelRuntime, "hasConfiguredAuth", () => false);
	h.key("W"); await h.pick("Continue to profile"); await h.pick("Continue to start"); await h.pick("Start work");
	const [work] = Object.values(h.snapshot().works), words = modalWords(h.text());
	assert.equal(work.title, "Flow"); assert.match(words, /Plan · Flow is open/); assert.match(words, /Send to Work · Flow/); assert.match(words, /Work stays saved/);
	await h.pick("Keep current session"); assert.match(modalWords(h.text()), /Not sent: Work · Flow in the current Pi session/);
	assert.equal(owner(h), h.planId); assert.equal(h.state.contracts.length, 0); assert.equal(h.snapshot().works[work.id].history.length, 0);
	auth.mock.restore(); await h.pick("Retry send", true); await until(() => h.state.contracts.length === 1 && !session.isStreaming);
	assert.deepEqual(Object.keys(h.snapshot().works), [work.id]); assert.equal(owner(h), work.id); assert.match(h.state.contracts[0], /Begin task 1: First/);
	assert.deepEqual(h.errors, []);
});

test("replacing the owner while a chooser is open never carries the held send to the new session", async t => {
	const e = await navigation(t), { h } = e; await h.command(`/pair:start ${e.beta}`); await h.say("Only for beta");
	assert.match(h.text(), /Which Pi session/); await h.command(`/pair:start --session ${JSON.stringify({ id: h.planId })}`);
	assert.equal(owner(h), h.planId); assert.doesNotMatch(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, 0);
	assert.equal(messages(h, "Only for beta").length, 0); assert.deepEqual(h.errors, []);
});

test("same-named Plan and saved Work identify both kinds; changing destination cancels the held send", async t => {
	const h = await harness(t, { place: "plan" }); const work = (await h.edit(db => db.createWork({ title: h.plan().title }))).value;
	await h.command(`/pair:start ${work.id}`); await h.say("Held for the Work only");
	assert.match(h.text(), /Plan · Flow is open/); assert.match(h.text(), /Send to Work · Flow/);
	await h.command(`/pair:start ${h.planId}`); assert.doesNotMatch(h.text(), /Which Pi session/); assert.equal(owner(h), h.planId);
	assert.equal(h.state.editorText, "Held for the Work only"); assert.equal(h.state.contracts.length, 0);
});

for (const cancel of ["button", "escape"] as const) test(`cancel via ${cancel} keeps the owner and restores the held message`, async (t) => {
	const e = await navigation(t), { h } = e, previous = h.session.sessionManager.getSessionId(), before = h.snapshot();
	await h.command(`/pair:start ${e.solo}`);
	await h.say("A held message that must not run");
	assert.match(h.text(), /Which Pi session/); assert.equal(messages(h, "A held message that must not run").length, 0);
	if (cancel === "button") await h.pick("Cancel"); else { h.key(KEY.esc); await h.turn(); }
	assert.equal(h.state.editorText, "A held message that must not run");
	assert.equal(h.key("x"), false, "typing returns to Pi's native prompt after cancellation");
	assert.equal(h.session.sessionManager.getSessionId(), previous); assert.equal(owner(h), h.workId);
	assert.equal(h.state.seen.length, 0); assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});

for (const choice of ["Keep current session", "Start new session"] as const) test(`held Plan-task input replays once at its captured task: ${choice}`, async (t) => {
	const h = await harness(t), original = h.plan(), previous = h.session.sessionManager.getSessionId();
	const plan = (await h.edit((storage) => storage.createPlan({ title: "Other design", goal: "A separate design", tasks: [task("1"), task("2")] }))).value;
	await h.command(`/pair:start ${plan.id}`); await h.pick("1  Keep approval");
	await h.say("Rewrite only this captured task", [call("right", "pair_plan_write", { kind: "task", id: "1", text: "Captured task rewrite." }), call("wrong", "pair_plan_write", { kind: "task", id: "2", text: "Must not write." })]);
	assert.match(h.text(), /Which Pi session/); assert.equal(h.state.seen.length, 0); assert.equal(owner(h), h.workId);
	await h.pick(choice); await until(() => !!h.result("wrong") && !h.session.isStreaming, "captured task request"); await h.turn();
	assert.equal(owner(h), plan.id); assert.equal(h.session.sessionManager.getSessionId() === previous, choice === "Keep current session");
	assert.equal(messages(h, "Rewrite only this captured task").length, 1);
	assert.equal(h.result("right")?.isError, false); assert.equal(h.result("wrong")?.isError, true);
	assert.equal(h.snapshot().plans[plan.id].tasks[0].text, "Captured task rewrite.");
	assert.equal(h.snapshot().plans[plan.id].tasks[1].text, plan.tasks[1].text); assert.deepEqual(h.plan(), original);
	assert.deepEqual(h.errors, []);
});

for (const choice of ["Keep current session", "Start new session"] as const) test(`held Work input retains text/images and uses the selected Work: ${choice}`, async (t) => {
	const h = await harness(t), a = h.record(), previous = h.session.sessionManager.getSessionId();
	const work = (await h.edit((storage) => storage.createWork({ title: "Standalone destination", intent: "Discuss only this Work" }))).value;
	const image = { type: "image" as const, mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==" };
	await h.command(`/pair:start ${work.id}`);
	await h.session.prompt("Discuss this destination", { images: [image] }); await h.turn();
	assert.equal(h.state.seen.length, 0); assert.match(h.text(), /Which Pi session/);
	await h.pick(choice); await until(() => h.state.contracts.length === 1 && !h.session.isStreaming, "captured Work request"); await h.turn();
	assert.equal(owner(h), work.id); assert.equal(h.session.sessionManager.getSessionId() === previous, choice === "Keep current session");
	const sent = messages(h, "Discuss this destination"); assert.equal(sent.length, 1);
	assert.ok(Array.isArray(sent[0].content) && sent[0].content.some((part) => part.type === "image" && part.data === image.data));
	assert.match(h.state.contracts.at(-1)!, /Explicit Work intent: Discuss only this Work/);
	assert.match(JSON.stringify(workRecord(h.cwd, work.id).history), /Discuss this destination/);
	assert.deepEqual(h.record(), a); assert.deepEqual(h.errors, []);
});

test("a stale Work-context confirmation cannot adopt the newer task", async (t) => {
	const e = await navigation(t), { h } = e, previous = h.session.sessionManager.getSessionId();
	await h.command(`/pair:start ${e.beta}`); await h.say("Held for beta's first task");
	const before = h.snapshot().works[e.beta];
	await h.edit((storage) => storage.selectTask({ workId: e.beta, revision: before.revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	await h.pick("Keep current session");
	assert.match(h.text(), /This changed while you were looking at it/); assert.equal(owner(h), h.workId);
	assert.equal(h.session.sessionManager.getSessionId(), previous); assert.equal(h.state.seen.length, 0);
	assert.equal(h.state.editorText, "Held for beta's first task"); assert.deepEqual(h.errors, []);
});

test("busy sessions still allow browsing; activation cannot retarget the running request", async (t) => {
	const e = await navigation(t), { h } = e, previous = h.session.sessionManager.getSessionId();
	const hold = h.block("release"); h.state.script = [hold.step]; const running = h.session.prompt("Current owner's request"); await hold.entered;
	try {
		e.list("work"); e.search("Sketch beta"); h.key(KEY.enter); assert.doesNotMatch(h.text(), /Browsing only|Finish or stop/);
		h.click("1  First"); h.click("Start learning");
		assert.doesNotMatch(h.text(), /Which Pi session/); assert.equal(h.state.seen.length, 1);
		assert.equal(owner(h), h.workId); assert.equal(h.session.sessionManager.getSessionId(), previous);
	} finally { hold.release(); await running; await h.turn(); }
	assert.deepEqual(h.errors, []);
});

test("a native before-switch cancellation restores the held message without changing owners", async (t) => {
	const h = await harness(t, { extensions: [(pi) => { pi.on("session_before_switch", () => ({ cancel: true })); }] });
	const session = h.session;
	const work = (await h.edit((storage) => storage.createWork({ title: "Cancelled destination" }))).value;
	await h.command(`/pair:start ${work.id}`); await h.say("Keep my cancelled request"); await h.pick("Start new session");
	await until(() => h.state.editorText === "Keep my cancelled request", "cancelled message restoration");
	assert.equal(h.session, session); assert.equal(owner(h), h.workId);
	assert.equal(h.state.editorText, "Keep my cancelled request"); assert.equal(h.state.seen.length, 0);
	assert.equal(h.key("x"), false, "a cancelled native session switch returns to the prompt");
	assert.deepEqual(h.errors, []);
});

for (const choice of ["Keep current session", "Start new session"] as const) test(`browsing during an earlier extension's input wait cannot redirect replay: ${choice}`, async (t) => {
	let entered!: () => void, release!: () => void;
	const waiting = new Promise<void>((resolve) => { entered = resolve; }), gate = new Promise<void>((resolve) => { release = resolve; });
	const h = await harness(t, { extensions: [(pi) => { pi.on("input", async (event) => {
		if (event.source === "extension" && event.text === "Bound destination request") { entered(); await gate; }
	}); }] });
	const work = (await h.edit((storage) => storage.createWork({ title: "Captured destination", intent: "Only this destination's context" }))).value;
	await h.command(`/pair:start ${work.id}`); await h.say("Bound destination request"); h.click(choice);
	try {
		await waiting;
		h.key("p"); // Change the visible route while the earlier input extension is waiting.
		assert.equal(h.state.seen.length, 0); assert.equal(owner(h), work.id);
	} finally { release(); }
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming, "captured replay"); await h.turn();
	assert.equal(messages(h, "Bound destination request").length, 1);
	assert.match(h.state.contracts[0], /Explicit Work intent: Only this destination's context/);
	assert.equal(owner(h), work.id); assert.deepEqual(h.errors, []);
});

test("a Work route whose selected context already changed refuses input rather than following the new task", async (t) => {
	const e = await navigation(t), { h } = e;
	await h.command(`/pair:start ${e.beta}`);
	const work = h.snapshot().works[e.beta];
	await h.edit((storage) => storage.selectTask({ workId: e.beta, revision: work.revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	await h.say("Do not follow the newer task");
	assert.match(h.text(), /This changed while you were looking at it/); assert.equal(h.state.seen.length, 0);
	assert.equal(owner(h), h.workId); assert.equal(h.state.editorText, "Do not follow the newer task");
	assert.deepEqual(h.errors, []);
});

for (const kind of ["work", "plan"] as const) test(`a fresh conversation gates the first ${kind} prompt but continuing it never asks`, async (t) => {
	const h = await harness(t, { place: kind }), id = kind === "work" ? h.workId : h.planId;
	await h.say("Save an older conversation");
	await h.runtime.newSession(); const current = h.session;
	await h.command(`/pair:start ${id}`);
	assert.equal(owner(h), undefined); assert.equal(h.state.contracts.length, 1);
	const before = h.snapshot(), turns = h.state.contracts.length;
	assert.doesNotMatch(h.text(), /Which Pi session/);
	await h.say("Wait for my first choice");
	assert.match(h.text(), /Which Pi session/);
	assert.equal(h.session, current); assert.equal(owner(h), undefined);
	assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.snapshot(), before);
	assert.equal(messages(h, "Wait for my first choice").length, 0);
	await h.pick("Cancel"); assert.equal(h.state.editorText, "Wait for my first choice");
	await h.say("Start here after choosing"); await h.pick("Keep current session");
	await until(() => messages(h, "Start here after choosing").length === 1 && !h.session.isStreaming, "first prompt after choice");
	assert.equal(h.session, current); assert.equal(owner(h), id);
	assert.doesNotMatch(h.text(), /Which Pi session/);
	await h.say("Continue the same item");
	assert.equal(h.session, current); assert.equal(messages(h, "Continue the same item").length, 1);
	await h.command("/pair:stop"); await h.command(`/pair:start ${id}`);
	await h.say("Continue after reopening Pair");
	assert.equal(h.session, current); assert.equal(owner(h), id);
	assert.doesNotMatch(h.text(), /Which Pi session/); assert.deepEqual(h.errors, []);
});

test("a later conflicting restart asks again, while browsing and Settings never do", async (t) => {
	const e = await navigation(t), { h } = e, current = h.session;
	await h.command(`/pair:start ${e.beta}`); await h.pick("Manage Work");
	assert.doesNotMatch(h.text(), /Which Pi session/); h.key(KEY.esc);
	await h.command("/pair:settings"); assert.doesNotMatch(h.text(), /Pi session|\bsession\b/i); h.key(KEY.esc);
	await h.say("Start beta here");
	assert.match(h.text(), /Which Pi session/); assert.match(h.text(), /Sketch alpha is open/);
	assert.match(modalWords(h.text()), /leaves Work · Sketch alpha saved/); await h.turn();
	assert.doesNotMatch(h.text(), /Resume previous session|No other resumable/);
	await h.pick("Keep current session"); assert.equal(owner(h), e.beta);
	await h.say("Continue beta"); assert.doesNotMatch(h.text(), /Which Pi session/);
	await h.command(`/pair:start ${h.workId}`); await h.say("Return to alpha");
	assert.match(h.text(), /Which Pi session/); await h.pick("Keep current session");
	await h.command(`/pair:start ${e.beta}`); await h.say("Restart beta with a fresh choice");
	assert.match(h.text(), /Which Pi session/); assert.equal(owner(h), h.workId);
	h.state.editorText = "A newer unsent draft"; await h.pick("Cancel");
	assert.equal(h.state.editorText, "A newer unsent draft");
	assert.equal(messages(h, "Restart beta with a fresh choice").length, 0);
	assert.equal(h.session, current); assert.deepEqual(h.errors, []);
});

for (const occupied of [false, true]) test(`new Plan's automatic first prompt uses the shared chooser: occupied=${occupied}`, async (t) => {
	const h = await harness(t, { seed: occupied }); const current = h.session;
	const before = Object.keys(h.snapshot()?.plans ?? {}).length;
	h.state.editorText = "Keep my native draft"; h.key("h"); await h.pick("New plan");
	h.key("Fresh destination"); h.key(KEY.enter); h.key("Outline this goal"); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /Which Pi session/); assert.match(h.text(), /Plan · Fresh destination/); assert.match(h.text(), /No Plan is created/);
	assert.equal(Object.keys(h.snapshot()?.plans ?? {}).length, before); assert.equal(h.state.contracts.length, 0);
	assert.doesNotMatch(h.text(), /Resume previous session/);
	if (occupied) {
		await h.pick("Cancel"); assert.equal(Object.keys(h.snapshot().plans).length, before);
		assert.equal(h.state.editorText, "Keep my native draft");
	} else {
		assert.equal(owner(h), undefined);
		await h.pick("Keep current session");
		assert.doesNotMatch(h.text(), /Which Pi session/);
		assert.equal(Object.keys(h.snapshot().plans).length, before + 1);
		assert.equal(h.state.contracts.length, 1); assert.equal(h.session, current);
		await h.say("Continue this Plan"); assert.doesNotMatch(h.text(), /Which Pi session/);
	}
	assert.deepEqual(h.errors, []);
});
