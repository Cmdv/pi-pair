/** Learning is an optional Work profile, never a separate storage/activity kind. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { appendHistory } from "../src/core/work/history.ts";
import { checked } from "../src/core/learning/lesson.ts";
import { localDelta, projectWork } from "../src/app/workspace.ts";
import { defaultProfile, lessonDepth } from "../src/core/work/profile.ts";
import { fixture, richEvidence, scope } from "./workspace-fixtures.ts";

for (const driver of ["user", "model"] as const) for (const approach of ["explain", "checked"] as const) test(`${driver}/${approach}: Work learning projects the profile without inventing a journey or evidence`, async (t) => {
	const { store } = fixture(t); store.acquire();
	const work = (await store.createWork({ title: "Conceptual work", intent: "Distinguish values and bindings", profile: { ...defaultProfile(), driver, learning: { enabled: true, approach } } })).value;
	const view = projectWork(work);
	assert.equal(view.settings.driver, driver); assert.equal(!!lessonDepth(view.settings), approach === "checked"); assert.equal(checked(view), approach === "checked");
	assert.equal(view.lesson!.goal, work.intent); assert.equal(view.lesson!.paths, undefined);
	assert.deepEqual(work.evidence, {}); assert.deepEqual(work.history, []); assert.deepEqual(work.cards, {});
	assert.deepEqual(localDelta(view, view), {}); assert.equal(work.contexts[work.selectedContextId].progress, "idle");
});

test("canonical evidence distinguishes learner reasoning, model delivery and skipped actions", async (t) => {
	const { store } = fixture(t); store.acquire();
	const work = (await store.createWork({ title: "Reasoning", profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } })).value;
	const before = projectWork(work); let next = before;
	for (const [id, who, text, extra] of [
		["model", "Model", "Here is the answer", {}],
		["action", "You", "Continue", { action: true }],
		["skip", "You", "Why?\n→ Skipped (no decision).", { kind: "answer", probe: true }],
		["user", "You", "Assignment changes a binding, not the existing value.", {}],
		["delivery", "Model", "Delivered the implementation", { report: { status: "implemented", summary: "Delivered", changes: [] as { path: string; why: string }[], checks: "Checked", commitMessage: "feat: deliver" } }],
	] as const) next = appendHistory(next, { id, time: 1, channel: "learn", kind: "message", who, text, ...extra });
	const delta = localDelta(before, next);
	assert.deepEqual(delta.evidence!.map(({ historyId, kind, authorship, assistance }) => ({ historyId, kind, authorship, assistance })), [
		{ historyId: "user", kind: "reasoning", authorship: "user", assistance: "unknown" },
		{ historyId: "delivery", kind: "delivery", authorship: "model", assistance: "unknown" },
	]);
	await store.saveLocal(scope(store, work.id), delta);
	assert.equal(Object.keys(store.inspect()!.works[work.id].evidence).length, 2);
});

test("changing learning settings preserves the originating checked path without reviving authority", async (t) => {
	const { store } = fixture(t); store.acquire();
	let work = (await store.createWork({ title: "Preserve learning", profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } })).value;
	await store.saveLocal(scope(store, work.id), richEvidence(work)); work = store.inspect()!.works[work.id];
	const saved = structuredClone(work.contexts), epoch = work.authorityEpoch;
	for (const enabled of [false, true]) {
		work = (await store.updateWork({ workId: work.id, revision: work.revision }, { profile: { ...work.profile, learning: { enabled, approach: "explain" } } })).value;
		const view = projectWork(work);
		assert.equal(view.settings.learning, enabled ? "explain" : "off"); assert.equal(view.lesson!.depth, "deep"); assert.equal(checked(view), true);
		assert.deepEqual(work.contexts, saved); assert.ok(work.authorityEpoch > epoch);
	}
});
