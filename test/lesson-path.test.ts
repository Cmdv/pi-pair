import assert from "node:assert/strict";
import { test } from "node:test";
import { canReadNext, currentStep, decodeLearningPath, journeyFor, planPath, readNext, reasoningFor, teachStep } from "../src/core/learning/lesson.ts";
import { defaultSettings } from "../src/core/work/profile.ts";
import { checkWork, emptyWork, type Work } from "../src/core/work/work.ts";
import { lessonModelFixture } from "./lesson-model-fixtures.ts";

function setup(depth: "lesson" | "deep" = "lesson", task?: string): Work {
	return { ...emptyWork({ ...defaultSettings(), driver: "user", learning: depth === "deep" ? "lesson" : "explain" }), lesson: { goal: "Reason about bindings", depth },
		history: [{ id: "reason", time: 1, channel: "learn", kind: "message", who: "You", text: "The binding changes, but the old value does not.", ...(task ? { task } : {}) }] };
}
const draft = (expectation: "read" | "code" | "answer" = "read", title = "Follow the binding") => ({ title, expectation });
const planned = (depth: "lesson" | "deep" = "lesson", expectation: "read" | "code" | "answer" = "read") => planPath(setup(depth), undefined, 0, "Probe showed a value/binding distinction", ["reason"], [draft(expectation)]);
const taught = (work: Work, task?: string) => {
	const path = journeyFor(work, task)!;
	return teachStep(work, task, path.revision, currentStep(path)!.id, [{ title: "Lesson", body: "A binding names a value. Predict which name changes after assignment." }]);
};

test("a path requires this task's saved user reasoning, not a model claim, skipped probe, card or other channel", () => {
	const original = setup("lesson", "1"), before = structuredClone(original);
	assert.throws(() => planPath(original, "2", 0, "Reason", ["reason"], [draft()]), /saved Learn reasoning/);
	for (const patch of [{ who: "Model" }, { channel: "work" }, { workCard: "card-1" }, { action: true }, { kind: "question" }, { kind: "answer", text: "Q1: Why?\n→ Skipped (no decision)." }]) {
		const work = { ...original, history: [{ ...original.history![0], ...patch }] } as Work;
		assert.throws(() => planPath(work, "1", 0, "Reason", ["reason"], [draft()]), /saved Learn reasoning/);
	}
	assert.throws(() => planPath(original, "1", 0, "Invented", ["unknown"], [draft()]), /saved Learn reasoning/);
	assert.throws(() => planPath(original, "1", 0, " ", ["reason"], [draft()]), /saved Learn reasoning/);
	const partial = { ...original, history: [{ ...original.history![0], kind: "answer", text: "Q1\n→ Skipped (no decision).\nQ2\n→ The binding changes." }] } as Work;
	assert.equal(reasoningFor(partial, "1").length, 1);
	assert.ok(journeyFor(planPath(partial, "1", 0, "Uses the answered probe only", ["reason"], [draft()]), "1"));
	const skipped: Work = { ...original, history: [...original.history!, { id: "skip", time: 2, channel: "learn", task: "1", probe: true, kind: "answer", who: "You", text: "Why?\n→ Skipped (no decision)." }] };
	assert.throws(() => planPath(skipped, "1", 0, "Older evidence", ["reason"], [draft()]), /Wait for new user reasoning/);
	const resumed: Work = { ...skipped, history: [...skipped.history!, { ...original.history![0], id: "new-reason", time: 3 }] };
	assert.ok(journeyFor(planPath(resumed, "1", 0, "User resumed", ["new-reason"], [draft()]), "1"));
	assert.deepEqual(original, before);
});

test("teaching and explicit reading navigation keep stable past/current steps while adaptation replaces only the future", () => {
	let work = planPath(setup(), undefined, 0, "Evidence", ["reason"], [draft(), draft("read", "Compare another binding"), draft("read", "Old future")]);
	assert.equal(canReadNext(journeyFor(work)), false);
	assert.throws(() => readNext(work, undefined, 1), /Next is not available/);
	work = taught(work); const first = structuredClone(journeyFor(work)!.steps[0]);
	assert.equal(canReadNext(journeyFor(work)), true);
	work = readNext(work, undefined, 2); assert.equal(journeyFor(work)!.position, 1);
	assert.equal(canReadNext(journeyFor(work)), false);
	work = taught(work); const current = structuredClone(currentStep(journeyFor(work))!);
	work = planPath(work, undefined, 4, "A later explanation needs an application", ["reason"], [draft("code", "Apply the idea")]);
	assert.deepEqual(journeyFor(work)!.steps.slice(0, 2), [first, current]);
	assert.equal(journeyFor(work)!.steps[2].expectation, "code"); assert.equal(journeyFor(work)!.position, 1);
	assert.equal(checkWork(JSON.parse(JSON.stringify(work))).lesson!.paths!["0"].revision, 5);
	assert.throws(() => readNext(work, undefined, 4), /step changed/);
	assert.throws(() => teachStep(work, undefined, 5, "future", [{ title: "Skip", body: "Skip ahead" }]), /current lesson step/);
	work = readNext(work, undefined, 5); work = taught(work);
	assert.throws(() => readNext(work, undefined, 7), /Next is not available/);
	assert.deepEqual(work.progress, {}); assert.deepEqual(work.cards, {});
});

test("code and answer expectations never pass from prose; checked practice never has unchecked reading", () => {
	for (const depth of ["lesson", "deep"] as const) for (const expectation of ["code", "answer"] as const) {
		const work = taught(planned(depth, expectation)), path = journeyFor(work)!;
		assert.equal(canReadNext(path), false);
		assert.throws(() => readNext(work, undefined, path.revision), /Next is not available/);
		assert.equal(path.position, 0);
	}
	assert.throws(() => planned("deep", "read"), /Checked practice needs/);
	const work = taught(planned());
	assert.throws(() => readNext({ ...work, settings: { ...work.settings, learning: "deep" } }, undefined, 2), /Next is not available/);
	const paused = { ...work, settings: { ...work.settings, learning: "off" as const } };
	assert.throws(() => readNext(paused, undefined, 2), /Turn Learning On/);
	assert.equal(checkWork(paused).lesson!.paths!["0"].position, 0, "disabled data remains readable");
	for (const driver of ["user", "model"] as const) {
		const explain = { ...work, settings: { ...work.settings, driver, learning: "explain" as const } };
		assert.equal(journeyFor(readNext(explain, undefined, 2))!.position, 1, "optional Explain practice works under either driver");
	}
});

test("strict work validation rejects fabricated path progress, future teaching and unrelated evidence", () => {
	const work = taught(planned()), path = journeyFor(work)!;
	for (const patch of [{ position: 2 }, { position: 1, steps: [{ ...path.steps[0], expectation: "code" }] }, { steps: [path.steps[0], path.steps[0]] },
		{ steps: [path.steps[0], { ...path.steps[0], id: "future" }] }, { evidence: ["missing"] }, { surprise: true }]) {
		assert.throws(() => checkWork({ ...work, lesson: { ...work.lesson, paths: { "0": { ...path, ...patch } } } }));
	}
	assert.throws(() => checkWork({ ...work, lesson: { ...work.lesson, paths: { "2": path } } }), /evidence must belong/);
	assert.throws(() => planPath(setup(), undefined, 0, "Reason", ["reason"], [{ ...draft(), content: "Bypass teaching" } as ReturnType<typeof draft>]), /concrete step/);
});

test("legacy path decoding leaves teaching, position and the unversioned saved shape untouched", () => {
	const work = readNext(taught(planned()), undefined, 2), path = journeyFor(work)!;
	const before = JSON.stringify(work), { links } = lessonModelFixture();
	for (let i = 0; i < 3; i++) {
		assert.equal(decodeLearningPath(path, links), path);
		assert.deepEqual(decodeLearningPath(JSON.parse(JSON.stringify(path)), links), path);
	}
	assert.equal("version" in path, false); assert.equal(JSON.stringify(work), before);
	assert.equal(checkWork(work), work);
});

test("reading end is a bounded navigation state, not mastery, a task completion or a new unbounded path", () => {
	const work = readNext(taught(planned()), undefined, 2), path = journeyFor(work)!;
	assert.equal(path.position, 1); assert.equal(currentStep(path), undefined); assert.equal(canReadNext(path), false);
	assert.equal(checkWork(work), work); assert.deepEqual(work.progress, {});
	assert.throws(() => readNext(work, undefined, 3), /Next is not available/);
	assert.throws(() => planPath(work, undefined, 3, "More", ["reason"], [draft()]), /path has ended/);
});
