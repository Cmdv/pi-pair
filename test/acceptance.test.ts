/** Cross-feature journeys use fresh records and the real Pi SDK with a scripted model—not live acceptance. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { learning, prepare, submit, sibling, open } from "./fixtures/learning.ts";
import { liveAppend, payload, deferred } from "./fixtures/append.ts";
import { navigation } from "./fixtures/navigation.ts";
import { memoryEvidence } from "../src/core/lesson-memory.ts";
import { defaultProfile } from "../src/core/settings.ts";

const said = (text: string) => ({ type: "text", text });

test("startup and native-session restoration stay inactive until an explicit /pair:start", async (t) => {
	const h = await harness(t, { pairOn: false });
	assert.equal(h.shown(), false); assert.equal(h.key(KEY.toggle), false); assert.equal(h.key(KEY.focus), false);
	await h.say("Normal Pi", [call("plain", "write", { path: "a.txt", content: "ordinary Pi" })]);
	assert.equal(h.result("plain").isError, false); assert.equal(h.state.contracts.length, 0);
	await h.command("/pair:start"); await h.say("Keep this conversation", [said("Saved reply")]);
	const record = structuredClone(h.record()), count = h.state.contracts.length;
	await h.runtime.switchSession(h.session.sessionFile!); assert.equal(h.shown(), false); assert.equal(h.key(KEY.toggle), false);
	h.state.editorText = "an unsent draft"; await h.command("/pair:start");
	assert.equal(h.state.editorText, "an unsent draft"); assert.deepEqual(h.record(), record); assert.equal(h.state.contracts.length, count);
	assert.deepEqual(h.errors, []);
});

for (const mode of ["tui", "rpc"] as const) test(`--pair opens only the TUI and never starts a model turn (${mode})`, async (t) => {
	const h = await harness(t, { pairOn: false, startPair: true, mode });
	assert.equal(h.shown(), mode === "tui"); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.tools.length, 0);
	assert.equal(h.session.messages.filter((m) => m.role === "user").length, 0);
	if (mode === "tui") { assert.match(h.text(), /i Write/); h.key("i"); assert.equal(h.key("a"), false); }
	assert.deepEqual(h.errors, []);
});

test("You-driven approved implementation, checked learning and a differently profiled sibling keep independent completion", async (t) => {
	const e = await learning(t, { driver: "user", approach: "checked" }), { h } = e;
	const b = await sibling(e, "model");
	await h.edit((s) => s.updateWork({ workId: b.id, revision: s.inspect()!.works[b.id].revision }, { profile: { ...b.profile, learning: { enabled: true, approach: "explain" } } }));
	const other = structuredClone(h.snapshot().works[b.id]); await prepare(e); await submit(e);
	const path = structuredClone(e.path()); assert.equal(path!.position, 0);
	h.click("Conversation", true);
	await h.say("Guide my implementation", [call("no-user-write", "write", { path: "a.txt", content: "not mine" })]);
	assert.equal(h.result("no-user-write").isError, true); assert.equal(h.read("a.txt"), "before\n");
	await h.pick("Mark task complete"); assert.equal(h.plan().tasks.find((task) => task.id === "1")!.done, true);
	assert.equal(e.record().status, "open"); assert.equal(h.plan().closed, undefined); assert.deepEqual(e.path(), path);
	h.click("Learning", true); assert.match(h.text(), /KEY_RIGHT/);
	h.state.script = [[said("Learning may continue after delivery acceptance.")], []]; h.click("Continue", true);
	await until(() => e.path()?.position === 1 && !h.session.isStreaming); await h.turn();
	assert.deepEqual(h.snapshot().works[b.id], other); assert.equal(h.plan().closed, undefined);
	assert.equal(Object.values(e.record().evidence).filter((item) => item.kind === "code").length, 0); assert.deepEqual(h.errors, []);
});

test("Model delivery is not learner authorship, and teaching cannot inherit implementation rights", async (t) => {
	const e = await learning(t, { driver: "model", approach: "checked" }), { h } = e;
	h.click("Conversation", true);
	await h.say("Implement the approved task", [call("model-read", "read", { path: "a.txt" })], [call("model-write", "write", { path: "a.txt", content: "model artifact\n" })],
		[call("delivery", "pair_report", { status: "implemented", summary: "Delivered the artifact", commitMessage: "feat: deliver artifact", checks: "Scripted fixture", changes: [{ path: "a.txt", why: "Model implementation" }] })]);
	assert.equal(h.result("model-write").isError, false); assert.equal(h.result("delivery").isError, false);
	assert.ok(Object.values(e.record().evidence).some((item) => item.kind === "delivery" && item.authorship === "model"));
	assert.ok(!memoryEvidence(e.work()).some((item) => item.kind === "code"));
	h.click("Learning", true); await prepare(e); await submit(e, false);
	await h.say("Teach the repair", [call("teaching-write", "write", { path: "a.txt", content: "forbidden teaching edit" })]);
	assert.equal(h.result("teaching-write").isError, true); assert.equal(h.read("a.txt"), "model artifact\n");
	assert.ok(memoryEvidence(e.work()).some((item) => item.kind === "question" && item.outcome === "difficulty"));
	assert.equal(h.plan().tasks[0].done, undefined); assert.deepEqual(h.errors, []);
});

for (const driver of ["user", "model"] as const) test(`${driver}: no-plan/no-code learning pauses and resumes its actual saved journey without global memory`, async (t) => {
	const e = await learning(t, { driver, approach: "explain", linked: false }), { h } = e;
	await h.say("Discuss assignment without creating a mandatory path", [said("Assignment rebinds the left-hand name.")]);
	assert.equal(e.path(), undefined); assert.equal(e.memory.snapshot().enabled, false); assert.equal(e.record().planId, undefined);
	await prepare(e); await submit(e); const contexts = structuredClone(e.record().contexts), evidence = structuredClone(e.record().evidence);
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.record().profile, learning: { enabled: false, approach: "explain" } } }));
	assert.match(h.text(), /Learning: Off.*saved learning stays readable/); assert.deepEqual(e.record().contexts, contexts); assert.deepEqual(e.record().evidence, evidence);
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.record().profile, learning: { enabled: true, approach: "explain" } } }));
	assert.equal(e.path()!.position, 0); assert.match(h.text(), /KEY_RIGHT/); assert.deepEqual(e.work().notes, {});
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { status: "finished" }));
	await open(h, e.id); assert.equal(e.record().status, "finished"); assert.equal(e.path()!.position, 0); assert.deepEqual(e.record().evidence, evidence);
	assert.equal(e.memory.snapshot().enabled, false); assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
});

for (const change of ["profile", "relationship", "pause-resume"] as const) test(`a late implementation response cannot survive a ${change} change or land in a sibling`, async (t) => {
	const h = await harness(t), other = await h.edit(async (s) => (await s.createWork({ title: "Independent sibling", plan: { planId: h.planId, revision: h.plan().revision } })).value);
	const gate = h.block("release"); h.state.script = [gate.step, [call("late", "write", { path: "a.txt", content: "wrong authority" })]];
	const pending = h.session.prompt("Implement the original request"); await gate.entered;
	try {
		await h.edit(async (s) => {
			const token = () => ({ workId: h.workId, revision: s.inspect()!.works[h.workId].revision });
			if (change === "profile") await s.updateWork(token(), { profile: { ...h.record().profile, driver: "user" } });
			else if (change === "relationship") await s.detachWork(token(), { planId: h.planId, revision: h.plan().revision });
			else { await s.updateWork(token(), { status: "paused" }); await s.updateWork(token(), { status: "open" }); }
		});
		const after = structuredClone(h.snapshot().works); gate.release(); await pending; await h.turn();
		assert.deepEqual(h.snapshot().works, after); assert.deepEqual(h.snapshot().works[other.id], other); assert.equal(h.read("a.txt"), "before\n");
		assert.ok(!h.result("late") || h.result("late").isError);
	} finally { gate.release(); await pending; }
	assert.deepEqual(h.errors, []);
});

for (const dirty of [false, true]) test(`closed shared append across an editor wait: ${dirty ? "dirty authoritative buffer refuses" : "only Plan changes"}`, async (t) => {
	const e = await liveAppend(t, { shared: true, closed: true, editor: true }), { h } = e, entered = deferred(), release = deferred();
	let held = false;
	h.state.bridgeGate = async (method) => { if (method === "buffer_state" && !held && h.text().includes("? questions") === false) { held = true; entered.resolve(); await release.promise; } };
	// The first boundary can precede consent; the exact frozen impact must still be checked after it.
	const plan = structuredClone(h.plan()), works = structuredClone(h.snapshot().works), pending = e.begin("chat");
	try {
		await e.confirm(); await entered.promise; if (dirty) h.state.dirty = true; release.resolve();
		await pending; await h.turn();
		assert.deepEqual(h.snapshot().works, works);
		if (dirty) { assert.deepEqual(h.plan(), plan); assert.equal(h.result("append").isError, true); }
		else { assert.equal(h.result("append").isError, false); assert.equal(h.plan().closed, undefined); assert.deepEqual(h.plan().tasks.slice(0, plan.tasks.length), plan.tasks); assert.equal(h.plan().tasks.length, plan.tasks.length + payload().tasks.length); }
	} finally { release.resolve(); await h.session.abort(); await pending; }
	assert.deepEqual(h.errors, []);
});

test("detaching and deleting a linked Work preserve canonical acceptance and sibling history/provenance", async (t) => {
	const e = await navigation(t), { h } = e, before = h.snapshot(), beta = before.works[e.beta], plan = structuredClone(h.plan());
	await h.edit((s) => s.detachWork({ workId: beta.id, revision: beta.revision }, { planId: h.planId, revision: h.plan().revision }));
	const detached = h.snapshot().works[beta.id]; assert.equal(detached.planId, undefined); assert.deepEqual(detached.history, beta.history); assert.deepEqual(detached.sessionProvenance, beta.sessionProvenance);
	assert.ok(Object.values(detached.contexts).some((context) => context.binding.kind === "historical-task"));
	await h.edit((s) => s.deleteWork({ workId: beta.id, revision: detached.revision }));
	assert.deepEqual(h.plan(), plan); assert.deepEqual(h.record(), before.works[h.workId]); assert.ok(h.snapshot().works[e.closed]);
	await assert.rejects(h.edit((s) => s.deletePlan({ planId: h.planId, revision: h.plan().revision })), /linked/i);
	assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
});
