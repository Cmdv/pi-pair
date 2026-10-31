import assert from "node:assert/strict";
import { test } from "node:test";
import { appendHistory, dismissThread } from "../src/core/history.ts";
import { sha256 } from "../src/core/hash.ts";
import { currentStep, journeyFor, planPath, questionStep, submitAnswer, teachStep } from "../src/core/lesson.ts";
import { beginCode, finishCode, linkCode, recordCode } from "../src/core/lesson-code.ts";
import { memoryEvidence, proposeObservation, type MemoryProposal } from "../src/core/lesson-memory.ts";
import { addNote, codeChunk } from "../src/core/notes.ts";
import { defaultSettings } from "../src/core/settings.ts";
import { emptyWork, type Work } from "../src/core/work.ts";
const proposal = (evidence = "reason"): MemoryProposal => ({ evidence, concept: "Bindings", context: "Assignment", summary: "Distinguished rebinding from mutation.", kind: "reasoning", outcome: "demonstrated" });
function setup(task?: string, expectation: "answer" | "code" = "answer") {
	let work: Work = { ...emptyWork({ ...defaultSettings(), driver: "user", learning: "deep" }), lesson: { goal: "Distinguish bindings and values", depth: "deep" } };
	work = appendHistory(work, { id: "reason", time: 1, channel: "learn", task, kind: "message", who: "You", text: "Assignment rebinds a name; it does not mutate the old value." });
	work = planPath(work, task, 0, "Apply that reasoning", ["reason"], [{ title: "Apply assignment", expectation }]);
	return teachStep(work, task, 1, currentStep(journeyFor(work, task))!.id, "Apply the binding distinction.");
}
test("proposals retain compact provenance/dates and unknown assistance without copying local evidence", () => {
	const work = setup(), before = structuredClone(work), { draft } = proposeObservation(work, undefined, "/private/project lesson", proposal());
	assert.deepEqual(work, before); assert.equal(draft.assistance, "unknown"); assert.equal(draft.observedAt, new Date(1).toISOString());
	assert.match(draft.source.lesson, /^[a-f0-9]{64}$/); assert.match(draft.source.evidence, /^[a-f0-9]{64}$/);
	assert.doesNotMatch(JSON.stringify(draft), /private|Assignment rebinds|"reason"/);
	assert.notEqual(proposeObservation(work, undefined, "another project lesson", proposal()).draft.source.lesson, draft.source.lesson);
});
test("only actual same-task user evidence qualifies; skipped/action/model/note discussion is not a demonstration", () => {
	let work = setup("1");
	for (const [id, entry] of Object.entries({ action: { action: true as const }, model: { who: "Model" as const }, note: { note: "missing" }, skipped: { kind: "answer" as const, probe: true as const, text: "Why?\n→ Skipped (no decision)." } })) work = appendHistory(work, { id, time: 2, task: "1", channel: "learn", kind: "message", who: "You", text: "Not a demonstration", ...entry });
	for (const id of ["action", "model", "note", "skipped", "missing"]) assert.throws(() => proposeObservation(work, "1", "lesson", proposal(id)), /real saved/);
	assert.throws(() => proposeObservation(work, "2", "lesson", proposal()), /real saved/);
	assert.throws(() => proposeObservation(work, "1", "lesson", { ...proposal(), kind: "self-report" }), /Self-reported/);
	assert.equal(proposeObservation(work, "1", "lesson", { ...proposal(), kind: "self-report", outcome: "reported" }).draft.outcome, "reported");
});
test("single question submissions supply their actual outcome, never a fabricated pass", () => {
	for (const correct of [true, false]) {
		let work = setup(), step = currentStep(journeyFor(work))!;
		work = questionStep(work, undefined, 2, step.id, { text: "Which binding changes?", correct: 0, options: [{ text: "Left", feedback: "Only the left binding." }, { text: "Both", feedback: "The right is read." }] });
		assert.equal(memoryEvidence(work).some((item) => item.kind === "question"), false);
		step = currentStep(journeyFor(work))!; const check = step.check!, choice = check.options.find((item) => (item.id === check.correct) === correct)!;
		work = submitAnswer(work, undefined, 3, step.id, check.id, choice.id);
		const input = { ...proposal(`${check.id}:answer`), kind: "question" as const, outcome: correct ? "demonstrated" as const : "difficulty" as const };
		assert.equal(proposeObservation(work, undefined, "lesson", input).draft.outcome, input.outcome);
		assert.throws(() => proposeObservation(work, undefined, "lesson", { ...input, outcome: correct ? "difficulty" : "demonstrated" }), /actual evidence/);
		assert.throws(() => proposeObservation(work, undefined, "lesson", { ...input, kind: "reasoning" }), /actual evidence/);
	}
});
test("code evidence requires settled results and an existing local thread, never a provisional or cancelled pass", () => {
	for (const state of ["provisional", "passed", "failed", "cancelled"] as const) {
		let work = setup(undefined, "code"); const step = currentStep(journeyFor(work))!, before = Buffer.from("before\n"), at = { path: "a.txt", start_line: 1, end_line: 1 };
		work.notes = addNote({}, { id: "note", kind: "guidance", ...at, text: "Rebind the name", files: ["a.txt"], baselines: { "a.txt": sha256(before) }, code: codeChunk(at, before, sha256(before)) }).notes;
		work = linkCode(work, undefined, 2, step.id, "note"); work = beginCode(work, undefined, 3, step.id, { "a.txt": { digest: sha256(Buffer.from("after\n")), text: "after\n" } });
		const attempt = currentStep(journeyFor(work))!.code!.attempts[0];
		work = recordCode(work, undefined, 4, step.id, attempt.id, state !== "failed", "Applied the distinction");
		if (state !== "provisional") work = finishCode(work, undefined, 5, step.id, attempt.id, state !== "cancelled");
		const evidence = memoryEvidence(work).find((item) => item.kind === "code");
		assert.equal(!!evidence, state === "passed" || state === "failed");
		if (evidence) {
			const draft = proposeObservation(work, undefined, "lesson", { ...proposal(evidence.id), kind: "code", outcome: state === "passed" ? "demonstrated" : "difficulty" }).draft;
			assert.equal(draft.assistance, "unknown"); assert.doesNotMatch(JSON.stringify(draft), /a\.txt|after|before/);
			assert.equal(memoryEvidence(dismissThread(work, "note")).some((item) => item.kind === "code"), false);
		}
	}
});
test("proposals reject raw project material, secrets and extra execution/provenance fields", () => {
	const work = setup();
	for (const summary of ["```private code```", "/Users/person/project", "https://private.example/project", "ghp_abcdef1234567890", "line one\nline two"]) assert.throws(() => proposeObservation(work, undefined, "lesson", { ...proposal(), summary }), /compact conceptual/);
	assert.throws(() => proposeObservation(work, undefined, "lesson", { ...proposal(), permission: "allow" } as MemoryProposal), /Invalid compact/);
	assert.throws(() => proposeObservation(work, undefined, "lesson", { ...proposal(), observedAt: new Date().toISOString() } as MemoryProposal), /Invalid compact/);
});
