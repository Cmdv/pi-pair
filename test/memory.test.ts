import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { LearningMemory, memoryDirectory, type ObservationDraft } from "../src/core/memory/memory.ts";

function fixture(t: TestContext) {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "pair-memory-")));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const memory = new LearningMemory(home, "darwin", {}), root = join(home, ".config", "pi-pair");
	return { memory, home, root, data: join(root, "learning-memory.json"), prefs: join(root, "learning-preferences.json") };
}
const draft = (change: Partial<ObservationDraft> = {}): ObservationDraft => ({ concept: "Closures", context: "JavaScript lexical scope", summary: "Explained why a captured binding changes across calls.", kind: "reasoning", outcome: "demonstrated", assistance: "independent", observedAt: "2026-10-01T09:00:00.000Z", source: { lesson: "a".repeat(64), evidence: "b".repeat(64) }, ...change });
const enabled = (m: LearningMemory) => m.setEnabled(m.snapshot(), true);

test("native paths honor settled macOS, non-roaming Windows and absolute XDG data policy", () => {
	assert.equal(memoryDirectory("darwin", "/people/me", { XDG_DATA_HOME: "/other" }), "/people/me/.config/pi-pair");
	for (const value of [undefined, "", "relative"]) assert.equal(memoryDirectory("linux", "/people/me", { XDG_DATA_HOME: value }), "/people/me/.local/share/pi-pair");
	assert.equal(memoryDirectory("linux", "/people/me", { XDG_DATA_HOME: "/data" }), "/data/pi-pair");
	assert.equal(memoryDirectory("win32", "C:\\Users\\me", { LOCALAPPDATA: "D:\\Local" }), "D:\\Local\\pi-pair");
	assert.equal(memoryDirectory("win32", "C:\\Users\\me", { LOCALAPPDATA: "relative", APPDATA: "Z:\\Roaming" }), "C:\\Users\\me\\AppData\\Local\\pi-pair");
});
test("read-only inspection is enabled by default and creates no user data", (t) => {
	const { memory, root } = fixture(t);
	assert.equal(memory.snapshot().enabled, true); assert.deepEqual(memory.readEnabled(memory.snapshot()).observations, []); assert.equal(existsSync(root), false);
	assert.equal(existsSync(join(root, "learning-memory.json")), false);
});
test("explicit consent persists private preferences and compact evidence across fresh store instances", (t) => {
	const { memory, home, root, data, prefs } = fixture(t);
	const saved = memory.approve(enabled(memory), draft());
	assert.deepEqual(new LearningMemory(home, "darwin", {}).snapshot(), saved);
	assert.equal(saved.observations.length, 1);
	assert.equal(saved.observations[0].assistance, "independent");
	if (process.platform !== "win32") for (const [path, mode] of [[root, 0o700], [data, 0o600], [prefs, 0o600]] as const) assert.equal(statSync(path).mode & 0o777, mode);
	assert.doesNotMatch(readFileSync(data, "utf8"), /transcript|mastery|confidence|projectPath/);
});
test("self-report, assisted demonstration and contrary evidence remain distinct dated observations", (t) => {
	const { memory } = fixture(t); let s = enabled(memory);
	s = memory.approve(s, draft({ kind: "self-report", outcome: "reported", assistance: "unknown" }));
	s = memory.approve(s, draft({ assistance: "assisted", source: { lesson: "c".repeat(64), evidence: "d".repeat(64) } }));
	s = memory.approve(s, draft({ outcome: "difficulty", context: "Python lexical scope", source: { lesson: "e".repeat(64), evidence: "f".repeat(64) } }));
	assert.equal(s.observations.length, 3); assert.equal(s.observations[0].outcome, "reported"); assert.equal(s.observations[1].outcome, "demonstrated"); assert.equal(s.observations[2].outcome, "difficulty");
	assert.throws(() => memory.approve(s, draft({ kind: "self-report" })), /Self-reported/);
});
test("repeated reviewed evidence deduplicates irrespective of property order, but cannot overwrite an observation", (t) => {
	const { memory } = fixture(t); let s = memory.approve(enabled(memory), draft());
	const reordered = Object.fromEntries(Object.entries(draft()).reverse()) as ObservationDraft;
	s = memory.approve(s, reordered); assert.equal(s.observations.length, 1);
	assert.throws(() => memory.approve(s, draft({ summary: "A different claim." })), /correct it explicitly/);
	assert.equal(memory.snapshot().observations[0].summary, draft().summary);
});
for (const change of [
	{ code: "private code" }, { summary: "private\nconversation" }, { context: "/Users/me/client/src" },
	{ summary: "See https://private.example/repo" }, { summary: "```source```" }, { summary: "token ghp_1234567890abcdef" },
	{ source: { lesson: "client-project", evidence: "raw-question" } }, { observedAt: "2026-02-31T09:00:00.000Z" }, { confidence: 0.9 },
]) test(`strict compact validation refuses ${Object.keys(change).join(",")} without corrupting existing evidence`, (t) => {
	const { memory, data } = fixture(t); const s = memory.approve(enabled(memory), draft()), before = readFileSync(data, "utf8");
	assert.throws(() => memory.approve(s, { ...draft(), ...change } as ObservationDraft)); assert.equal(readFileSync(data, "utf8"), before);
});
test("corrections retain evidence identity and observation date without rewriting other achievements", (t) => {
	const { memory } = fixture(t); const before = memory.approve(enabled(memory), draft()), old = before.observations[0];
	const s = memory.correct(before, old.id, { summary: "Needed a hint to identify the binding.", assistance: "assisted" });
	assert.equal(s.observations[0].id, old.id); assert.equal(s.observations[0].observedAt, old.observedAt); assert.deepEqual(s.observations[0].source, old.source); assert.ok(s.observations[0].correctedAt);
	assert.throws(() => memory.correct(s, old.id, { source: draft().source } as never), /Only conceptual/);
});
for (const topic of [undefined, "Closures"]) test(`Forget ${topic ?? "everything"} invalidates delayed saves and leaves an empty protective revision`, (t) => {
	const { memory, data } = fixture(t); const before = memory.approve(enabled(memory), draft());
	const after = memory.forget(before, topic); assert.equal(after.observations.length, 0); assert.ok(after.revision > before.revision); assert.ok(existsSync(data));
	assert.throws(() => memory.approve(before, draft()), /changed/); assert.deepEqual(memory.snapshot().observations, []);
});
test("disable retains inspection/correction/forget controls but refuses stale or new collection", (t) => {
	const { memory, home } = fixture(t); const s = memory.approve(enabled(memory), draft()), off = memory.setEnabled(s, false);
	assert.equal(new LearningMemory(home, "darwin", {}).snapshot().enabled, false);
	assert.equal(off.observations.length, 1); assert.throws(() => memory.approve(s, draft()), /changed/); assert.throws(() => memory.approve(off, draft()), /Enable/);
	const corrected = memory.correct(off, off.observations[0].id, { summary: "Corrected while disabled." });
	assert.equal(memory.forget(corrected).observations.length, 0);
});
test("cancelled controls and a guard invalidated after locking cannot write", (t) => {
	const { memory, data } = fixture(t); const s = memory.approve(enabled(memory), draft()), before = readFileSync(data, "utf8");
	assert.throws(() => memory.forget(s, undefined, () => false), /cancelled/);
	let calls = 0; assert.throws(() => memory.correct(s, s.observations[0].id, { summary: "Late." }, () => ++calls < 3), /cancelled/);
	assert.equal(readFileSync(data, "utf8"), before); assert.equal(existsSync(data + ".lock"), false);
});
test("custom location switches disable use and neither merge nor delete records; tilde uses the learner home", (t) => {
	const { memory, home, data } = fixture(t); const original = memory.approve(enabled(memory), draft());
	const custom = memory.setDirectory(original, "~/custom-memory"); assert.equal(custom.directory, join(home, "custom-memory")); assert.equal(custom.enabled, false); assert.equal(custom.observations.length, 0); assert.ok(existsSync(data));
	assert.throws(() => memory.approve(original, draft()), /changed/);
	const back = memory.setDirectory(custom, ""); assert.equal(back.enabled, false); assert.equal(back.observations.length, 1);
	assert.throws(() => memory.setDirectory(back, "project-relative"), /absolute/);
});
test("export/import is private, reviewed, idempotent, independent of source lessons, and does not enable collection", (t) => {
	const { memory, home } = fixture(t); const original = memory.approve(enabled(memory), draft()), path = join(home, "backup.json"); memory.export(original, path);
	const other = new LearningMemory(join(home, "second-user"), "darwin", {}), imported = other.importReviewed(other.setEnabled(other.snapshot(), false), other.readImport(path));
	assert.equal(imported.enabled, false); assert.equal(imported.observations.length, 1); assert.ok(imported.observations[0].importedAt);
	assert.equal(other.importReviewed(imported, other.readImport(path)).observations.length, 1);
	assert.throws(() => memory.export(original, path), /EEXIST/);
	for (const name of ["learning-memory.json", "Learning-Memory.JSON", "learning-memory.json.lock", "LEARNING-PREFERENCES.JSON"]) assert.throws(() => memory.export(original, join(original.directory, name)), /separate/);
	assert.throws(() => other.importReviewed(other.snapshot(), [{ ...original.observations[0], summary: "Conflicting evidence." }]), /conflicts/);
	assert.equal(other.snapshot().observations[0].summary, draft().summary);
});
test("malformed/oversized/transcript imports fail without touching preferences or existing observations", (t) => {
	const { memory, home, data, prefs } = fixture(t); const s = memory.approve(enabled(memory), draft()), before = [readFileSync(data, "utf8"), readFileSync(prefs, "utf8")], path = join(home, "bad.json");
	for (const body of ["{", JSON.stringify({ version: 1, observations: s.observations, transcript: "private" }), " ".repeat(1024 * 1024 + 1)]) {
		writeFileSync(path, body, { mode: 0o600 }); assert.throws(() => memory.readImport(path)); assert.deepEqual([readFileSync(data, "utf8"), readFileSync(prefs, "utf8")], before);
	}
});
test("corrupt records/preferences, symlinks and unsafe permissions fail closed rather than resetting data", (t) => {
	const { memory, home, data, prefs } = fixture(t); const s = memory.approve(enabled(memory), draft()), raw = readFileSync(data, "utf8"), p = readFileSync(prefs, "utf8");
	writeFileSync(data, "bad"); assert.throws(() => memory.snapshot(), /Invalid/); assert.equal(readFileSync(data, "utf8"), "bad"); writeFileSync(data, raw);
	writeFileSync(prefs, JSON.stringify({ version: 1, revision: 2, enabled: true, directory: "relative" })); assert.throws(() => memory.snapshot(), /directory/); writeFileSync(prefs, p);
	if (process.platform !== "win32") { chmodSync(data, 0o644); assert.throws(() => memory.snapshot(), /private/); chmodSync(data, 0o600); }
	const sym = join(home, "symlink.json"); symlinkSync(data, sym); assert.throws(() => memory.readImport(sym));
	const symDir = join(home, "symbolic-location"); symlinkSync(s.directory, symDir, "dir"); assert.throws(() => memory.setDirectory(s, symDir), /symlink/);
});
test("an interrupted lock is not stolen and a stale snapshot cannot lose another writer's observation", (t) => {
	const { memory, home, data } = fixture(t); const before = enabled(memory); writeFileSync(data + ".lock", "", { mode: 0o600 });
	assert.throws(() => memory.approve(before, draft()), /busy|interrupted lock/); rmSync(data + ".lock");
	const other = new LearningMemory(home, "darwin", {}), captured = other.snapshot(); memory.approve(before, draft());
	assert.throws(() => other.approve(captured, draft({ concept: "Promises" })), /changed/); assert.equal(memory.snapshot().observations.length, 1);
});
test("simultaneous project processes serialize shared persistence without silently dropping or resurrecting observations", async (t) => {
	const { memory, home } = fixture(t); enabled(memory);
	const url = new URL("../src/core/memory/memory.ts", import.meta.url).href;
	const script = `import {LearningMemory} from ${JSON.stringify(url)}; const m=new LearningMemory(process.argv[1], 'darwin', {}), s=m.snapshot(); process.send('ready'); process.on('message', d=>{try {m.approve(s,d);process.send('saved')}catch(e){process.send(e.message)}finally{process.disconnect()}});`;
	const children = [0, 1].map(() => spawn(process.execPath, ["--input-type=module", "-e", script, home], { stdio: ["ignore", "pipe", "pipe", "ipc"] }));
	t.after(() => children.forEach((child) => { if (child.exitCode === null) child.kill(); }));
	const ready = children.map((child) => new Promise<void>((resolve, reject) => { child.once("error", reject); child.once("message", () => resolve()); }));
	await Promise.all(ready);
	const results = children.map((child) => new Promise<string>((resolve, reject) => { child.once("error", reject); child.once("message", (message) => resolve(String(message))); }));
	children.forEach((child, i) => child.send(draft({ concept: `Concept ${i}` })));
	const outcomes = await Promise.all(results);
	assert.equal(outcomes.filter((o) => o === "saved").length, 1); assert.match(outcomes.find((o) => o !== "saved")!, /changed|busy/); assert.equal(memory.snapshot().observations.length, 1);
});
test("package/project removal cannot remove data at the independent user boundary", (t) => {
	const { memory, home } = fixture(t); const saved = memory.approve(enabled(memory), draft());
	for (const directory of ["project-one", "project-two", "pi-agent", "package-install"]) mkdirSync(join(home, directory));
	for (const directory of ["project-one", "project-two", "pi-agent", "package-install"]) rmSync(join(home, directory), { recursive: true });
	assert.deepEqual(new LearningMemory(home, "darwin", {}).snapshot(), saved);
	assert.notEqual(saved.observations[0].id, randomUUID());
});
