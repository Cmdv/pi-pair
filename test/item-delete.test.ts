/** Destructive actions use the real Pi view and the fresh independent records. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { harness, KEY, modalWords } from "./fixtures/shell.ts";

for (const finish of [false, true]) test(`delete only the current ${finish ? "finished" : "open"} Work; Delete asks, and Cancel keeps native/source/memory`, async (t) => {
	const h = await harness(t, { overview: true });
	await h.say("Keep the native conversation");
	const plan = structuredClone(h.plan()), file = h.session.sessionFile!, messages = [...h.session.messages];
	const sibling = await h.edit(async (storage) => (await storage.createWork({ title: "Sibling", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	if (finish) await h.edit((storage) => storage.updateWork({ workId: h.workId, revision: h.record().revision }, { status: "finished" }));
	h.write("global-memory-sentinel.json", "Kept outside the workspace envelope\n"); h.state.editorText = "retained draft";
	h.key(KEY.focus); h.key("h");
	h.click("Delivery A", true); h.click("Manage Work"); h.click("Delete…");
	const disclosure = modalWords(h.text());
	for (const detail of [/cards, conversation/, /history, task progress/, /learning steps and saved/, /change snapshots/]) assert.match(disclosure, detail);
	assert.match(disclosure, /Plan and other Works are not changed/); assert.match(disclosure, /Pi conversations and global learning memory are kept/); assert.ok(h.snapshot().works[h.workId]);
	h.key(KEY.right); h.key(KEY.enter); await h.turn(); assert.ok(h.snapshot().works[h.workId]);
	h.click("Manage Work"); h.click("Delete…"); h.key(KEY.esc); assert.ok(h.snapshot().works[h.workId]);
	h.click("Manage Work"); h.click("Delete…"); h.key(KEY.enter); await h.turn();
	assert.equal(h.snapshot().works[h.workId], undefined); assert.deepEqual(h.plan(), plan); assert.deepEqual(h.snapshot().works[sibling.id], sibling);
	assert.equal(h.session.sessionFile, file); assert.deepEqual(h.session.messages, messages); assert.ok(existsSync(file));
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.read("global-memory-sentinel.json"), "Kept outside the workspace envelope\n"); assert.equal(h.state.editorText, "retained draft");
	assert.deepEqual(h.errors, []);
});

test("Plan deletion explains linked blockers and asks before deleting an unlinked Plan", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.say("Keep the native conversation"); h.key(KEY.focus);
	const [a, b] = await h.edit(async (storage) => {
		const a = (await storage.createWork({ title: "A", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value;
		const b = (await storage.createWork({ title: "B", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value;
		return [a, b];
	});
	for (const id of [a.id, b.id]) {
		h.key("m"); h.click("Delete"); h.click("Delete Plan…"); assert.match(h.text(), /Cannot delete Flow/); assert.match(h.text(), /Works are linked/); assert.match(h.text(), new RegExp(h.snapshot().works[id].title)); assert.doesNotMatch(h.text(), /Detach|canonical/);
		assert.ok(h.snapshot().plans[h.planId]); assert.ok(h.snapshot().works[id]); h.key(KEY.esc);
		await h.edit((storage) => storage.deleteWork({ workId: id, revision: storage.inspect()!.works[id].revision }));
	}
	await h.edit((storage) => storage.createWork({ title: "Unrelated Work" }));
	const remaining = structuredClone(h.snapshot().works), file = h.session.sessionFile!;
	h.key("m"); h.click("Delete"); h.click("Delete Plan…"); assert.match(modalWords(h.text()), /A Plan with linked Works can't be deleted/);
	h.key(KEY.right); h.key(KEY.enter); await h.turn(); assert.ok(h.snapshot().plans[h.planId]);
	h.key("m"); h.click("Delete"); h.click("Delete Plan…"); h.key(KEY.enter); await h.turn();
	assert.equal(h.snapshot().plans[h.planId], undefined); assert.deepEqual(h.snapshot().works, remaining); assert.ok(existsSync(file)); assert.equal(h.read("a.txt"), "before\n");
	assert.deepEqual(h.errors, []);
});

test("a link created while Delete confirmation is open is rechecked immediately before publication", async (t) => {
	const h = await harness(t, { place: "plan" }); h.key("m"); h.click("Delete"); h.click("Delete Plan…");
	const linked = await h.edit(async (storage) => (await storage.createWork({ title: "Late link", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	h.key(KEY.enter); await h.turn(); assert.ok(h.snapshot().plans[h.planId]); assert.deepEqual(h.snapshot().works[linked.id], linked); assert.match(h.text(), /changed|linked/i);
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
