/** Saved-byte availability on the real native Try and Work guidance surfaces. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { sha256 } from "../src/core/files/hash.ts";
import { learning, call, KEY, until } from "./fixtures/learning.ts";
import { harness } from "./fixtures/shell.ts";
import { savedLessons } from "./saved-lesson-fixtures.ts";
import { scope } from "./workspace-fixtures.ts";

type Surface = "try" | "work";
const active = (h: Awaited<ReturnType<typeof harness>>, file = "a.txt") => until(() => h.work().lessonPath ? h.text().includes("Saved change detected.") && h.text().includes(`${file}:`) : h.text().includes(`Saved change found in ${file}.`), `saved ${file}`);
const dim = async (h: Awaited<ReturnType<typeof harness>>, file = "a.txt") => { try { await until(() => h.text().includes(`Save a change to ${file} first.`), `unchanged ${file}`); } catch (error) { throw new Error(`${error}\n${h.text()}`); } };
async function surface(t: TestContext, kind: Surface, editor = true) {
	const e = kind === "try" ? await learning(t, { editor }) : undefined, h = e?.h ?? await harness(t, { editor });
	h.write("b.txt", "before\n");
	if (e) {
		await h.edit(async (store) => {
			const delta = savedLessons(e.record()), path = delta.lessonPath!;
			path.lessons[0].steps = path.lessons[0].steps.filter((step) => step.kind === "try");
			for (const [i, step] of path.lessons[0].steps.entries()) if (step.kind === "try") {
				step.check.attempts = []; step.check.start = { "a.txt": sha256("before\n"), "b.txt": sha256("before\n") };
				const card = delta.cards!.find((entry) => entry.value.id === step.check.card)!.value, file = i === 0 ? "a.txt" : "b.txt";
				card.path = file; card.code = { path: file, start_line: 1, end_line: 1, text: "before" }; card.baselines = { [file]: sha256("before\n") };
			}
			delta.history = delta.history!.filter((row) => row.kind === "card" || !row.pathId);
			delta.evidence = delta.evidence!.filter((item) => item.kind === "reasoning");
			await store.saveLocal(scope(store, e.id), delta);
		});
		h.key("l"); h.click("1  Trace and apply");
	} else {
		await h.setSettings({ driver: "user" });
		await h.say("Guide these changes", [call("read-a", "read", { path: "a.txt" })],
			[call("guide-a", "pair_card", { path: "a.txt", start_line: 1, kind: "guidance", text: "Change the binding." })]);
		// A separately scoped named-file card in the same reader collection.
		await h.edit(async (store) => {
			const original = Object.values(h.record().cards)[0], id = randomUUID();
			await store.saveLocal(scope(store, h.workId), { cards: [{ expected: null, value: { ...original, id, path: "b.txt", text: "Change the other binding.", code: { path: "b.txt", start_line: 1, end_line: 1, text: "before" }, files: ["b.txt"], baselines: { "b.txt": sha256("before\n") } } }],
				history: [{ id: randomUUID(), workId: original.workId, contextId: original.contextId, time: Date.now() + 1, channel: "work", kind: "card", who: "Model", workCard: id, text: "" }] });
		});
		h.key(KEY.right); h.key(KEY.right); h.key(KEY.enter);
	}
	const record = () => h.snapshot().works[e?.id ?? h.workId], path = () => record().contexts[record().selectedContextId].lessonPath!;
	const step = () => { const part = path().lessons[0].steps[0]; if (part.kind !== "try") throw new Error("Expected own Try"); return part; };
	const note = Object.values(h.work().cards).find((card) => card.path === "a.txt")!;
	const feedback = (passed: boolean, id: string) => kind === "try" ? [call(id, "pair_lesson", { action: "assess", passed, feedback: passed ? "Applied." : "Not yet. Change the other binding.", ...(!passed ? { nextSteps: ["Compare the other binding."] } : {}) })]
		: [call(id, "pair_card", { id: note.id, path: "a.txt", start_line: 1, text: passed ? "Applied." : "Not yet. Change the other binding." })];
	const press = () => h.key(kind === "try" ? "k" : "c");
	await dim(h); return { h, e, record, path, step, note, feedback, press };
}

for (const kind of ["try", "work"] as const) test(`${kind}: named bytes wake the visible button; unrelated/identical saves and another target do not`, async (t) => {
	const { h, record, press } = await surface(t, kind), before = structuredClone(record()), turns = h.state.contracts.length;
	assert.match(h.text(), /Check my changes/); press(); await h.turn(); assert.equal(h.state.contracts.length, turns);
	h.write("a.txt", "before\n"); h.write("unrelated.txt", "changed\n"); await new Promise((r) => setTimeout(r, 600)); await dim(h);
	h.write("a.txt", " \n"); await active(h);
	if (kind === "try") h.key(">"); else { h.key(KEY.esc); h.key("<"); h.key(KEY.enter); }
	await dim(h, "b.txt"); h.write("a.txt", "another change\n"); await new Promise((r) => setTimeout(r, 550)); await dim(h, "b.txt");
	if (kind === "try") h.key("<"); else { h.key(KEY.esc); h.key(">"); h.key(KEY.enter); }
	await active(h);
	writeFileSync(join(h.cwd, ".a.tmp"), "before\n"); renameSync(join(h.cwd, ".a.tmp"), join(h.cwd, "a.txt")); await dim(h);
	unlinkSync(join(h.cwd, "a.txt")); await active(h); h.write("a.txt", "before\n"); await dim(h);
	assert.equal(h.state.contracts.length, turns); assert.deepEqual(record(), before); assert.deepEqual(h.errors, []);
});

for (const kind of ["try", "work"] as const) test(`${kind}: a completed failure dims against assessed bytes, then another save permits a pass and survives restart`, async (t) => {
	const { h, record, step, feedback, press, e } = await surface(t, kind);
	h.write("a.txt", "failed bytes\n"); await active(h); h.state.script = [feedback(false, "failed"), []];
	await h.settledRequest("failed assessment", press); assert.equal(h.result("failed")?.isError, false, h.result("failed")?.content?.[0]?.text);
	if (kind === "try") { assert.equal(step().check.attempts.at(-1)?.state, "failed"); assert.equal(step().check.attempts.at(-1)?.snapshot["a.txt"].text, "failed bytes\n"); }
	await dim(h); const turns = h.state.contracts.length; press(); await h.turn(); assert.equal(h.state.contracts.length, turns);
	h.write("a.txt", "passing bytes\n"); await active(h); h.state.script = [feedback(true, "passed"), []];
	await h.settledRequest("passing assessment", press); assert.equal(h.result("passed")?.isError, false, h.result("passed")?.content?.[0]?.text); await dim(h);
	if (kind === "try") {
		assert.equal(step().check.attempts.at(-1)?.state, "passed"); assert.equal(record().contexts[record().selectedContextId].lessonPath?.position, 0);
		const other = record().contexts[record().selectedContextId].lessonPath!.lessons[0].steps[1]; assert.ok(other.kind === "try" && other.check.attempts.length === 0);
	}
	const saved = structuredClone(record()), owner = { cwd: h.cwd, planId: h.planId, workId: e?.id ?? h.workId }; await h.close();
	const reopened = await harness(t, { reopen: owner, editor: true }); reopened.write("a.txt", "passing bytes\n");
	await reopened.pick(saved.title); await reopened.pick("1 First");
	if (kind === "try") { reopened.key("l"); reopened.click("1  Trace and apply"); }
	else { reopened.key(KEY.right); reopened.key(KEY.right); reopened.key(KEY.enter); }
	await dim(reopened); assert.match(reopened.text(), /Check my changes/);
	reopened.write("a.txt", "saved after restart\n"); await active(reopened); assert.equal(reopened.state.contracts.length, 0); assert.deepEqual(reopened.snapshot().works[owner.workId], saved); assert.deepEqual(reopened.errors, []);
});

for (const kind of ["try", "work"] as const) test(`${kind}: a cancelled decision and a save during assessment consume no comparison baseline`, async (t) => {
	const { h, note, step, feedback, press } = await surface(t, kind, false), initial = structuredClone(h.work().cards[note.id].baselines);
	h.write("a.txt", "assess this\n"); await active(h); press(); await until(() => h.text().includes("No editor attached")); h.key(KEY.enter); await h.turn(); await active(h);
	const block = h.block("release"); t.after(block.release); h.state.script = [[...feedback(false, "provisional"), call("hold", "read", { path: "a.txt" })], block.step]; press();
	await until(() => h.text().includes("No editor attached")); h.click("Check saved files only", true); await block.entered;
	h.write("a.txt", "a later unassessed save\n"); block.release(); await h.turn(); await active(h);
	assert.deepEqual(h.work().cards[note.id].baselines, initial); if (kind === "try") assert.equal(step().check.attempts.at(-1)?.state, "cancelled");
	assert.deepEqual(h.errors, []);
});

test("native Lesson authoring appends an independent Try, keeps selection and cannot assess without a captured press", async (t) => {
	const { h, path } = await surface(t, "try"); h.key(KEY.left); assert.match(h.text(), /Lesson chat/);
	await h.say("Add a Try for the other edge case", [call("guide-read", "read", { path: "a.txt" })],
		[call("new-guidance", "pair_card", { kind: "guidance", path: "a.txt", start_line: 1, text: "Handle the edge case." })],
		async () => [call("new-try", "pair_lesson", { action: "code", card: Object.values(h.work().cards).find((card) => card.text === "Handle the edge case.")!.id, expect: ["Handles the edge case without mutation."], title: "Handle the edge case" })], []);
	assert.equal(h.result("new-try")?.isError, false, h.result("new-try")?.content?.[0]?.text); assert.equal(path().lessons[0].steps.length, 3); assert.match(h.text(), /Step 1 chat|Lesson chat/);
	await h.say("This looks right", [call("no-press", "pair_lesson", { action: "assess", passed: true, feedback: "Not an authentic check." })]);
	assert.equal(h.result("no-press")?.isError, true); assert.ok(path().lessons[0].steps.every((part) => part.kind === "try" && !part.check.attempts.length)); assert.deepEqual(h.errors, []);
});

for (const change of ["source", "dirty", "disconnect"] as const) test(`native Try: ${change} before publication cannot consume the baseline or another Try`, async (t) => {
	const { h, record, step, feedback, press } = await surface(t, "try"), block = h.block("release", feedback(true, "rejected")); t.after(block.release);
	h.write("a.txt", "captured\n"); await active(h); h.state.script = [block.step]; press(); await block.entered;
	if (change === "source") h.write("a.txt", "later save\n"); else if (change === "dirty") h.state.dirty = true; else h.disconnect();
	block.release(); await h.turn(); assert.equal(h.result("rejected")?.isError, true); assert.equal(step().check.attempts.at(-1)?.state, "cancelled");
	assert.equal(Object.values(record().evidence).filter((entry) => entry.kind === "code").length, 0); await active(h); assert.deepEqual(h.errors, []);
});

for (const appearance of ["dark", "light"] as const) test(`Try saved/unchanged/failed production frames fit PORT sizes (${appearance})`, async (t) => {
	initTheme(appearance); t.after(() => initTheme("dark")); const { h, feedback, press } = await surface(t, "try"); assert.equal(h.theme.appearance, appearance);
	for (const state of ["unchanged", "saved", "failed"] as const) {
		if (state === "saved") { h.write("a.txt", "saved for review\n"); await active(h); }
		if (state === "failed") { h.state.script = [feedback(false, "layout-fail"), []]; await h.settledRequest("layout assessment", press); assert.equal(h.result("layout-fail")?.isError, false); await dim(h); }
		for (const [width, height] of [[100, 30], [120, 40]]) {
			h.resize(height - h.nativeDock(width).split("\n").length); const lines = h.draw(width), text = lines.map(stripTerminalSequences).join("\n"), complete = h.text(width).split("\n");
			assert.ok(complete.length <= height && complete.every((line) => visibleWidth(line) <= width));
			assert.match(text, /Check my changes/); assert.match(text, state === "saved" ? /Saved change detected\./ : /Save a change to a\.txt first\./);
			if (state === "failed") assert.match(text, /Not yet\. Change the other binding\./);
			assert.doesNotMatch(text, /PRIVATE_TRY_KEY|before\n|Provisional only/);
		}
	}
	assert.deepEqual(h.errors, []);
});
