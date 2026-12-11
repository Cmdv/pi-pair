import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { checkJourney, currentStep, journeyFor, planPath, readNext, teachStep } from "../src/core/learning/lesson.ts";
import { defaultSettings } from "../src/core/work/profile.ts";
import { checkWork, emptyWork, type Work } from "../src/core/work/work.ts";
import { call, KEY, learning, open, until } from "./fixtures/learning.ts";
import { shellAction } from "./fixtures/ui-completion.ts";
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
	const path = () => e.work().lessonPath!, first = () => path().lessons[0];
	h.state.script = [[call("walkthrough-plan", "pair_lesson", { action: "plan", basis: "Trace the requested startup example", evidence: [], lessons: [{ title: read.title }, { title: "Follow the connection" }] })],
		[call("walkthrough-teach", "pair_lesson", { action: "teach", content: [{ kind: "code", title: "Entry point", body: "The program starts here.", at: { path: "a.txt", start_line: 1, end_line: 1 } }, { kind: "read", title: "Configuration", body: "Configuration determines the next connection." }] })], []];
	await h.settledRequest("walkthrough teaching", () => h.click("Start learning", true));
	assert.equal(h.result("walkthrough-plan")?.isError, false); assert.equal(h.result("walkthrough-teach")?.isError, false);
	assert.equal(e.path(), undefined, "new teaching is native, not a legacy journey");
	assert.deepEqual(path().evidence, []); assert.equal(path().position, 0); assert.equal(first().steps.length, 2);
	const entry = first().steps[0]; assert.equal(entry.kind, "code");
	assert.deepEqual(entry.kind === "code" && entry.at, { path: "a.txt", start_line: 1, end_line: 1 });
	assert.deepEqual(e.record().evidence, {}); assert.deepEqual(e.work().cards, {});
	assert.match(h.state.contracts.at(-1)!, /Guided walkthrough/); assert.match(h.state.contracts.at(-1)!, /evidence: \[\]/);
	assert.ok(!h.state.tools.at(-1)!.includes("write")); assert.equal(h.read("a.txt"), "before\n");
	e.go("Open step"); assert.match(h.text(), /2 steps · 0 to do/);
	assert.match(h.text(), /a\.txt:1/); assert.doesNotMatch(h.text(), /a\.txt:1 · Enter/);
	assert.doesNotMatch(h.text(), /Do it myself|Previous card|╌╌ Next/);
	const barRow = (width: number) => h.text(width).split("\n").findIndex((line) => line.includes("→ Lesson"));
	const rows = [64, 80, 130].map(barRow);
	h.key(">"); assert.equal(path().position, 0, "Step navigation is not a check or Lesson completion");
	assert.match(h.text(), /Configuration determines the next connection/); assert.doesNotMatch(h.text(), /Do it myself|╌╌ Next/);
	assert.deepEqual([64, 80, 130].map(barRow), rows, "changing cards does not change the reader level");
	const turns = h.state.contracts.length;
	const teaching = [call("next-reading", "pair_lesson", { action: "teach", content: [{ kind: "read", title: "Connection", body: "The parsed configuration supplies the connection details." }] })];
	h.state.script = linked ? [teaching, []] : [[]];
	await h.settledRequest("advance to connection lesson", () => h.click("Next lesson", true));
	assert.equal(path().position, 1); assert.ok(h.state.contracts.length > turns);
	if (!linked) {
		const afterAdvance = h.state.contracts.length;
		assert.equal(path().lessons[1].state, "untaught", "preparation can stop without saving teaching");
		await open(h, e.id); e.go("Open step");
		assert.equal(h.state.contracts.length, afterAdvance, "opening the saved Lesson is passive");
		h.state.script = [teaching, []];
		await h.settledRequest("start the saved lesson", () => h.click("start lesson", true));
	}
	assert.equal(h.result("next-reading")?.isError, false); assert.equal(path().lessons[1].state, "taught");
	assert.deepEqual(e.record().evidence, {}); assert.equal(e.record().completedTasks, undefined);
	await open(h, e.id); assert.equal(path().position, 1); assert.equal(first().steps.length, 2);
	for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	assert.deepEqual(h.errors, []);
});

for (const editor of [false, true]) test(`Enter on a code-linked read card ${editor ? "opens its editor location" : "explains how to connect an editor"}`, async (t) => {
	const e = await learning(t, { approach: "explain", editor }), { h } = e;
	await e.save((w) => planPath(w, e.task, 0, "Trace the source", [], [read]));
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [{ title: "Entry", body: "Look at this saved line.", at: { path: "a.txt", start_line: 1, end_line: 1 } }]));
	const preview = shellAction(t, "showRange", () => e.go("Open step"));
	if (editor) await preview; else await assert.rejects(preview, /No supporting editor/);
	assert.match(h.text(), /a\.txt:1/); assert.doesNotMatch(h.text(), /a\.txt:1 · Enter/);
	if (editor) {
		await shellAction(t, "editAt", () => h.key(KEY.enter));
		assert.deepEqual(h.state.views.slice(-2), [["open_location", { path: "a.txt", start_line: 1, end_line: 1 }], ["clear", { all: true }]]);
	} else {
		h.key(KEY.enter); await until(() => h.text().includes("Connect your editor to open files"), "open refusal");
		assert.match(h.text().replace(/\s+/g, " "), /Start Pair from VS Code or Emacs/);
	}
	assert.equal(e.path()!.position, 0); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("approach dropdown keeps saved help until an explicit selection", async (t) => {
	const e = await learning(t, { driver: "model", approach: "explain", linked: false }), { h } = e;
	await h.command("/pair:settings"); h.draw(200);
	h.click("Explain with examples"); await h.turn(); h.key(KEY.esc);
	const description = () => h.text(200).replace(/[│┆]/g, " ").replace(/\s+/g, " ");
	assert.match(description(), /\[ Explain with examples/); assert.doesNotMatch(h.text(), /you explain it back|Watching someone/i);
	const before = structuredClone(e.record());
	h.key(KEY.enter); h.key(KEY.down); assert.match(h.text(), /Practice with feedback/);
	assert.deepEqual(e.record(), before, "moving through dropdown options does not persist a profile change");
	h.key(KEY.esc); assert.match(description(), /\[ Explain with examples/);
	assert.deepEqual(e.record(), before);
	h.key(KEY.enter); h.key(KEY.down); h.key(KEY.enter); await h.turn(); h.key(KEY.tab);
	assert.equal(e.record().profile.learning.approach, "checked"); assert.match(description(), /\[ Practice with feedback/); assert.equal(e.record().profile.help, before.profile.help);
	for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
