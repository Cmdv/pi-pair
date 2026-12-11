import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { LearningMemory, type ObservationDraft } from "../src/core/memory/memory.ts";
import { harness, KEY } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
async function setup(t: TestContext) {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "pair-memory-ui-"))), keys = ["HOME", "USERPROFILE", "LOCALAPPDATA", "XDG_DATA_HOME"];
	const old = keys.map((key) => process.env[key]);
	process.env.HOME = home; process.env.USERPROFILE = home; process.env.LOCALAPPDATA = join(home, "AppData", "Local"); process.env.XDG_DATA_HOME = join(home, ".local", "share");
	t.after(() => { keys.forEach((key, i) => { if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i]; }); rmSync(home, { recursive: true, force: true }); });
	const h = await harness(t); h.resize(60);
	return { h, memory: new LearningMemory(), home };
}
async function open(h: Harness) { await h.command("/pair:settings"); h.key("4"); }
function pick(h: Harness, label: string) {
	for (let i = 0; i < 35; i++) { try { h.click(label, true); return; } catch { h.key(KEY.down); } }
	throw new Error(`Memory control not visible: ${label}\n${h.text()}`);
}
const draft = (): ObservationDraft => ({ concept: "Closures", context: "Lexical bindings", summary: "Explained captured state independently.", kind: "reasoning", outcome: "demonstrated", assistance: "independent", observedAt: "2026-10-01T09:00:00.000Z", source: { lesson: "a".repeat(64), evidence: "b".repeat(64) } });
async function seed(memory: LearningMemory) { return memory.approve(memory.snapshot(), { ...draft(), project: { id: "c".repeat(64), name: "Example project" } }); }
const words = (h: Harness) => h.text().replace(/[│\s]+/g, " ");
const management = /Manage memory|Enable memory|Disable memory|Inspect observations|Export memory|Import memory|Forget everything/;

test("Settings explains automatic learning memory without creating data or running the model", async (t) => {
	const { h, memory } = await setup(t), before = h.plan().revision, saved = memory.snapshot(), disk = existsSync(memory.database);
	await open(h);
	assert.match(words(h), /automatically/); assert.match(words(h), /review/); assert.doesNotMatch(h.text(), management);
	assert.deepEqual(memory.snapshot(), saved); assert.equal(existsSync(memory.database), disk); h.key(KEY.esc);
	assert.equal(h.plan().revision, before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("the explanation does not expose stored observations or database paths and preserves the prompt", async (t) => {
	const { h, memory } = await setup(t), saved = await seed(memory); h.state.editorText = "Unsent prompt draft";
	await open(h); assert.doesNotMatch(h.text(), /workspace.sqlite|Closures|Example project/); assert.doesNotMatch(h.text(), management);
	assert.deepEqual(memory.snapshot(), saved); assert.equal(h.state.editorText, "Unsent prompt draft");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("closing Settings and stopping Pair cannot apply a memory action", async (t) => {
	const { h, memory } = await setup(t), original = await seed(memory); h.state.editorText = "keep me";
	await open(h); h.key(KEY.esc); await h.turn(); assert.equal(h.state.editorText, "keep me"); assert.deepEqual(memory.snapshot(), original);
	await open(h); await h.command("/pair:stop");
	assert.deepEqual(memory.snapshot(), original); assert.equal(h.shown(), false); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("browsing the explanatory section never mutates memory, Work or Plan state", async (t) => {
	const { h, memory } = await setup(t), saved = await seed(memory), work = h.work(), plan = h.plan();
	await open(h);
	for (const section of [1, 2, 3, 4, 1, 4]) { h.key(String(section)); h.draw(); }
	h.key(KEY.right); h.key(KEY.tab); h.key(KEY.down); h.key(KEY.esc);
	assert.deepEqual(memory.snapshot(), saved); assert.deepEqual(h.work(), work); assert.deepEqual(h.plan(), plan);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("Settings leaves independently managed notes and portable backups unchanged", async (t) => {
	const { h, memory, home } = await setup(t), saved = await seed(memory), path = join(home, "backup.json"); memory.export(saved, path);
	await open(h); assert.doesNotMatch(h.text(), management);
	const changed = await memory.correct(saved, saved.observations[0].id, { summary: "A separate reviewed correction." });
	h.draw(); h.key(KEY.esc); assert.deepEqual(memory.snapshot(), changed);
	assert.equal(JSON.parse(readFileSync(path, "utf8")).observations[0].summary, draft().summary);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("fresh Pi sessions keep the explanation and saved notes without restoring execution authority", async (t) => {
	const { h, memory } = await setup(t), saved = await seed(memory), old = h.session.sessionManager.getSessionFile();
	await open(h); assert.match(words(h), /automatically/); h.key(KEY.esc);
	await h.command(`/pair:start --session ${JSON.stringify({ id: h.workId })}`); h.key(KEY.focus); if (old) rmSync(old, { force: true });
	await open(h); assert.match(words(h), /automatically/); assert.doesNotMatch(h.text(), /Closures/);
	assert.deepEqual(memory.snapshot(), saved); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
test("Work deletion retains memory, and Settings sections keep bounded stable frames like Help", async (t) => {
	const { h, memory } = await setup(t), saved = await seed(memory), original = structuredClone(h.record());
	const item = await h.edit(async (storage) => (await storage.createWork({ title: "Delete this Work", profile: { ...h.record().profile, learning: { enabled: true, approach: "checked" } } })).value);
	await h.command(`/pair:start --session ${JSON.stringify({ id: item.id })}`); h.key(KEY.focus); h.key("w"); pick(h, "Manage Work"); pick(h, "Delete…");
	assert.match(words(h), /global learning memory are kept/);
	h.key(KEY.right); h.key(KEY.enter); await h.turn(); assert.ok(h.snapshot().works[item.id], "Cancel keeps the Work");
	pick(h, "Manage Work"); pick(h, "Delete…"); h.key(KEY.enter); await h.turn();
	assert.equal(h.snapshot().works[item.id], undefined); assert.deepEqual(h.record(), original); assert.deepEqual(memory.snapshot(), saved);
	await open(h);
	for (const rows of [48, 16]) for (const width of [50, 80, 130]) {
		h.resize(rows);
		const bounds = () => { const lines = h.draw(width).map(stripTerminalSequences); return [lines.findIndex(l => l.includes("Settings")), lines.findIndex(l => /\bclose\b/.test(l))]; };
		const initial = bounds(); assert.ok(initial[0] >= 0 && initial[1] > initial[0]);
		for (const section of [1, 3, 4, 1, 4]) {
			h.key(String(section)); assert.deepEqual(bounds(), initial, `section ${section} at ${width}×${rows}`);
			assert.ok(h.draw(width).every(line => visibleWidth(line) <= width));
		}
	}
	assert.deepEqual(memory.snapshot(), saved); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
