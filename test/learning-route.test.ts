/** The whole Work's learning route: proposed by its own read-only request, reviewed, then copied into goals and task contexts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { KEY, call, harness, until } from "./fixtures/shell.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { planPath } from "../src/core/learning/lesson.ts";
import { defaultSettings } from "../src/core/work/profile.ts";
import { emptyWork, type Work } from "../src/core/work/work.ts";

const said = (text: string) => ({ type: "text", text });
const route = { basis: "Knows loops; new to parsing.", goals: ["Parse a header by hand"], tasks: [{ id: "1", focus: "learn", writes: ["parse_header()"] }, { id: "2", focus: "build", writes: [] }] };
async function learningWork(t: Parameters<typeof harness>[0]) {
	const h = await harness(t, { overview: true });
	await h.edit((storage) => storage.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...defaultProfile(), driver: "user", learning: { enabled: true, approach: "checked" } } }));
	return h;
}
const contextOf = (h: Awaited<ReturnType<typeof learningWork>>, id: string) => Object.values(h.record().contexts).find((context) => context.binding.kind === "plan-task" && context.binding.taskId === id);

test("a route request only proposes; accepting copies goals, focus and what the user writes into the Work", async (t) => {
	const h = await learningWork(t), before = structuredClone(h.record());
	h.state.script = [[call("route", "pair_route", route)], [said("Parsing is new, so you write the header parser.")]];
	h.click("Work out my route"); await until(() => h.record().route?.status === "draft" && !h.session.isStreaming, "drafted route"); await h.turn();
	assert.equal(h.result("route")?.isError, false, h.text());
	// A draft grants nothing: no goal, context, participation or authority change.
	assert.deepEqual(h.record().learningGoals, before.learningGoals); assert.deepEqual(h.record().contexts, before.contexts); assert.equal(h.record().authorityEpoch, before.authorityEpoch);
	assert.equal(h.record().route!.planRevision, h.plan().revision);
	await h.pick("Accept route");
	const saved = h.record();
	assert.equal(saved.route!.status, "accepted");
	assert.deepEqual(saved.learningGoals.map(({ text, origin, status }) => ({ text, origin, status })), [{ text: "Parse a header by hand", origin: "explicit", status: "active" }]);
	assert.deepEqual([contextOf(h, "1")!.focus, contextOf(h, "1")!.targets, contextOf(h, "1")!.participates], ["learn", ["parse_header()"], false]);
	assert.deepEqual([contextOf(h, "2")!.focus, contextOf(h, "2")!.targets], ["build", []]);
	assert.deepEqual(h.errors, []);
});

test("Learn/Build choices made in review override the proposal; skipping keeps learning task by task", async (t) => {
	const h = await learningWork(t);
	h.state.script = [[call("route", "pair_route", route)], [said("Proposed.")]];
	h.click("Work out my route"); await until(() => h.record().route?.status === "draft" && !h.session.isStreaming, "drafted route"); await h.turn();
	h.click("Learn   ✓ Build"); await h.pick("Accept route");
	assert.equal(contextOf(h, "2")!.focus, "learn");
	const other = await learningWork(t); await other.pick("Skip route");
	assert.equal(other.record().route!.status, "skipped"); assert.equal(contextOf(other, "1")?.focus, undefined); assert.deepEqual(other.record().learningGoals, []);
});

test("tasks wait until the route is worked out or skipped", async (t) => {
	const h = await learningWork(t), before = structuredClone(h.record());
	await h.pick("1  First");
	assert.deepEqual(h.record().contexts, before.contexts, "a waiting task does not open"); assert.equal(h.record().selectedContextId, before.selectedContextId);
	h.key(KEY.esc); await h.pick("Skip route"); assert.equal(h.record().route!.status, "skipped");
	await h.pick("1  First");
	assert.ok(contextOf(h, "1"), "after skipping, the task opens");
});

test("only a route request can propose a route, and a route request cannot teach or change cards", async (t) => {
	const h = await learningWork(t);
	await h.say("Teach me", [call("sneaky", "pair_route", route)]);
	assert.equal(h.result("sneaky")?.isError, true); assert.equal(h.record().route, undefined);
	h.state.script = [[call("teach", "pair_card", { path: "a.txt", start_line: 1, end_line: 1, text: "Not here" })], [said("ok")]];
	h.key("w"); h.click("Work out my route"); await until(() => !!h.result("teach") && !h.session.isStreaming, "refused note"); await h.turn();
	assert.equal(h.result("teach")?.isError, true); assert.deepEqual(h.record().cards, {});
});

test("a route that has the user write a task requires code steps ending in code", () => {
	const work = { ...emptyWork({ ...defaultSettings(), driver: "user", learning: "explain" }), lesson: { goal: "Parse", depth: "lesson" as const },
		history: [{ id: "reason", time: 1, channel: "learn" as const, kind: "message" as const, who: "You" as const, text: "I'd split on colons.", task: "1" }],
		origin: { contextId: "c", record: { contexts: { c: { focus: "learn", targets: ["parse_header()"] } } } } } as unknown as Work;
	assert.throws(() => planPath(work, "1", 0, "Splits on colons", ["reason"], [{ title: "Why colons", expectation: "answer" }]), /end the path with a code step/);
	assert.doesNotThrow(() => planPath(work, "1", 0, "Splits on colons", ["reason"], [{ title: "Why colons", expectation: "answer" }, { title: "Write parse_header()", expectation: "code" }]));
	const model = { ...work, settings: { ...work.settings, driver: "model" } } as Work;
	assert.doesNotThrow(() => planPath(model, "1", 0, "Splits on colons", ["reason"], [{ title: "Explain it back", expectation: "answer" }]));
});

test("a route proposed against an older Plan cannot be accepted", async (t) => {
	const h = await learningWork(t);
	h.state.script = [[call("route", "pair_route", route)], [said("Proposed.")]];
	h.click("Work out my route"); await until(() => h.record().route?.status === "draft" && !h.session.isStreaming, "drafted route"); await h.turn();
	await h.edit((storage) => storage.editPlan({ planId: h.planId, revision: h.plan().revision }, { title: "Renamed Plan" }));
	await h.pick("Accept route");
	assert.equal(h.record().route!.status, "draft"); assert.match(h.text(), /Plan changed since this route was proposed/);
});

