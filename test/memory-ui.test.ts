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
function open(h: Harness) {
	const x = h.text().split("\n")[1].indexOf("Options") + 1; h.mouse({ type: "click", button: "left", x, y: 1 });
	h.key("4"); pick(h, "Manage memory");
}
function pick(h: Harness, label: string) {
	for (let i = 0; i < 35; i++) { try { h.click(label, true); return; } catch { h.key(KEY.down); } }
	throw new Error(`Memory control not visible: ${label}\n${h.text()}`);
}
const draft = (): ObservationDraft => ({ concept: "Closures", context: "Lexical bindings", summary: "Explained captured state independently.", kind: "reasoning", outcome: "demonstrated", assistance: "independent", observedAt: "2026-10-01T09:00:00.000Z", source: { lesson: "a".repeat(64), evidence: "b".repeat(64) } });
function seed(memory: LearningMemory) { return memory.approve(memory.setEnabled(memory.snapshot(), true), draft()); }

test("Options exposes default-on memory without creating user data or running the model", async (t) => {
	const { h, memory } = await setup(t), before = h.plan().revision;
	open(h); assert.equal(existsSync(memory.defaultDirectory), false);
	assert.match(h.text(), /Enabled/); assert.match(h.text(), /explicitly recall matching/); assert.match(h.text(), /Deleting Work/);
	pick(h, "Disable memory"); assert.equal(memory.snapshot().enabled, true); pick(h, "Cancel");
	pick(h, "Disable memory"); pick(h, "Confirm"); assert.equal(memory.snapshot().enabled, false);
	pick(h, "Enable memory"); assert.equal(memory.snapshot().enabled, false); pick(h, "Cancel");
	pick(h, "Enable memory"); pick(h, "Confirm"); assert.equal(memory.snapshot().enabled, true);
	pick(h, "Back"); assert.match(h.text(), /Learning memory/); h.key(KEY.esc);
	assert.equal(h.plan().revision, before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("typed absolute custom paths are literal, preserve drafts, disable use and do not move observations", async (t) => {
	const { h, memory, home } = await setup(t), original = seed(memory), path = join(home, "typed-custom"); h.state.editorText = "Unsent prompt draft";
	open(h); pick(h, "Change location"); await h.turn();
	assert.match(h.dialogText(), /absolute directory/); assert.equal(h.state.editorText, "Unsent prompt draft");
	h.key(path); h.key(KEY.enter); await h.turn(); assert.match(h.text(), /Change memory location/); assert.equal(h.state.editorText, "Unsent prompt draft");
	assert.equal(memory.snapshot().directory, original.directory); pick(h, "Confirm");
	assert.equal(memory.snapshot().directory, path); assert.equal(memory.snapshot().enabled, false); assert.equal(memory.snapshot().observations.length, 0);
	pick(h, "Use default location"); pick(h, "Confirm"); assert.equal(memory.snapshot().observations.length, 1); assert.equal(memory.snapshot().enabled, false);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("cancelling local path input and stopping Pair cannot apply its pending action", async (t) => {
	const { h, memory } = await setup(t); const original = seed(memory); h.state.editorText = "keep me";
	open(h); pick(h, "Change location"); await h.turn(); h.key(KEY.esc); await h.turn();
	assert.equal(h.state.editorText, "keep me"); assert.deepEqual(memory.snapshot(), original);
	pick(h, "Change location"); await h.turn(); await h.command("/pair:stop");
	assert.deepEqual(memory.snapshot(), original); assert.equal(h.shown(), false); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("inspect/correct/forget work while disabled and never mutate local Work or Plan state", async (t) => {
	const { h, memory } = await setup(t), s = seed(memory); memory.setEnabled(s, false); const work = h.work(), plan = h.plan();
	open(h); pick(h, "Inspect observations"); pick(h, "Closures"); assert.match(h.text(), /independent/);
	pick(h, "Correct summary"); await h.turn(); h.key("Needed one hint to explain captured state."); h.key(KEY.enter); await h.turn();
	assert.equal(memory.snapshot().observations[0].summary, draft().summary); pick(h, "Save correction");
	assert.match(memory.snapshot().observations[0].summary, /one hint/); pick(h, "Closures"); pick(h, "Correct assistance"); pick(h, "assisted"); pick(h, "Save correction");
	assert.equal(memory.snapshot().observations[0].assistance, "assisted");
	pick(h, "Closures"); pick(h, "Forget observation"); pick(h, "Cancel"); assert.equal(memory.snapshot().observations.length, 1);
	pick(h, "Forget observation"); pick(h, "Confirm"); assert.equal(memory.snapshot().observations.length, 0);
	assert.deepEqual(h.work(), work); assert.deepEqual(h.plan(), plan); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("reviewed export/import and Forget topic/all preserve independent backups and refuse stale confirmations", async (t) => {
	const { h, memory, home } = await setup(t); seed(memory); const path = join(home, "backup.json");
	open(h); pick(h, "Export memory"); await h.turn(); h.key(path); h.key(KEY.enter); await h.turn(); assert.equal(existsSync(path), false); pick(h, "Confirm"); assert.ok(existsSync(path));
	pick(h, "Forget topic"); pick(h, "Closures"); pick(h, "Confirm"); assert.equal(memory.snapshot().observations.length, 0);
	pick(h, "Import memory"); await h.turn(); h.key(path); h.key(KEY.enter); await h.turn(); assert.match(h.text(), /Review memory import/); assert.equal(memory.snapshot().observations.length, 0);
	pick(h, "Cancel"); assert.equal(memory.snapshot().observations.length, 0);
	pick(h, "Import memory"); await h.turn(); h.key(path); h.key(KEY.enter); await h.turn(); pick(h, "Confirm"); assert.equal(memory.snapshot().observations.length, 1);
	pick(h, "Forget everything"); memory.correct(memory.snapshot(), memory.snapshot().observations[0].id, { summary: "A concurrent explicit correction." });
	pick(h, "Confirm"); assert.match(h.text(), /Learning memory changed/); assert.equal(memory.snapshot().observations.length, 1);
	assert.equal(JSON.parse(readFileSync(path, "utf8")).observations[0].summary, draft().summary); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("fresh Pi sessions inspect the same user record without original transcript or restored execution authority", async (t) => {
	const { h, memory } = await setup(t), saved = seed(memory); const old = h.session.sessionManager.getSessionFile();
	open(h); pick(h, "Inspect observations"); assert.match(h.text(), /Closures/); h.key(KEY.esc); h.key(KEY.esc);
	await h.command(`/pair:start --session ${JSON.stringify({ id: h.workId })}`); h.key(KEY.focus); if (old) rmSync(old, { force: true });
	open(h); pick(h, "Inspect observations"); assert.match(h.text(), /Closures/); assert.deepEqual(memory.snapshot(), saved); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("Work deletion discloses independent global retention and leaves observations for explicit Forget", async (t) => {
	const { h, memory } = await setup(t), saved = seed(memory), original = structuredClone(h.record());
	const item = await h.edit(async (storage) => (await storage.createWork({ title: "Delete this Work", profile: { ...h.record().profile, learning: { enabled: true, approach: "checked" } } })).value);
	h.key("h"); pick(h, item.title); await h.turn(); h.key(KEY.focus); h.key("w"); pick(h, "Manage…"); pick(h, "Delete work");
	assert.match(h.text().replace(/[│\s]+/g, " "), /global memory are kept/);
	await new Promise((resolve) => setTimeout(resolve, 520)); // A freshly opened Work ignores Enter briefly.
	h.key(KEY.enter); assert.ok(h.snapshot().works[item.id], "Cancel is first");
	pick(h, "Manage…"); pick(h, "Delete work"); await h.pick("Delete work");
	assert.equal(h.snapshot().works[item.id], undefined); assert.deepEqual(h.record(), original); assert.deepEqual(memory.snapshot(), saved);
	open(h); pick(h, "Forget everything"); pick(h, "Confirm"); assert.equal(memory.snapshot().observations.length, 0);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});