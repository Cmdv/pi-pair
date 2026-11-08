import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { defaultProfile } from "../src/core/settings.ts";
import { checkWorkspace, emptyWorkspace, fingerprint, InvalidWorkspace, localEvidence, parseWorkspace, type ScopedHistory, type WorkRecord, type Workspace } from "../src/core/workspace-model.ts";
import { StaleWorkspaceWrite } from "../src/core/workspace-store.ts";
import { fixture, linked, planToken, richEvidence, scope, workToken } from "./workspace-fixtures.ts";

async function populated(t: Parameters<typeof fixture>[0]) {
	const context = fixture(t), records = await linked(context.store);
	const selected = (await context.store.selectTask(workToken(records.first), planToken(records.plan), "1")).value;
	const saved = (await context.store.saveLocal(scope(context.store, selected.id), richEvidence(selected))).value;
	return { ...context, ...records, saved };
}
function rejectChanged(state: Workspace, change: (copy: Workspace) => void, pattern: RegExp = /Invalid workspace/) {
	const copy = structuredClone(state); change(copy); assert.throws(() => checkWorkspace(copy), pattern);
}

test("fresh scoped reasoning, incorrect attempt, feedback, Continue, source assessment, card and provenance round-trip", async (t) => {
	const { store, plan, first, second, saved } = await populated(t), state = store.inspect()!;
	assert.deepEqual(parseWorkspace(readFileSync(store.stateFile, "utf8")), state);
	assert.deepEqual(state.works[second.id], second); assert.deepEqual(state.plans[plan.id], plan);
	assert.equal(saved.history.length, 9); assert.equal(saved.sessionProvenance[0].sessionId, "opaque-native-session");
	assert.equal(saved.contexts[saved.selectedContextId].path!.steps[0].check!.attempt!.correct, false);
	const question = Object.values(saved.evidence).find((evidence) => evidence.kind === "question")!;
	assert.equal(question.outcome, "difficulty"); assert.equal(question.assistance, "unknown");
	const code = Object.values(saved.evidence).find((evidence) => evidence.kind === "code")!;
	assert.equal(code.authorship, "model"); assert.equal(code.outcome, "demonstrated"); assert.equal(code.assistance, "unknown");
	assert.equal(state.works[first.id].status, "open"); assert.equal(state.plans[plan.id].tasks[0].done, undefined);
	assert.equal(state.plans[plan.id].closed, false); assert.equal(saved.contexts[saved.selectedContextId].progress, "idle");
});

test("same canonical task selected in two Works does not share local scopes or evidence", async (t) => {
	const { store, saved, second, plan } = await populated(t);
	const other = (await store.selectTask(workToken(second), planToken(plan), "1")).value;
	const before = readFileSync(store.stateFile, "utf8"), captured = scope(store, other.id);
	const copied = structuredClone(saved.history[0]);
	await assert.rejects(store.saveLocal(captured, { history: [copied] }), /different Work\/context/);
	const reason = Object.values(saved.evidence).find((entry) => entry.kind === "reasoning")!;
	await assert.rejects(store.saveLocal(captured, { evidence: [{ ...reason, id: randomUUID(), workId: other.id, contextId: other.selectedContextId }] }), /owning Work\/context history/);
	assert.equal(readFileSync(store.stateFile, "utf8"), before); assert.deepEqual(store.inspect()!.works[saved.id], saved);
	const state = store.inspect()!;
	rejectChanged(state, (copy) => { copy.works[other.id].contexts[other.selectedContextId].path = { ...structuredClone(saved.contexts[saved.selectedContextId].path!), id: randomUUID() }; }, /path owner mismatch/);
});

test("a workspace saved before notes were renamed cards loads with the new names", async (t) => {
	const { store } = await populated(t), state = store.inspect()!;
	const legacy = structuredClone(state) as unknown as { works: Record<string, Record<string, any>> };
	for (const work of Object.values(legacy.works)) {
		work.notes = work.cards; delete work.cards;
		for (const entry of work.history ?? []) { if (entry.workCard) { entry.note = entry.workCard; delete entry.workCard; } if (entry.kind === "card") entry.kind = "note"; }
		for (const context of Object.values(work.contexts ?? {}) as any[]) for (const step of context.path?.steps ?? []) {
			if (step.cards) { step.notes = step.cards; delete step.cards; }
			if (step.code) { step.code.note = step.code.card; delete step.code.card; }
		}
	}
	const text = JSON.stringify(legacy);
	assert.match(text, /"notes":/); assert.match(text, /"kind":"note"/);
	assert.deepEqual(parseWorkspace(text), state);
	writeFileSync(store.stateFile, text); assert.deepEqual(store.inspect(), state);
});

test("cross-context, missing task/card/step/check and orphan evidence are invalid, not an empty workspace", async (t) => {
	const { store, saved, plan } = await populated(t), state = store.inspect()!, contextId = saved.selectedContextId, cardId = Object.keys(saved.cards)[0];
	const local = (copy: Workspace) => copy.works[saved.id];
	rejectChanged(state, (copy) => { const binding = local(copy).contexts[contextId].binding; if (binding.kind === "plan-task") binding.taskId = "2"; }, /missing live Plan\/task/);
	rejectChanged(state, (copy) => { delete copy.plans[plan.id]; }, /missing linked Plan/);
	rejectChanged(state, (copy) => { local(copy).selectedContextId = randomUUID(); }, /missing selected context/);
	rejectChanged(state, (copy) => { local(copy).cards[cardId].contextId = Object.values(saved.contexts).find((ctx) => ctx.binding.kind === "work")!.id; });
	rejectChanged(state, (copy) => { local(copy).history.find((entry) => entry.kind === "card")!.workCard = randomUUID(); }, /orphaned or incorrectly scoped history card/);
	rejectChanged(state, (copy) => { local(copy).history[1].step = "missing"; }, /orphaned step/);
	rejectChanged(state, (copy) => { local(copy).history[1].check = "missing"; }, /orphaned check/);
	rejectChanged(state, (copy) => { local(copy).history[1].pathId = randomUUID(); }, /orphaned path/);
	rejectChanged(state, (copy) => { local(copy).history[0].evidenceIds = [randomUUID()]; }, /orphaned history evidence/);
	rejectChanged(state, (copy) => { local(copy).contexts[contextId].path!.evidence = [randomUUID()]; }, /path basis/);
	rejectChanged(state, (copy) => { local(copy).history.push(structuredClone(local(copy).history[0])); }, /duplicate history/);
	rejectChanged(state, (copy) => { const id = Object.keys(local(copy).evidence)[0]; local(copy).evidence[id].id = randomUUID(); }, /map key/);
	rejectChanged(state, (copy) => { local(copy).sessionProvenance[0].contextId = randomUUID(); }, /orphaned session/);
});

test("authentic ordered question/answer/feedback/Continue cannot be fabricated, skipped or regraded", async (t) => {
	const { store, saved } = await populated(t), state = store.inspect()!, contextId = saved.selectedContextId;
	const path = (copy: Workspace) => copy.works[saved.id].contexts[contextId].path!;
	const history = (copy: Workspace) => copy.works[saved.id].history;
	rejectChanged(state, (copy) => { path(copy).steps[0].check!.attempt!.correct = true; Object.values(copy.works[saved.id].evidence).find((entry) => entry.kind === "question")!.outcome = "demonstrated"; }, /lesson path/);
	rejectChanged(state, (copy) => { history(copy).find((entry) => entry.kind === "answer")!.who = "Model"; }, /answer\/feedback/);
	rejectChanged(state, (copy) => { history(copy).find((entry) => entry.kind === "answer")!.text = "Skipped (no decision)."; }, /answer\/feedback/);
	rejectChanged(state, (copy) => { history(copy).find((entry) => entry.id.endsWith(":feedback"))!.text = "Correct, mastered!"; }, /answer\/feedback/);
	rejectChanged(state, (copy) => { copy.works[saved.id].history = history(copy).filter((entry) => !entry.id.endsWith(":continue")); }, /Continue/);
	rejectChanged(state, (copy) => { path(copy).steps[0].check!.continued = undefined; }, /lesson path/);
	rejectChanged(state, (copy) => { const entries = history(copy), a = entries.findIndex((entry) => entry.kind === "answer"), f = entries.findIndex((entry) => entry.id.endsWith(":feedback")); [entries[a], entries[f]] = [entries[f], entries[a]]; }, /answer\/feedback/);
	rejectChanged(state, (copy) => { const question = Object.values(copy.works[saved.id].evidence).find((entry) => entry.kind === "question")!; question.outcome = "demonstrated"; }, /real attempt\/outcome/);
});

test("source/card/code assessment integrity, settled outcomes and artifact authorship remain distinct", async (t) => {
	const { store, saved } = await populated(t), state = store.inspect()!, contextId = saved.selectedContextId;
	const path = (copy: Workspace) => copy.works[saved.id].contexts[contextId].path!;
	const code = (copy: Workspace) => path(copy).steps[1].code!;
	rejectChanged(state, (copy) => { code(copy).attempts[0].snapshot["src/example.ts"].digest = "bad"; }, /source digest/);
	rejectChanged(state, (copy) => { code(copy).attempts[0].snapshot["../escape.ts"] = code(copy).attempts[0].snapshot["src/example.ts"]; }, /source digest\/path/);
	rejectChanged(state, (copy) => { code(copy).attempts[0].result!.passed = false; }, /lesson path/);
	rejectChanged(state, (copy) => { code(copy).attempts[0].state = "checking"; }, /settled assessment/);
	rejectChanged(state, (copy) => { code(copy).attempts[0].guidance = "not-a-digest"; }, /guidance fingerprint/);
	rejectChanged(state, (copy) => { copy.works[saved.id].history.find((entry) => entry.id.endsWith(":result"))!.text = "An invented pass"; }, /code result/);
	rejectChanged(state, (copy) => { const note = Object.values(copy.works[saved.id].cards)[0]; note.code.text = undefined; note.code.unavailable = undefined; }, /either saved text/);
	rejectChanged(state, (copy) => { Object.values(copy.works[saved.id].cards)[0].path = "../outside.ts"; }, /project path/);
	rejectChanged(state, (copy) => { const evidence = Object.values(copy.works[saved.id].evidence).find((entry) => entry.kind === "code")!; evidence.authorship = "mixed"; }, /identified learner contribution/);
	rejectChanged(state, (copy) => { path(copy).evidence = [Object.values(copy.works[saved.id].evidence).find((entry) => entry.kind === "code")!.id]; }, /local user reasoning/);
});

test("invalid local delta is rejected without publishing valid siblings from the same batch", async (t) => {
	const { store, saved, second } = await populated(t), captured = scope(store, saved.id), before = readFileSync(store.stateFile, "utf8");
	const entry: ScopedHistory = { workId: saved.id, contextId: captured.contextId, id: randomUUID(), time: 10, channel: "learn", who: "You", kind: "message", text: "Real local reasoning." };
	const bad: ScopedHistory = { ...entry, id: randomUUID(), pathId: saved.contexts[captured.contextId].path!.id, step: "missing" };
	await assert.rejects(store.saveLocal(captured, { history: [entry, bad], progress: "handed-back" }), InvalidWorkspace);
	assert.equal(readFileSync(store.stateFile, "utf8"), before); assert.deepEqual(store.inspect()!.works[second.id], second);
});

test("path and card snapshots are narrower stale tokens than Work revisions", async (t) => {
	const { store, saved } = await populated(t), captured = scope(store, saved.id), note = Object.values(saved.cards)[0];
	const noteChanged = { ...note, text: "New guidance" };
	await store.saveLocal(captured, { cards: [{ value: noteChanged, expected: fingerprint(note) }] });
	const before = readFileSync(store.stateFile, "utf8");
	await assert.rejects(store.saveLocal(captured, { cards: [{ value: note, expected: fingerprint(note) }] }), /Guidance\/card changed/);
	assert.equal(readFileSync(store.stateFile, "utf8"), before);
	const path = structuredClone(saved.contexts[captured.contextId].path!); path.revision++;
	await store.saveLocal(captured, { path });
	await assert.rejects(store.saveLocal(captured, { path: { ...path, revision: path.revision + 1 } }), /captured path changed/);
	assert.equal(store.inspect()!.works[saved.id].authorityEpoch, captured.authorityEpoch);
});

test("already taught content and settled source assessments are immutable across later path saves", async (t) => {
	const { store, saved } = await populated(t), token = scope(store, saved.id), before = readFileSync(store.stateFile, "utf8");
	const original = saved.contexts[token.contextId].path!;
	for (const change of [
		(path: typeof original) => { path.steps[0].cards = [{ ...path.steps[0].cards![0], id: "replaced" }]; },
		(path: typeof original) => { path.steps[1].code!.attempts[0].snapshot["src/example.ts"].text = "Rewritten source"; },
		(path: typeof original) => { path.steps[0].check!.options[0].feedback = "Rewritten feedback"; },
	]) {
		const path = structuredClone(original); path.revision++; change(path);
		await assert.rejects(store.saveLocal(token, { path }), /cannot be rewritten/);
		assert.equal(readFileSync(store.stateFile, "utf8"), before);
	}
});

test("valid payloads under invalid map keys and invalid record identities/revisions are still rejected", async (t) => {
	const { store, saved, plan } = await populated(t), state = store.inspect()!;
	for (const change of [
		(copy: Workspace) => { copy.plans.invalid = copy.plans[plan.id]; },
		(copy: Workspace) => { copy.works[saved.id].contexts.invalid = copy.works[saved.id].contexts[saved.selectedContextId]; },
		(copy: Workspace) => { copy.works[saved.id].revision = -1; },
		(copy: Workspace) => { copy.works[saved.id].authorityEpoch = Number.MAX_SAFE_INTEGER + 1; },
		(copy: Workspace) => { copy.works[saved.id].created = "2026-02-30T00:00:00.000Z"; },
		(copy: Workspace) => { copy.works[saved.id].tracked["src/example.ts"].mtimeMs = Infinity; },
		(copy: Workspace) => { copy.works[saved.id].tracked["../escape" ] = { mtimeMs: 0, size: 0 }; },
		(copy: Workspace) => { copy.plans[plan.id].nextTaskId = 1; },
		(copy: Workspace) => { copy.works[saved.id].learningGoals.push({ id: randomUUID(), text: "A goal", origin: "explicit", status: "active", evidenceIds: [randomUUID()] }); },
	]) rejectChanged(state, change);
	rejectChanged(state, (copy) => { Object.values(copy.works[saved.id].evidence).find((entry) => entry.kind === "code")!.assistance = "independent"; }, /cannot claim independent/);
});

test("strict new format rejects unknown/authority fields, unsafe integers, IDs and noncanonical paths", async () => {
	const state = emptyWorkspace(); assert.ok(checkWorkspace(state));
	for (const change of [
		(copy: Record<string, unknown>) => { copy.version = 2; },
		(copy: Record<string, unknown>) => { copy.request = {}; },
		(copy: Record<string, unknown>) => { copy.queue = []; },
		(copy: Record<string, unknown>) => { copy.revision = Number.MAX_SAFE_INTEGER + 1; },
		(copy: Record<string, unknown>) => { copy.id = "not-a-uuid"; },
	]) { const copy = structuredClone(state); change(copy); assert.throws(() => checkWorkspace(copy), InvalidWorkspace); }
	assert.throws(() => checkWorkspace({ ...state, plans: { invalid: {} } }), InvalidWorkspace);
});

test("restored profile and provenance contain no authority; unknown authored evidence is not inferred independent", async (t) => {
	const { store, saved } = await populated(t), state = store.inspect()!;
	const owner = { workId: saved.id, contextId: saved.selectedContextId };
	const value = localEvidence({ ...owner, historyId: saved.history[0].id, kind: "reasoning", outcome: "demonstrated" });
	assert.equal(value.authorship, "unknown"); assert.equal(value.assistance, "unknown");
	for (const property of ["grant", "readProof", "request", "executing", "queue"]) rejectChanged(state, (copy) => { Object.assign(copy.works[saved.id], { [property]: {} }); });
	const off = { ...defaultProfile(), driver: "model" as const, learning: { enabled: false, approach: "checked" as const } };
	const changed = (await store.updateWork(workToken(saved), { profile: off })).value;
	assert.deepEqual(changed.evidence, saved.evidence); assert.deepEqual(changed.contexts, saved.contexts); assert.deepEqual(changed.sessionProvenance, saved.sessionProvenance);
	await assert.rejects(store.saveLocal(scopeFromSaved(saved), { progress: "finished" }), StaleWorkspaceWrite);
});
function scopeFromSaved(work: WorkRecord) {
	return { workId: work.id, contextId: work.selectedContextId, authorityEpoch: work.authorityEpoch };
}
