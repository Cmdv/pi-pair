/** Destructive actions use the real Pi view and the fresh independent records. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { harness, KEY } from "./fixtures/shell.ts";

for (const finish of [false, true]) test(`delete only the current ${finish ? "finished" : "open"} Work; Cancel is first and native/source/memory stay`, async (t) => {
	const h = await harness(t, { overview: true });
	await h.say("Keep the native conversation");
	const plan = structuredClone(h.plan()), file = h.session.sessionFile!, messages = [...h.session.messages];
	const sibling = await h.edit(async (storage) => (await storage.createWork({ title: "Sibling", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	if (finish) await h.edit((storage) => storage.updateWork({ workId: h.workId, revision: h.record().revision }, { status: "finished" }));
	h.write("global-memory-sentinel.json", "Kept outside the workspace envelope\n"); h.state.editorText = "retained draft";
	h.key(KEY.focus); h.key("h");
	h.click("Delivery A", true); h.click("Manage Work"); h.click("Delete Work");
	assert.match(h.text().replace(/[│\s]+/g, " "), /Plan and sibling Work are not changed/);
	h.key(KEY.enter); assert.ok(h.snapshot().works[h.workId]);
	h.key("h"); h.click("Delivery A", true); h.click("Manage Work"); h.click("Delete Work"); h.key(KEY.esc); assert.ok(h.snapshot().works[h.workId]);
	h.key("h"); h.click("Delivery A", true); h.click("Manage Work"); h.click("Delete Work"); await h.pick("Delete work");
	assert.equal(h.snapshot().works[h.workId], undefined); assert.deepEqual(h.plan(), plan); assert.deepEqual(h.snapshot().works[sibling.id], sibling);
	assert.equal(h.session.sessionFile, file); assert.deepEqual(h.session.messages, messages); assert.ok(existsSync(file));
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.read("global-memory-sentinel.json"), "Kept outside the workspace envelope\n"); assert.equal(h.state.editorText, "retained draft");
	assert.deepEqual(h.errors, []);
});

test("Plan deletion is offered only once every linked Work is detached, and Cancel is first", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.say("Keep the native conversation"); h.key(KEY.focus);
	const [a, b] = await h.edit(async (storage) => {
		const a = (await storage.createWork({ title: "A", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value;
		const b = (await storage.createWork({ title: "B", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value;
		return [a, b];
	});
	for (const id of [a.id, b.id]) {
		h.click("More…"); assert.match(h.text(), /Plan actions/); assert.doesNotMatch(h.text(), /Delete plan/, "never offered while a Work is linked"); h.key(KEY.esc);
		await h.edit((storage) => storage.detachWork({ workId: id, revision: storage.inspect()!.works[id].revision }, { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision }));
	}
	const detached = structuredClone(h.snapshot().works), file = h.session.sessionFile!;
	h.click("More…"); h.click("Delete plan"); assert.match(h.text().replace(/[│\s]+/g, " "), /ANY Work remains linked/);
	h.key(KEY.enter); assert.ok(h.snapshot().plans[h.planId]);
	h.click("More…"); h.click("Delete plan"); await h.pick("Delete plan");
	assert.equal(h.snapshot().plans[h.planId], undefined); assert.deepEqual(h.snapshot().works, detached); assert.ok(existsSync(file)); assert.equal(h.read("a.txt"), "before\n");
	assert.deepEqual(h.errors, []);
});

test("a link created while Delete confirmation is open is rechecked immediately before publication", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("More…"); h.click("Delete plan");
	const linked = await h.edit(async (storage) => (await storage.createWork({ title: "Late link", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	await h.pick("Delete plan"); assert.ok(h.snapshot().plans[h.planId]); assert.deepEqual(h.snapshot().works[linked.id], linked); assert.match(h.text(), /changed|linked|detach/i);
});

test("while Pair works, another Work can be browsed but not activated or deleted", async (t) => {
	const h = await harness(t), target = await h.edit(async (storage) => (await storage.createWork({ title: "Unrelated" })).value), gate = h.block("release");
	h.state.script = [gate.step]; const running = h.session.prompt("An ongoing implementation");
	try {
		await gate.entered;
		const session = h.session, branch = session.sessionManager.getBranch().filter((entry) => entry.type === "custom" && entry.customType === "pi-pair");
		h.key(KEY.focus); h.key("h"); h.click(target.title); await new Promise((resolve) => setTimeout(resolve, 0));
		assert.match(h.text(), /Unrelated/); assert.doesNotMatch(h.text(), /Browsing only|Read only|Open work|Finish or stop|Delete work/);
		assert.equal(h.session, session); assert.deepEqual(session.sessionManager.getBranch().filter((entry) => entry.type === "custom" && entry.customType === "pi-pair"), branch);
		assert.equal(h.state.contracts.length, 1); assert.deepEqual(h.snapshot().works[target.id], target);
	}
	finally { gate.release(); await running; await h.turn(); }
});
