import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { checkJourney, currentStep, journeyFor, planPath, readNext, teachStep } from "../src/core/learning/lesson.ts";
import { defaultSettings } from "../src/core/work/profile.ts";
import { checkWork, emptyWork, type Work } from "../src/core/work/work.ts";
import { call, KEY, learning, open, until } from "./fixtures/learning.ts";
const read = { title: "Follow startup", expectation: "read" as const };
const setup = (driver: "user" | "model" = "user"): Work => ({ ...emptyWork({ ...defaultSettings(), driver, learning: "explain" }), lesson: { goal: "Understand startup", depth: "lesson" } });

test("walkthrough paths need a topic, not knowledge evidence, and reading records no assessment", () => {
	for (const driver of ["user", "model"] as const) {
		const original = setup(driver), before = structuredClone(original);
		let work = planPath(original, undefined, 0, "Trace the requested startup code", [], [read]);
		assert.deepEqual(journeyFor(work)!.evidence, []);
		work = teachStep(work, undefined, 1, currentStep(journeyFor(work))!.id, [{ title: "Entry point", body: "The entry point parses the configuration.", at: { path: "app/main.ts", start_line: 1, end_line: 2 } }]);
		work = readNext(work, undefined, 2);
		assert.equal(journeyFor(work)!.position, 1);
		assert.equal(checkWork(JSON.parse(JSON.stringify(work))).lesson!.paths!["0"].position, 1);
		assert.deepEqual(work.history ?? [], []); assert.deepEqual(work.progress, {}); assert.deepEqual(work.cards, {});
		assert.deepEqual(original, before);
	}
});

test("assessed paths still require reasoning, including retained steps and forged empty evidence", () => {
	for (const expectation of ["answer", "code"] as const) {
		assert.throws(() => planPath(setup(), undefined, 0, "Requested exercise", [], [{ ...read, expectation }]), /saved Learn reasoning/);
		const work = { ...setup(), history: [{ id: "reason", time: 1, channel: "learn" as const, kind: "message" as const, who: "You" as const, text: "Configuration must be parsed before opening the connection." }] };
		const assessed = planPath(work, undefined, 0, "Actual reasoning", ["reason"], [{ ...read, expectation }]);
		assert.throws(() => planPath(assessed, undefined, 1, "Replace future with reading", [], [read]), /saved Learn reasoning/);
		assert.throws(() => checkJourney({ ...journeyFor(assessed)!, evidence: [] }), /reasoning/);
	}
	const checked = { ...setup(), settings: { ...setup().settings, learning: "lesson" as const }, lesson: { goal: "Understand startup", depth: "deep" as const } };
	assert.throws(() => planPath(checked, undefined, 0, "No probe", [], [read]), /saved Learn reasoning/);
	assert.throws(() => planPath(setup(), undefined, 0, " ", [], [read]));
});

test("an accepted code-writing route does not turn a walkthrough into a required exercise", () => {
	const work = { ...setup(), origin: { record: { contexts: { local: { focus: "learn", targets: ["startup parser"] } } }, contextId: "local" } };
	assert.deepEqual(journeyFor(planPath(work, "1", 0, "Explain the parser before implementation", [], [read]), "1")!.evidence, []);
});

for (const driver of ["user", "model"] as const) for (const linked of [false, true]) test(`Guided walkthrough starts code-linked cards without a probe: ${driver}, ${linked ? "linked" : "standalone"}`, async (t) => {
	const e = await learning(t, { driver, approach: "explain", linked }), { h } = e;
	assert.equal(e.path(), undefined); assert.equal(h.state.contracts.length, 0);
	assert.doesNotMatch(h.text(), /starting questions|you explain it back/i);
	h.state.script = [[call("walkthrough-plan", "pair_lesson", { action: "plan", basis: "Trace the requested startup example", evidence: [], steps: [read, { ...read, title: "Follow the connection" }] })],
		[call("walkthrough-teach", "pair_lesson", { action: "teach", cards: [{ title: "Entry point", body: "The program starts here.", at: { path: "a.txt", start_line: 1, end_line: 1 } }, { title: "Configuration", body: "Configuration determines the next connection." }] })], []];
	h.click("Start learning", true); await until(() => !!h.result("walkthrough-teach") && !h.session.isStreaming); await h.turn();
	assert.equal(h.result("walkthrough-plan")?.isError, false); assert.equal(h.result("walkthrough-teach")?.isError, false);
	assert.deepEqual(e.path()!.evidence, []); assert.equal(e.path()!.position, 0); assert.equal(e.step().cards!.length, 2);
	assert.deepEqual(e.step().cards![0].at, { path: "a.txt", start_line: 1, end_line: 1 });
	assert.deepEqual(e.record().evidence, {}); assert.deepEqual(e.work().cards, {});
	assert.match(h.state.contracts.at(-1)!, /Guided walkthrough/); assert.match(h.state.contracts.at(-1)!, /evidence: \[\]/);
	assert.ok(!h.state.tools.at(-1)!.includes("write")); assert.equal(h.read("a.txt"), "before\n");
	e.go("Open step"); h.key(">"); assert.equal(e.path()!.position, 0, "card navigation is not a check or step completion");
	h.state.script = [[call("next-reading", "pair_lesson", { action: "teach", cards: [{ title: "Connection", body: "The parsed configuration supplies the connection details." }] })], []];
	h.click("Next step", true); await until(() => e.path()?.position === 1 && !h.session.isStreaming); await h.turn();
	assert.deepEqual(e.record().evidence, {}); if (linked) assert.notEqual(h.plan().tasks.find((task) => task.id === e.task)!.done, true);
	await open(h, e.id); assert.equal(e.path()!.position, 1); assert.equal(e.path()!.steps[0].cards!.length, 2);
	for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	assert.deepEqual(h.errors, []);
});

test("approach help follows focus without selecting and falls back to the saved choice", async (t) => {
	const e = await learning(t, { driver: "model", approach: "explain", linked: false }), { h } = e;
	const x = h.text().split("\n")[1].indexOf("Options") + 1;
	h.mouse({ type: "click", button: "left", x, y: 1 });
	h.click("Guided walkthrough"); await h.turn();
	const description = () => h.text().replace(/[│┆]/g, " ").replace(/\s+/g, " ");
	assert.match(description(), /No quizzes or required exercises/); assert.doesNotMatch(h.text(), /you explain it back|Watching someone/i);
	const before = structuredClone(e.record());
	h.key(KEY.right); assert.match(description(), /check your understanding and get feedback/);
	assert.deepEqual(e.record(), before, "focus previews help without persisting a profile change");
	h.key(KEY.tab); assert.match(description(), /No quizzes or required exercises/);
	assert.deepEqual(e.record(), before);
	h.click("Guided practice"); await h.turn(); h.key(KEY.tab);
	assert.equal(e.record().profile.learning.approach, "checked"); assert.match(description(), /check your understanding and get feedback/);
	for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
