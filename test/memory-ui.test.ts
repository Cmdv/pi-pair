import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { LearningMemory, type ObservationDraft } from "../src/core/memory/memory.ts";
import { harness, KEY } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
async function setup(t: TestContext) {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "pair-memory-ui-"))), keys = ["HOME", "USERPROFILE", "LOCALAPPDATA", "XDG_DATA_HOME"];
	const old = keys.map((key) => process.env[key]);
	process.env.HOME = home; process.env.USERPROFILE = home; process.env.LOCALAPPDATA = join(home, "AppData", "Local"); process.env.XDG_DATA_HOME = join(home, ".local", "share");
	t.after(() => { keys.forEach((key, i) => { if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i]; }); rmSync(home, { recursive: true, force: true }); });
	return { h: await harness(t), memory: new LearningMemory(), home };
}
async function open(h: Harness) {
	await h.command("/pair:settings");
	h.key("4"); pick(h, "Manage memory");
}
function pick(h: Harness, label: string) {
	for (let i = 0; i < 35; i++) { try { h.click(label, true); return; } catch { h.key(KEY.down); } }
	throw new Error(`Memory control not visible: ${label}\n${h.text()}`);
}
const draft = (): ObservationDraft => ({ concept: "Closures", context: "Lexical bindings", summary: "Explained captured state independently.", kind: "reasoning", outcome: "demonstrated", assistance: "independent", observedAt: "2026-10-01T09:00:00.000Z", source: { lesson: "a".repeat(64), evidence: "b".repeat(64) } });
async function seed(memory: LearningMemory) { return memory.approve(await memory.setEnabled(memory.snapshot(), true), { ...draft(), project: { id: "c".repeat(64), name: "Example project" } }); }

test("Settings exposes default-on memory without creating user data or running the model", async (t) => {
	const { h, memory } = await setup(t), before = h.plan().revision;
	await open(h); assert.equal(memory.snapshot().observations.length, 0);
	assert.match(h.text(), /Enabled/); assert.match(h.text(), /matching observations/); assert.match(h.text(), /Deleting Work/);
	pick(h, "Disable memory"); assert.equal(memory.snapshot().enabled, true); pick(h, "Cancel");
	pick(h, "Disable memory"); h.key(KEY.enter); await h.turn(); assert.equal(memory.snapshot().enabled, false);
	pick(h, "Enable memory"); assert.equal(memory.snapshot().enabled, false); pick(h, "Cancel");
	pick(h, "Enable memory"); h.key(KEY.enter); await h.turn(); assert.equal(memory.snapshot().enabled, true);
	pick(h, "Cancel"); assert.match(h.text(), /Learning memory/); h.key(KEY.esc);
	assert.equal(h.plan().revision, before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("memory uses the shared database and inspection shows project provenance", async (t) => {
	const { h, memory } = await setup(t); await seed(memory); h.state.editorText = "Unsent prompt draft";
	await open(h); assert.doesNotMatch(h.text(), /workspace.sqlite/); pick(h, "Show files"); assert.match(h.text(), /workspace.sqlite/); pick(h, "Close"); assert.doesNotMatch(h.text(), /Change location|Use default location/);
	pick(h, "Inspect observations"); pick(h, "Closures"); assert.match(h.text(), /Example project/);
	assert.equal(h.state.editorText, "Unsent prompt draft"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("cancelling local path input and stopping Pair cannot apply its pending action", async (t) => {
	const { h, memory } = await setup(t); const original = await seed(memory); h.state.editorText = "keep me";
	await open(h); pick(h, "Export memory"); pick(h, "All memory"); await h.turn(); h.key(KEY.esc); await h.turn();
	assert.equal(h.state.editorText, "keep me"); assert.deepEqual(memory.snapshot(), original);
	pick(h, "Export memory"); pick(h, "All memory"); await h.turn(); await h.command("/pair:stop");
	assert.deepEqual(memory.snapshot(), original); assert.equal(h.shown(), false); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("inspect/correct/forget work while disabled and never mutate local Work or Plan state", async (t) => {
	const { h, memory } = await setup(t), s = await seed(memory); await memory.setEnabled(s, false); const work = h.work(), plan = h.plan();
	await open(h); pick(h, "Inspect observations"); pick(h, "Closures"); assert.match(h.text(), /independent/);
	pick(h, "Correct summary"); await h.turn(); h.key("Needed one hint to explain captured state."); h.key(KEY.enter); await h.turn();
	assert.equal(memory.snapshot().observations[0].summary, draft().summary); pick(h, "Save correction"); await h.turn();
	assert.match(memory.snapshot().observations[0].summary, /one hint/); pick(h, "Closures"); pick(h, "Correct assistance"); pick(h, "assisted"); pick(h, "Save correction"); await h.turn();
	assert.equal(memory.snapshot().observations[0].assistance, "assisted");
	pick(h, "Closures"); pick(h, "Forget observation"); pick(h, "Cancel"); assert.equal(memory.snapshot().observations.length, 1);
	pick(h, "Forget observation"); h.key(KEY.enter); await h.turn(); assert.equal(memory.snapshot().observations.length, 0);
	assert.deepEqual(h.work(), work); assert.deepEqual(h.plan(), plan); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("reviewed export/import and Forget topic/all preserve independent backups and refuse stale confirmations", async (t) => {
	const { h, memory, home } = await setup(t); await seed(memory); const path = join(home, "backup.json");
	await open(h); pick(h, "Export memory"); pick(h, "All memory"); await h.turn(); h.key(path); h.key(KEY.enter); await h.turn(); assert.equal(existsSync(path), false); h.key(KEY.enter); await h.turn(); assert.ok(existsSync(path));
	pick(h, "Forget topic"); pick(h, "Closures"); h.key(KEY.enter); await h.turn(); assert.equal(memory.snapshot().observations.length, 0);
	pick(h, "Import memory"); await h.turn(); h.key(path); h.key(KEY.enter); await h.turn(); assert.match(h.text(), /Review memory import/); assert.equal(memory.snapshot().observations.length, 0);
	pick(h, "Cancel"); assert.equal(memory.snapshot().observations.length, 0);
	pick(h, "Import memory"); await h.turn(); h.key(path); h.key(KEY.enter); await h.turn(); h.key(KEY.enter); await h.turn(); assert.equal(memory.snapshot().observations.length, 1);
	pick(h, "Forget everything"); await memory.correct(memory.snapshot(), memory.snapshot().observations[0].id, { summary: "A concurrent explicit correction." });
	h.key(KEY.enter); await h.turn(); assert.match(h.text(), /This changed while you were looking at it/); assert.equal(memory.snapshot().observations.length, 1);
	assert.equal(JSON.parse(readFileSync(path, "utf8")).observations[0].summary, draft().summary); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("fresh Pi sessions inspect the same user record without original transcript or restored execution authority", async (t) => {
	const { h, memory } = await setup(t), saved = await seed(memory); const old = h.session.sessionManager.getSessionFile();
	await open(h); pick(h, "Inspect observations"); assert.match(h.text(), /Closures/); h.key(KEY.esc); h.key(KEY.esc);
	await h.command(`/pair:start --session ${JSON.stringify({ id: h.workId })}`); h.key(KEY.focus); if (old) rmSync(old, { force: true });
	await open(h); pick(h, "Inspect observations"); assert.match(h.text(), /Closures/); assert.deepEqual(memory.snapshot(), saved); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("Work deletion discloses independent global retention and leaves observations for explicit Forget", async (t) => {
	const { h, memory } = await setup(t), saved = await seed(memory), original = structuredClone(h.record());
	const item = await h.edit(async (storage) => (await storage.createWork({ title: "Delete this Work", profile: { ...h.record().profile, learning: { enabled: true, approach: "checked" } } })).value);
	await h.command(`/pair:start --session ${JSON.stringify({ id: item.id })}`); h.key(KEY.focus); h.key("w"); pick(h, "Manage Work"); pick(h, "Delete…");
	assert.match(h.text().replace(/[│\s]+/g, " "), /global learning memory are kept/);
	h.key(KEY.right); h.key(KEY.enter); await h.turn(); assert.ok(h.snapshot().works[item.id], "Cancel keeps the Work");
	pick(h, "Manage Work"); pick(h, "Delete…"); h.key(KEY.enter); await h.turn();
	assert.equal(h.snapshot().works[item.id], undefined); assert.deepEqual(h.record(), original); assert.deepEqual(memory.snapshot(), saved);
	await open(h); pick(h, "Forget everything"); h.key(KEY.enter); await h.turn(); assert.equal(memory.snapshot().observations.length, 0);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});