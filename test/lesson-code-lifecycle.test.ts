/** Real Pi learning requests and the existing editor bridge; no live editor/model acceptance. */
import assert from "node:assert/strict";
import { rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { currentStep, journeyFor, planPath, reasoningFor } from "../src/core/lesson.ts";
import { dismissThread } from "../src/core/history.ts";
import { sha256 } from "../src/core/hash.ts";
import { beginCode } from "../src/core/lesson-code.ts";
import { setDone, updateNote } from "../src/core/notes.ts";
import { defaultSettings } from "../src/core/settings.ts";
import * as store from "../src/core/store.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const settings = { ...defaultSettings(), driver: "user" as const, learning: "deep" as const };
const work = (h: Harness, id: string) => store.loadWork(h.cwd, id);
const path = (h: Harness, id: string, task?: string) => journeyFor(work(h, id), task)!;
const step = (h: Harness, id: string, task?: string) => currentStep(path(h, id, task))!;
const attempt = (h: Harness, id: string, task?: string) => step(h, id, task).code!.attempts.at(-1);
const assess = (passed = true, id = "assess") => [call(id, "pair_lesson", { action: "assess", passed, feedback: passed ? "Your implementation applies the distinction." : "Repair the edge case before continuing." })];
async function open(h: Harness, id: string) { await h.command(`/pair:start --session ${JSON.stringify({ id })}`); h.key(KEY.focus); h.key("l"); }
async function setup(h: Harness, attached = false) {
	const entry = store.createLesson(h.cwd, "Apply bindings", "Apply and explain the distinction", settings, attached ? "plan:flow" : undefined);
	await open(h, entry.id); const task = attached ? "1" : undefined;
	await h.say("I understand rebinding; let me apply it.", async () => [call("plan", "pair_lesson", { action: "plan", basis: "Apply the user's distinction", evidence: reasoningFor(work(h, entry.id), task).map((entry) => entry.id).slice(-1), steps: [{ title: "Apply it", expectation: "code" }, { title: "Explain it", expectation: "answer" }] })],
		[call("teach", "pair_lesson", { action: "teach", content: "Change the implementation yourself, then check the saved result." })],
		[call("source", "read", { path: "a.txt" })],
		[call("guidance", "pair_note", { path: "a.txt", start_line: 1, note: "Apply the distinction here and handle the edge case.", kind: "guidance" })],
		async () => [call("link", "pair_lesson", { action: "code", note: Object.values(work(h, entry.id).notes).find((note) => note.task === task)!.id })], []);
	assert.equal(h.result("link")?.isError, false); return entry.id;
}
async function check(h: Harness, id: string, passed = true, task?: string) {
	h.state.script = [assess(passed), []]; h.key("v");
	await until(() => attempt(h, id, task)?.state === (passed ? "passed" : "failed"), "settled code assessment"); await h.turn();
}
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>((done) => { resolve = done; }); return { promise, resolve }; };

test("a code result stays provisional until settlement, saves immutable note evidence, and waits for explicit Next exactly once", async (t) => {
	const h = await harness(t, { seed: false, editor: true }), id = await setup(h), original = structuredClone(Object.values(work(h, id).notes)[0]);
	h.write("a.txt", "after\n"); const block = h.block("release"); t.after(block.release);
	h.state.script = [assess(), block.step]; h.click("Check my changes", true); await block.entered;
	assert.equal(attempt(h, id)!.state, "checking"); assert.equal(attempt(h, id)!.result!.passed, true); assert.equal(path(h, id).position, 0);
	h.key("e"); assert.equal(path(h, id).position, 0); block.release(); await h.turn();
	assert.equal(attempt(h, id)!.state, "passed"); assert.equal(path(h, id).position, 0); assert.match(h.text(), /Next|Ready for Next/);
	const note = work(h, id).notes[original.id]; assert.deepEqual(note.code, original.code); assert.deepEqual(note.baselines, original.baselines);
	assert.equal(note.revisions!.at(-1)!.code.text, "after");
	assert.ok(work(h, id).history!.some((entry) => entry.check === attempt(h, id)!.id && entry.note === original.id && entry.step === step(h, id).id));
	h.state.script = [[call("next-teaching", "pair_lesson", { action: "teach", content: "Explain why the saved implementation works." })], []];
	h.key("e"); h.key("e"); await until(() => path(h, id).position === 1 && !!step(h, id).content && !h.session.isStreaming); await h.turn();
	assert.equal(work(h, id).history!.filter((entry) => entry.id.endsWith(":next")).length, 1); assert.deepEqual(h.errors, []);
});

test("failed checks need changes; a changed saved retry can pass and mouse Next advances", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h); h.write("a.txt", "incomplete\n"); await check(h, id, false);
	assert.equal(path(h, id).position, 0); assert.doesNotMatch(h.text().split("Check my changes").at(-1)!, /\bNext\b/);
	h.key("v"); await h.turn(); assert.equal(step(h, id).code!.attempts.length, 1); assert.match(h.text(), /unchanged|changed|No changes/i); h.key(KEY.esc);
	h.write("a.txt", "repaired\n"); await check(h, id); assert.equal(step(h, id).code!.attempts.length, 2);
	h.state.script = [[call("after-mouse", "pair_lesson", { action: "teach", content: "Explain the repaired distinction." })], []]; h.click("Next", true);
	await until(() => path(h, id).position === 1 && !h.session.isStreaming); await h.turn(); assert.deepEqual(h.errors, []);
});

test("passed code resumes without its originating Pi file; changed source cannot use the saved pass", async (t) => {
	const h = await harness(t, { seed: false, editor: true }), id = await setup(h); h.write("a.txt", "assessed\n"); await check(h, id);
	const saved = structuredClone(path(h, id)), old = h.session.sessionFile!; await open(h, id); rmSync(old);
	assert.deepEqual(path(h, id), saved); assert.match(h.text(), /Pass saved|Ready for Next/);
	h.write("a.txt", "later unassessed edit\n"); h.key("e"); await h.turn(); assert.equal(path(h, id).position, 0); assert.match(h.text(), /source.*changed|check the code again/i); h.key(KEY.esc);
	h.write("a.txt", "assessed\n"); h.state.script = [[call("resume-teach", "pair_lesson", { action: "teach", content: "Explain the captured result." })], []]; h.key("e");
	await until(() => path(h, id).position === 1 && !h.session.isStreaming); await h.turn(); assert.deepEqual(h.errors, []);
});

for (const kind of ["dirty", "missing-capability", "disconnected", "unchanged"] as const) test(`code Check refuses ${kind} source/editor state without starting an attempt`, async (t) => {
	const h = await harness(t, { seed: false, editor: kind !== "unchanged", bufferState: kind !== "missing-capability" }), id = await setup(h);
	if (kind !== "unchanged") h.write("a.txt", "saved change\n");
	if (kind === "dirty") h.state.dirty = true;
	if (kind === "disconnected") { h.disconnect(); await h.turn(); if (h.text().includes("Pair error")) h.key(KEY.esc); }
	h.key("v"); await h.turn(); assert.equal(step(h, id).code!.attempts.length, 0); assert.equal(path(h, id).position, 0); assert.deepEqual(h.errors, []);
});

test("only a captured UI check may assess; guide requests cannot pass, advance or write code", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h), before = structuredClone(path(h, id));
	await h.say("Discuss without assessing", assess(), [call("write", "write", { path: "a.txt", content: "model must not implement\n" })], []);
	assert.ok(h.result("assess")?.isError); assert.ok(h.result("write")?.isError); assert.deepEqual(path(h, id), before); assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
});

for (const change of ["off", "explain", "driver", "depth", "closed", "task", "plan", "stop", "deleted", "guidance", "done", "dismissed"] as const) test(`queued code Check refuses ${change} changes`, async (t) => {
	const attached = change === "task" || change === "plan", h = await harness(t, { seed: attached, place: "plan" }), id = await setup(h, attached), task = attached ? "1" : undefined;
	h.write("a.txt", "changed\n"); const acquired = deferred(), release = deferred(); t.after(release.resolve);
	const locked = withFileMutationQueue(store.workFileOf(h.cwd, id), async () => { acquired.resolve(); await release.promise; }); await acquired.promise; h.key("v");
	const base = work(h, id), note = Object.values(base.notes)[0];
	if (["off", "explain", "driver", "depth"].includes(change)) store.saveWork(h.cwd, id, { ...base, settings: { ...settings, ...(change === "driver" ? { driver: "model" as const } : { learning: change === "depth" ? "lesson" as const : change === "off" ? "off" as const : "explain" as const }) } });
	else if (change === "closed") store.updateEntry(h.cwd, id, { open: false });
	else if (change === "task") { h.key("u"); h.click("2  Second", true); }
	else if (change === "plan") store.savePlan(h.cwd, id, { ...h.plan(), goal: "Newer plan" }, h.plan().revision);
	else if (change === "stop" || change === "deleted") { await h.session.prompt("/pair:stop"); if (change === "deleted") store.removeEntry(h.cwd, id); }
	else if (change === "guidance") store.saveWork(h.cwd, id, { ...base, notes: updateNote(base.notes, note.id, { text: "A newer requirement" }) });
	else if (change === "done") store.saveWork(h.cwd, id, { ...base, notes: setDone(base.notes, note.id, true) });
	else store.saveWork(h.cwd, id, dismissThread(base, note.id));
	release.resolve(); await locked; await h.turn();
	if (change === "deleted") assert.equal(store.entryOf(h.cwd, id), undefined);
	else { assert.equal(path(h, id, task).position, 0); assert.equal(step(h, id, task).code!.attempts.length, 0); }
	assert.deepEqual(h.errors, []);
});

for (const change of ["abort", "source", "guidance", "mode", "disconnect"] as const) test(`a provisional pass cannot unlock after ${change} before settlement`, async (t) => {
	const h = await harness(t, { seed: false, editor: true }), id = await setup(h); h.write("a.txt", "checked\n");
	const block = h.block(change === "abort" ? "abort" : "release"); t.after(block.release); h.state.script = [assess(), block.step]; h.key("v"); await block.entered;
	if (change === "abort") await h.session.abort();
	else {
		if (change === "source") h.write("a.txt", "newer source\n");
		else if (change === "mode") store.saveWork(h.cwd, id, { ...work(h, id), settings: { ...settings, learning: "off" } });
		else if (change === "guidance") { const base = work(h, id), note = Object.values(base.notes)[0]; store.saveWork(h.cwd, id, { ...base, notes: updateNote(base.notes, note.id, { text: "New guidance" }) }); }
		else h.disconnect();
		block.release();
	}
	await h.turn(); assert.equal(path(h, id).position, 0); assert.equal(attempt(h, id)!.state, "cancelled"); assert.deepEqual(h.errors, []);
});

test("aborted checks can retry unchanged unassessed bytes and old read evidence is not execution authority", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h); h.write("a.txt", "changed\n");
	const block = h.block("abort"); h.state.script = [assess(), block.step]; h.key("v"); await block.entered; await h.session.abort(); await h.turn();
	assert.equal(attempt(h, id)!.state, "cancelled"); await check(h, id); assert.deepEqual(step(h, id).code!.attempts.map((entry) => entry.state), ["cancelled", "passed"]);
	await h.say("History is not a fresh source read", [call("unread-write", "write", { path: "a.txt", content: "must not write\n" })], []); assert.ok(h.result("unread-write")?.isError); assert.deepEqual(h.errors, []);
});

test("code checks preserve attached plan approval, task isolation and fixed controls at narrow sizes", async (t) => {
	const h = await harness(t, { place: "plan", editor: true }), id = await setup(h, true), plan = structuredClone(h.plan()); h.write("a.txt", "changed\n"); await check(h, id, true, "1");
	const first = structuredClone(path(h, id, "1"));
	for (const rows of [12, 16, 30]) for (const width of [38, 42, 64, 80, 130]) { h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); }
	h.resize(48); h.key("u"); h.click("2  Second", true); assert.equal(journeyFor(work(h, id), "2"), undefined); assert.deepEqual(path(h, id, "1"), first); assert.deepEqual(h.plan(), plan);
	assert.ok(work(h, id).history!.filter((entry) => entry.check).every((entry) => entry.task === "1" && entry.note)); assert.deepEqual(h.errors, []);
});

for (const change of ["dirty", "source", "guidance", "dismissed", "plan", "stop"] as const) test(`queued code Next revalidates ${change} without advancing`, async (t) => {
	const attached = change === "plan", h = await harness(t, { seed: attached, place: "plan", editor: true }), id = await setup(h, attached), task = attached ? "1" : undefined;
	h.write("a.txt", "passed source\n"); await check(h, id, true, task);
	const acquired = deferred(), release = deferred(); t.after(release.resolve);
	const locked = withFileMutationQueue(store.workFileOf(h.cwd, id), async () => { acquired.resolve(); await release.promise; }); await acquired.promise; h.key("e");
	const base = work(h, id), note = Object.values(base.notes)[0];
	if (change === "dirty") h.state.dirty = true;
	else if (change === "source") h.write("a.txt", "not assessed\n");
	else if (change === "guidance") store.saveWork(h.cwd, id, { ...base, notes: updateNote(base.notes, note.id, { text: "New requirement" }) });
	else if (change === "dismissed") store.saveWork(h.cwd, id, dismissThread(base, note.id));
	else if (change === "plan") store.savePlan(h.cwd, id, { ...h.plan(), goal: "Changed before Next" }, h.plan().revision);
	else await h.session.prompt("/pair:stop");
	release.resolve(); await locked; await h.turn(); assert.equal(path(h, id, task).position, 0);
	assert.ok(!work(h, id).history!.some((entry) => entry.id.endsWith(":next"))); assert.deepEqual(h.errors, []);
});

for (const change of ["guidance", "revision", "preference"] as const) test(`editor-await code Check preserves or refuses concurrent ${change}`, async (t) => {
	const h = await harness(t, { seed: false, editor: true }), id = await setup(h); h.write("a.txt", "saved implementation\n");
	const acquired = deferred(), release = deferred(); t.after(release.resolve); let held = false;
	h.state.bridgeGate = async (method) => { if (method === "buffer_state" && !held) { held = true; acquired.resolve(); await release.promise; } };
	h.state.script = [assess(), []]; h.key("v"); await acquired.promise;
	const base = work(h, id), note = Object.values(base.notes)[0];
	if (change === "guidance") store.saveWork(h.cwd, id, { ...base, notes: updateNote(base.notes, note.id, { text: "New requirement during editor check" }) });
	else if (change === "preference") store.saveWork(h.cwd, id, { ...base, settings: { ...base.settings, help: "examples" } });
	else store.saveWork(h.cwd, id, planPath(base, undefined, path(h, id).revision, "Newer future", reasoningFor(base).map((entry) => entry.id).slice(-1), [{ title: "New future", expectation: "answer" }]));
	release.resolve(); await h.turn();
	if (change === "preference") { assert.equal(attempt(h, id)!.state, "passed"); assert.equal(work(h, id).settings.help, "examples"); }
	else { assert.equal(step(h, id).code!.attempts.length, 0); if (change === "guidance") assert.match(work(h, id).notes[note.id].text, /New requirement/); else assert.equal(path(h, id).steps[1].title, "New future"); }
	assert.deepEqual(h.errors, []);
});

test("the existing Notes Check routes to the linked lesson check without changing original baselines", async (t) => {
	const h = await harness(t, { seed: false, editor: true }), id = await setup(h), original = structuredClone(Object.values(work(h, id).notes)[0]);
	h.write("a.txt", "via note check\n"); h.state.script = [assess(), []];
	h.key("n"); h.key(KEY.tab); h.click("Check my changes", true);
	await until(() => attempt(h, id)?.state === "passed", "Notes code assessment"); await h.turn(); assert.equal(attempt(h, id)!.state, "passed"); assert.equal(path(h, id).position, 0);
	assert.deepEqual(work(h, id).notes[original.id].baselines, original.baselines); assert.deepEqual(h.errors, []);
});

test("an interrupted check resumes without authority and can retry; symlink escapes cannot be checked", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h); h.write("a.txt", "unassessed implementation\n");
	const block = h.block("abort"); h.state.script = [block.step]; h.key("v"); await block.entered;
	await h.session.abort(); await h.turn(); const old = h.session.sessionFile!; await open(h, id); rmSync(old);
	assert.equal(attempt(h, id)!.state, "cancelled"); await check(h, id); assert.equal(path(h, id).position, 0);
	h.write("a.txt", "new implementation\n"); rmSync(join(h.cwd, "a.txt")); symlinkSync(join(process.cwd(), "package.json"), join(h.cwd, "a.txt"));
	h.key("e"); await h.turn(); assert.equal(path(h, id).position, 0); assert.deepEqual(h.errors, []);
});

test("a persisted checking attempt without its runtime resumes as interrupted, never a pass or assessment authority", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h), text = "saved but not yet assessed\n";
	h.write("a.txt", text);
	store.saveWork(h.cwd, id, beginCode(work(h, id), undefined, path(h, id).revision, step(h, id).id, { "a.txt": { digest: sha256(Buffer.from(text)), text } }));
	const old = h.session.sessionFile!; await open(h, id); rmSync(old);
	assert.equal(attempt(h, id)!.state, "checking"); assert.match(h.text(), /previous check did not finish/);
	h.key("e"); await h.turn(); assert.equal(path(h, id).position, 0);
	await h.say("Do not adopt a saved attempt as this request's authority", assess(), []);
	assert.ok(h.result("assess")?.isError); assert.equal(attempt(h, id)!.state, "checking");
	await check(h, id);
	assert.deepEqual(step(h, id).code!.attempts.map((entry) => entry.state), ["cancelled", "passed"]);
	assert.equal(path(h, id).position, 0); assert.ok(!work(h, id).history!.some((entry) => entry.id.endsWith(":next"))); assert.deepEqual(h.errors, []);
});
