/** Fresh Work ownership through the real deterministic Pi lifecycle; no old record/session loader. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import * as store from "../src/core/runtime-store.ts";
import { defaultProfile } from "../src/core/settings.ts";
import type { HistoryEntry } from "../src/core/history.ts";
import { richEvidence, scope } from "./workspace-fixtures.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
async function fresh(h: Harness, id: string, place = "work") {
	await h.command(`/pair:start --session ${JSON.stringify({ id })}`); h.key(KEY.focus); h.key(place === "learn" ? "l" : "w");
}
async function sibling(h: Harness) {
	return h.edit(async (storage) => (await storage.createWork({ title: "Independent B", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
}

test("report persistence precedes completion; followups and empty native sessions retain only local handback", async (t) => {
	let owner = "", atCompletion: HistoryEntry[] | undefined;
	const h = await harness(t, { extensions: [(pi) => { pi.on("tool_execution_end", (event, ctx) => {
		if (event.toolName === "pair_report" && !event.isError) atCompletion = structuredClone(store.loadWork(ctx.cwd, owner).history);
	}); }] }); owner = h.workId;
	const b = await sibling(h), report = { status: "implemented", summary: "Implementation, not acceptance", checks: "Fixture only", commitMessage: "fix: preserve the local report\n\nKeep acceptance explicit.", changes: [] };
	await h.say("Hand back A", [call("report", "pair_report", report)]);
	assert.equal(h.result("report").isError, false); assert.deepEqual(atCompletion?.at(-1)?.report, report); assert.deepEqual(h.work().history, atCompletion);
	assert.equal(h.plan().tasks[0].done, undefined); assert.equal(h.record().status, "open"); assert.deepEqual(h.snapshot().works[b.id], b);
	await h.say("What should I commit?"); assert.equal(h.work().progress["1"].outcome, "paused"); assert.match(h.text(), /Mark task complete/);
	const oldFile = h.session.sessionFile!, turns = h.state.contracts.length;
	await fresh(h, h.workId); rmSync(oldFile);
	assert.equal(h.session.messages.length, 0); assert.equal(h.state.contracts.length, turns);
	await h.pick("1  First"); assert.match(h.text(), /Mark task complete/); assert.match(h.text(), /Commit message[\s\S]*fix: preserve the local report/);
	assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});

test("same canonical task does not share dialogue, notes, results or source-read authority", async (t) => {
	const h = await harness(t), b = await sibling(h);
	await h.say("A_ONLY", [call("read-a", "read", { path: "a.txt" })], [call("note-a", "pair_note", { path: "a.txt", start_line: 1, note: "A's explanation", kind: "explain" })]);
	assert.equal(h.result("note-a").isError, false); const a = structuredClone(h.record());
	await fresh(h, b.id); await h.pick("1  First");
	await h.say("B_ONLY", [call("no-inherited-read", "write", { path: "a.txt", content: "unsafe replacement" })]);
	assert.equal(h.result("no-inherited-read").isError, true); assert.equal(h.read("a.txt"), "before\n");
	assert.doesNotMatch(h.state.contracts.at(-1)!, /A_ONLY|A's explanation/); assert.deepEqual(h.snapshot().works[h.workId], a);
	const savedB = h.snapshot().works[b.id]; assert.deepEqual(savedB.notes, {}); assert.deepEqual(savedB.evidence, {});
	assert.ok(savedB.history.some((entry) => entry.text === "B_ONLY")); assert.ok(Object.values(savedB.contexts).some((context) => context.binding.kind === "plan-task"));
	assert.deepEqual(h.errors, []);
});

for (const change of ["close-reopen", "detach-relink", "revision"] as const) test(`queued A request cannot recapture authority after ${change}; B stays untouched`, async (t) => {
	const h = await harness(t), b = await sibling(h), gate = h.block("release");
	h.state.script = [gate.step]; const running = h.session.prompt("An active A request"); await gate.entered;
	try {
		await h.session.prompt("A queued implementation", { streamingBehavior: "steer" }); assert.match(h.text(), /queued A queued implementation/);
		await h.edit(async (storage) => {
			const plan = () => ({ planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision });
			if (change === "close-reopen") { await storage.setPlanClosed(plan(), true); await storage.setPlanClosed(plan(), false); }
			if (change === "detach-relink") { await storage.detachWork({ workId: h.workId, revision: h.record().revision }, plan()); await storage.linkWork({ workId: h.workId, revision: h.record().revision }, plan()); }
			if (change === "revision") { await storage.setTaskDone(plan(), "1", true); await storage.setTaskDone(plan(), "1", false); }
		});
		h.state.script = [[call("stale-write", "write", { path: "stale.txt", content: "must not execute" })]];
	} finally { gate.release(); await running; await h.turn(); }
	assert.equal(existsSync(join(h.cwd, "stale.txt")), false); assert.equal(h.state.contracts.length, 1); assert.deepEqual(h.snapshot().works[b.id], b);
	assert.match(h.text() + h.notices.join("\n"), /changed|fresh|stale/i); assert.deepEqual(h.errors, []);
});

for (const change of ["close-reopen", "detach"] as const) test(`editor wait rechecks captured relationship immediately before A's source effect: ${change}`, async (t) => {
	const h = await harness(t, { editor: true }), b = await sibling(h);
	let entered!: () => void, release!: () => void, armed = false;
	const waiting = new Promise<void>((resolve) => { entered = resolve; }), held = new Promise<void>((resolve) => { release = resolve; });
	h.state.gate = async (name) => { if (name === "write") armed = true; };
	h.state.bridgeGate = async (method) => { if (armed && method === "buffer_state") { entered(); await held; } };
	h.state.script = [[call("read-before-wait", "read", { path: "a.txt" })], [call("waited-write", "write", { path: "a.txt", content: "must stay before" })]];
	const running = h.session.prompt("Wait for the editor before replacing A");
	try {
		await waiting;
		await h.edit(async (storage) => {
			const plan = () => ({ planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision });
			if (change === "close-reopen") { await storage.setPlanClosed(plan(), true); await storage.setPlanClosed(plan(), false); }
			else await storage.detachWork({ workId: h.workId, revision: h.record().revision }, plan());
		});
	} finally { release(); await running; await h.turn(); }
	assert.equal(h.result("waited-write").isError, true); assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});

test("restoring selected conversation and learning evidence is stopped, passive and grants no old reads", async (t) => {
	const h = await harness(t), b = await sibling(h);
	await h.edit(async (storage) => storage.saveLocal(scope(storage, h.workId), richEvidence(h.record())));
	await h.say("Saved A dialogue", [call("old-read", "read", { path: "a.txt" })]);
	const oldFile = h.session.sessionFile!, evidence = structuredClone(h.record().evidence), turns = h.state.contracts.length;
	await h.runtime.newSession(); await h.runtime.switchSession(oldFile); await h.turn();
	assert.equal(h.shown(), false); assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.record().evidence, evidence);
	await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.record().evidence, evidence); assert.match(h.text(), /Saved A dialogue/);
	await h.say("New request without source proof", [call("restored-read", "write", { path: "a.txt", content: "not authorized by history" })]);
	assert.equal(h.result("restored-read").isError, true); assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});

async function seedCode(h: Harness) {
	await h.edit(async (storage) => {
		await storage.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } });
		const delta = richEvidence(h.record()); delta.path!.position = 1; delta.path!.steps[1].code = { note: delta.notes![0].value.id, attempts: [] };
		delta.history = delta.history!.filter((entry) => entry.time <= 6); delta.evidence = delta.evidence!.filter((evidence) => evidence.kind !== "code");
		await storage.saveLocal(scope(storage, h.workId), delta);
	});
	mkdirSync(dirname(join(h.cwd, "src/example.ts")), { recursive: true }); h.write("src/example.ts", "const revision = 2;"); h.key("l");
}
const pathOf = (h: Harness) => h.record().contexts[h.record().selectedContextId].path!;

for (const accepted of [false, true]) test(`code learning remains local and explicit after accepted=${accepted}; path finish is not delivery acceptance`, async (t) => {
	const h = await harness(t, { editor: true }), b = await sibling(h); await seedCode(h);
	const evidence = structuredClone(h.record().evidence);
	if (accepted) await h.edit(async (storage) => { await storage.setTaskDone({ planId: h.planId, revision: h.plan().revision }, "1", true); await storage.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true); });
	assert.deepEqual(h.record().evidence, evidence); assert.equal(h.record().status, "open"); assert.equal(pathOf(h).position, 1);
	h.state.script = [[call("assess", "pair_lesson", { action: "assess", passed: true, feedback: "The saved comparison is correct." })]];
	h.click("Check my changes", true); await until(() => !!h.result("assess"), "actual assessment tool result"); await h.turn();
	assert.equal(h.result("assess")?.isError, false, h.text()); assert.equal(pathOf(h).steps[1].code!.attempts.at(-1)!.state, "passed");
	assert.equal(pathOf(h).position, 1); assert.equal(!!h.plan().tasks[0].done, accepted); assert.equal(!!h.plan().closed, accepted); assert.equal(h.record().status, "open");
	await h.pick("Next", true); assert.equal(pathOf(h).position, 2);
	if (!accepted) { assert.match(h.text(), /Close Plan separately/); h.key(KEY.enter); }
	assert.equal(!!h.plan().tasks[0].done, accepted); assert.equal(!!h.plan().closed, accepted); assert.equal(h.record().status, "open"); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});

test("a detached historical context can continue its own settled learning after Plan deletion", async (t) => {
	const h = await harness(t, { editor: true }), b = await sibling(h); await seedCode(h);
	h.state.script = [[call("historical-assessment", "pair_lesson", { action: "assess", passed: true, feedback: "Saved source checked before detach." })]];
	h.click("Check my changes", true); await until(() => !!h.result("historical-assessment"), "actual historical assessment tool result"); await h.turn();
	assert.equal(pathOf(h).steps[1].code!.attempts.at(-1)!.state, "passed");
	const history = structuredClone(h.record().history), evidence = structuredClone(h.record().evidence);
	await h.edit(async (storage) => {
		await storage.detachWork({ workId: h.workId, revision: h.record().revision }, { planId: h.planId, revision: h.plan().revision });
		await storage.detachWork({ workId: b.id, revision: storage.inspect()!.works[b.id].revision }, { planId: h.planId, revision: h.plan().revision });
		await storage.deletePlan({ planId: h.planId, revision: h.plan().revision });
	});
	assert.equal(h.snapshot().plans[h.planId], undefined); assert.deepEqual(h.record().history, history); assert.deepEqual(h.record().evidence, evidence);
	h.key("w"); h.key("l"); await h.pick("Next", true);
	assert.equal(pathOf(h).position, 2); assert.equal(h.record().status, "open"); assert.equal(h.record().planId, undefined); assert.deepEqual(h.errors, []);
});

for (const change of ["abort", "stop", "detach"] as const) test(`provisional assessment cannot pass or advance after ${change}`, async (t) => {
	const h = await harness(t, { editor: true }), b = await sibling(h); await seedCode(h);
	const gate = h.block(change === "detach" ? "release" : "abort");
	h.state.script = [[call("provisional", "pair_lesson", { action: "assess", passed: true, feedback: "Provisional only" })], gate.step];
	try {
		h.click("Check my changes", true); await until(() => !!h.result("provisional"), "provisional assessment"); assert.equal(h.result("provisional").isError, false, h.text()); await gate.entered;
		assert.equal(pathOf(h).steps[1].code!.attempts.at(-1)!.state, "checking");
		if (change === "abort") await h.session.abort();
		else if (change === "stop") await h.command("/pair:stop");
		else await h.edit((storage) => storage.detachWork({ workId: h.workId, revision: h.record().revision }, { planId: h.planId, revision: h.plan().revision }));
	} finally { gate.release(); await h.turn(); }
	assert.notEqual(pathOf(h).steps[1].code!.attempts.at(-1)!.state, "passed"); assert.equal(pathOf(h).position, 1); assert.equal(!!h.plan().tasks[0].done, false); assert.equal(!!h.plan().closed, false);
	assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});
