/** Work-owned source checks keep provisional settlement and explicit Next as distinct boundaries. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { dirtyFiles } from "../src/core/files/changed.ts";
import { UNCERTAINTY_GUIDANCE } from "../src/integrations/pi/ask.ts";
import { memoryEvidence } from "../src/core/memory/evidence.ts";
import { planPath, reasoningFor, teachStep } from "../src/core/learning/lesson.ts";
import { updateCard } from "../src/core/work/cards.ts";
import type { WorkView } from "../src/app/workspace.ts";
import { learning, prepare, sibling, assess, held, call, until, deferred, draft, KEY } from "./fixtures/learning.ts";
import { harness, modalWords } from "./fixtures/shell.ts";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { savedLessons } from "./saved-lesson-fixtures.ts";
import { scope } from "./workspace-fixtures.ts";
import { beginLessonTry } from "../src/core/learning/lesson-try.ts";
import { sha256 } from "../src/core/files/hash.ts";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
const savedChange = (h: Awaited<ReturnType<typeof harness>>, surface: "lesson" | "work" = "lesson") => until(() => h.text().includes(surface === "work" ? "Saved change found in" : "Saved change detected."), "named saved-byte change");
const check = async (h: Awaited<ReturnType<typeof harness>>) => { await savedChange(h); h.key("k"); };

async function nativeExercise(t: import("node:test").TestContext) {
	const e = await learning(t, { editor: false }), { h } = e;
	await h.edit(async store => { const delta = savedLessons(e.record());
		delta.lessonPath!.lessons[0].steps = delta.lessonPath!.lessons[0].steps.filter(step => step.kind === "try");
		for (const [index, step] of delta.lessonPath!.lessons[0].steps.entries()) if (step.kind === "try") {
			step.check.attempts = []; const card = delta.cards!.find(entry => entry.value.id === step.check.card)!.value, file = index ? "b.txt" : "a.txt";
			card.path = file; card.code = { path: file, start_line: 1, end_line: 1, text: "before" }; card.baselines = { [file]: sha256("before\n") };
		}
		delta.history = delta.history!.filter(row => row.kind === "card" || !row.pathId); delta.evidence = delta.evidence!.filter(item => item.kind === "reasoning");
		await store.saveLocal(scope(store, e.id), delta);
	});
	const path = () => e.record().contexts[e.record().selectedContextId].lessonPath!;
	const step = () => { const part = path().lessons[0].steps.find(part => part.kind === "try")!; if (part.kind !== "try") throw new Error("Missing Try"); return part; };
	h.key("l"); h.click("1  Trace and apply"); e.code();
	return { ...e, nativePath: path, nativeStep: step };
}

test("native Exercise source-only pass needs no reported output, preserves its sibling and waits for Next", async t => {
	const e = await nativeExercise(t), { h } = e, other = await sibling(e), before = structuredClone(e.nativePath().lessons[0].steps.filter(step => step.kind === "try").at(-1));
	h.write("a.txt", "source-only solution\n"); h.write("unrelated.txt", "UNRELATED\n"); await savedChange(h);
	h.state.script = [[call("source-only-pass", "pair_lesson", { action: "assess", passed: true, feedback: "The saved target contains the requested source change; no run is claimed." })], []];
	h.key("k"); await until(() => h.text().includes("No editor attached")); await h.settledRequest("native source-only assessment", () => h.click("Check saved files only", true));
	assert.equal(e.nativeStep().check.attempts.at(-1)?.state, "passed"); assert.equal(e.nativeStep().check.attempts.at(-1)?.reported, undefined); assert.deepEqual(Object.keys(e.nativeStep().check.attempts.at(-1)!.snapshot), ["a.txt"]);
	assert.deepEqual(e.nativePath().lessons[0].steps.filter(step => step.kind === "try").at(-1), before); assert.equal(e.nativePath().position, 0);
	assert.deepEqual(h.snapshot().works[other.id], other); assert.deepEqual(h.state.tools.at(-1), ["pair_lesson"]); assert.deepEqual(h.errors, []);
});

test("native Exercise authoring/admission requires one target, a real edit and its exact owning Step", async t => {
	const e = await nativeExercise(t), path = e.nativePath(), step = e.nativeStep(), card = e.work().cards[step.check.card], record = e.record();
	const target = { workId: path.workId, contextId: path.contextId, pathId: path.id, revision: path.revision, lesson: path.lessons[0].id, step: step.id, check: step.check.id }, links = { workId: record.id, contextId: record.selectedContextId, evidence: record.evidence, cards: record.cards };
	const source = { "a.txt": { digest: sha256("changed\n"), text: "changed\n" } };
	assert.throws(() => beginLessonTry(path, target, card, { ...source, "b.txt": { digest: sha256("other"), text: "other" } }, links), /pinned target/);
	assert.throws(() => beginLessonTry(path, target, card, { "a.txt": { digest: sha256("before\n"), text: "before\n" } }, links, "tests passed"), /real change/);
	assert.throws(() => beginLessonTry(path, { ...target, revision: target.revision + 1 }, card, source, links), /changed|revision/i);
	assert.throws(() => beginLessonTry(path, { ...target, workId: "another-work" }, card, source, links), /Work|belong|changed|invalid/i);
	const next = beginLessonTry(path, target, card, source, links, "exit 1: expected red"), nextStep = next.lessons[0].steps.find(part => part.id === step.id);
	assert.ok(nextStep?.kind === "try"); assert.equal(nextStep.check.attempts.at(-1)?.reported, "exit 1: expected red");
});
for (const driver of ["user", "model"] as const) test(`${driver}: a source pass settles only into its Work, stays unknown-authored, and waits for explicit Next after settlement`, async (t) => {
	const e = await learning(t, { driver, editor: true }), { h } = e, b = await sibling(e); await prepare(e, "code"); const note = structuredClone(Object.values(e.work().cards)[0]);
	e.code(); h.write("a.txt", "after\n"); const block = h.block("release"); t.after(block.release);
	h.state.script = [held(), block.step, [{ type: "text", text: "Step 2's notes." }], []]; await savedChange(h); h.click("Check my changes", true); await block.entered;
	assert.equal(e.step().code!.attempts.at(-1)!.state, "checking"); assert.equal(e.step().code!.attempts.at(-1)!.result!.passed, true); assert.ok(!Object.values(e.record().evidence).some((x) => x.kind === "code")); assert.equal(e.path()!.position, 0);
	block.release(); await until(() => e.step()?.code?.attempts.at(-1)?.state === "passed" && !h.session.isStreaming, "settled pass"); await h.turn();
	assert.equal(e.path()!.position, 0); assert.equal(e.record().history.filter((x) => x.id.endsWith(":next")).length, 0);
	h.click("Next lesson", true); await until(() => e.path()?.position === 1 && !h.session.isStreaming, "explicit Next"); await h.turn();
	assert.equal(e.path()!.steps[0].code!.attempts.at(-1)!.state, "passed");
	const evidence = Object.values(e.record().evidence).find((x) => x.kind === "code")!; assert.equal(evidence.authorship, "unknown"); assert.equal(evidence.assistance, "unknown"); assert.ok(!memoryEvidence(e.work(), e.task).some((x) => x.kind === "code"));
	assert.deepEqual(e.work().cards[note.id].baselines, note.baselines); assert.equal(e.work().cards[note.id].revisions!.at(-1)!.code.text, "after"); assert.deepEqual(h.snapshot().works[b.id], b);
	assert.equal(e.record().history.filter((x) => x.id.endsWith(":next")).length, 1); assert.match(h.state.contracts.at(-1)!, /Write step 2/);
	assert.deepEqual(h.snapshot().works[b.id], b); assert.equal(e.record().completedTasks, undefined); assert.deepEqual(h.errors, []);
});
test("a pass whose source changed before settlement does not finish the step", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e; await prepare(e, "code");
	e.code(); h.write("a.txt", "after\n"); const block = h.block("release"); t.after(block.release); h.state.script = [held(), block.step]; await savedChange(h); h.click("Check my changes", true); await block.entered;
	h.write("a.txt", "unassessed\n"); block.release(); await h.turn(); assert.equal(e.path()!.position, 0); assert.notEqual(e.step().code!.attempts.at(-1)!.state, "passed"); assert.deepEqual(h.errors, []);
});
test("a separate Model implementation and delivery report never become learner achievement; teaching/assessment cannot write", async (t) => {
	const e = await learning(t, { driver: "model", editor: true }), { h } = e; await prepare(e, "code");
	// Learning tasks open in teaching. Turn Learning off explicitly for the separate implementation.
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { ...e.profile.learning, enabled: false } } }));
	h.key("w"); await h.pick(`1  ${e.record().outline?.[0].name ?? h.plan().tasks[0].name}`);
	await h.say("Implement this explicitly", [call("source", "read", { path: "a.txt" })], [call("implementation", "write", { path: "a.txt", content: "model artifact\n" })], [call("report", "pair_report", { status: "implemented", summary: "Changed the artifact.", checks: "Fixture only.", commitMessage: "fix: apply binding" })], []);
	assert.equal(h.result("implementation")?.isError, false); assert.equal(h.read("a.txt"), "model artifact\n"); assert.ok(Object.values(e.record().evidence).some((x) => x.kind === "delivery" && x.authorship === "model"));
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: e.profile })); h.click(`1  ${e.record().outline?.[0].name ?? h.plan().tasks[0].name}`);
	await h.say("Explain, never inherit implementation authority", [call("read-guide", "read", { path: "a.txt" })], [call("guide-write", "write", { path: "a.txt", content: "no\n" })], []); assert.ok(h.result("guide-write")?.isError);
	e.code(); h.state.script = [[...assess(), call("assess-write", "write", { path: "a.txt", content: "no\n" })], []]; await check(h); await until(() => e.step().code!.attempts.at(-1)?.state === "passed"); await h.turn(); assert.ok(h.result("assess-write")?.isError);
	assert.equal(h.read("a.txt"), "model artifact\n"); assert.ok(!memoryEvidence(e.work(), e.task).some((x) => x.kind === "code")); assert.deepEqual(h.errors, []);
});
// Which relationship changes make a captured request stale is runtime-lifecycle's job; one stands in for them here.
for (const change of ["source", "guidance", "path", "profile", "cancel", "stop", "disconnect"] as const) test(`a provisional code pass cannot survive ${change} before settlement`, async (t) => {
	const e = await learning(t, { driver: "model", editor: true }), { h } = e, b = await sibling(e); await prepare(e, "code"); const context = e.record().selectedContextId;
	e.code(); h.write("a.txt", "checked\n"); const block = h.block(change === "cancel" ? "abort" : "release"); t.after(block.release); h.state.script = [held(), block.step]; await check(h); await block.entered;
	if (change === "source") h.write("a.txt", "changed again\n");
	else if (change === "guidance") await e.save((w) => ({ ...w, cards: updateCard(w.cards, e.step().code!.card, { text: "A new requirement" }) }));
	else if (change === "path") await e.save((w) => planPath(w, e.task, e.path()!.revision, "New future", reasoningFor(w, e.task).map((x) => x.id), [{ title: "New future", expectation: "answer" }]) as WorkView);
	else if (change === "profile") await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, driver: "user" } }));
	else if (change === "cancel") await h.session.abort(); else if (change === "stop") await h.session.prompt("/pair:stop"); else h.disconnect();
	block.release(); await h.turn(); const path = e.record().contexts[context].path!; assert.equal(path.position, 0); assert.notEqual(path.steps[0].code!.attempts.at(-1)!.state, "passed"); assert.ok(!Object.values(e.record().evidence).some((x) => x.kind === "code")); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});
for (const change of ["dirty", "unchanged", "missing-capability"] as const) test(`Check refuses ${change} source without an attempt`, async (t) => {
	const e = await learning(t, { linked: false, editor: true, bufferState: change !== "missing-capability" }), { h } = e; await prepare(e, "code"); if (change !== "unchanged") h.write("a.txt", "saved\n"); if (change === "dirty") h.state.dirty = true;
	e.code(); assert.match(h.text(), /Check my changes/); if (change !== "unchanged") await savedChange(h); h.key("k"); await h.turn(); assert.equal(e.step().code!.attempts.length, 0); assert.equal(e.path()!.position, 0); assert.deepEqual(h.errors, []);
});
for (const connection of ["missing capability", "disconnected"] as const) test(`Check explains ${connection} and cannot assess saved files instead`, async (t) => {
	const e = await learning(t, { editor: true, bufferState: connection !== "missing capability" }), { h } = e;
	await prepare(e, "code"); h.write("a.txt", "saved application\n"); e.code();
	if (connection === "disconnected") h.disconnect();
	await savedChange(h); assert.match(h.text(), /Check my changes/);
	const turns = h.state.contracts.length; h.key("k"); await h.turn();
	assert.match(h.text(), connection === "missing capability" ? /Update the Pair integration/ : /Disconnected|reconnect/);
	assert.equal(h.state.contracts.length, turns); assert.equal(e.step().code!.attempts.length, 0);
	assert.equal(e.step().code!.attempts.length, 0); assert.equal(e.path()!.position, 0); assert.deepEqual(h.errors, []);
});

test("editor waits do not hold the storage queue and recheck changed guidance before starting", async (t) => {
	const e = await learning(t, { linked: false, editor: true }), { h } = e; await prepare(e, "code"); h.write("a.txt", "saved\n"); const entered = deferred(), release = deferred(); t.after(release.resolve); let held = false;
	h.state.bridgeGate = async (method) => { if (method === "buffer_state" && !held) { held = true; entered.resolve(); await release.promise; } }; e.code(); await check(h); await entered.promise;
	await e.save((w) => ({ ...w, cards: updateCard(w.cards, e.step().code!.card, { text: "Changed during editor wait" }) })); release.resolve();
	await until(() => h.text().includes("This changed while you were looking at it"), "changed guidance refusal settles before teardown");
	await h.turn(); assert.equal(e.step().code!.attempts.length, 0); assert.deepEqual(h.errors, []);
});
test("guidance keeps absent reference files as check context but watches only its pinned file", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e, evidence = await e.reason();
	await e.save((w) => planPath(w, e.task, 0, "Write the new parameter section", [evidence], [{ title: "Write the struct", expectation: "code" }]) as WorkView);
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [{ title: "A struct", body: "A struct describes the container." }]) as WorkView);
	const note = () => Object.values(e.work().cards)[0];
	h.state.script = [[call("template", "read", { path: "a.txt" })],
		[call("guidance", "pair_card", { path: "a.txt", start_line: 1, kind: "guidance", files: ["params.rs"], text: "Use this as a template; write yours in params.rs." })],
		async () => [call("revise", "pair_card", { id: note().id, path: "a.txt", start_line: 1, files: ["editor.rs"], text: "Write yours in params.rs; editor.rs comes later." })],
		async () => [call("link", "pair_lesson", { action: "code", card: note().id, expect: ["Declares struct Params in params.rs."] })]];
	e.go("Open step"); h.click("Start lesson", true); await until(() => !h.session.isStreaming && !!h.result("link")); await h.turn();
	assert.equal(h.result("link")?.isError, false, h.result("link")?.content?.[0]?.text);
	// The step's notes were already saved, so the request finishes it rather than teaching them again.
	assert.match(JSON.stringify(h.session.messages.filter((message) => message.role === "custom")), /Finish step 1[^"]*do not teach them again/);
	// Reference baselines keep assessed absence distinct from a later, unassessed file.
	assert.equal(note().baselines?.["params.rs"], null); assert.equal(Object.hasOwn(note().baselines!, "editor.rs"), false); assert.ok(note().baselines?.["a.txt"]);
	assert.equal(e.step().code?.card, note().id);
	// Creating a reference file cannot wake a Step pinned to the template.
	h.write("params.rs", "struct Params;\n"); e.code(); await new Promise((resolve) => setTimeout(resolve, 550));
	assert.match(h.text(), /Save a change to a\.txt first\./); assert.doesNotMatch(h.text(), /Saved change detected\./);
	h.write("a.txt", "changed pin\n"); await until(() => /Saved change detected\./.test(h.text()), "pinned file changed");
});
test("Check my changes is one lean request: the card, its answer key and the changed files, without the session's history; the verdict ends it", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e, git = (...args: string[]) => execFileSync("git", args, { cwd: h.cwd });
	// The fixture puts its private agent directory inside the project; it is not learner source.
	writeFileSync(join(h.cwd, ".gitignore"), ".pi/\nagent/\nsessions/\n"); git("init", "-q"); git("add", "."); git("-c", "user.email=pair@example.com", "-c", "user.name=Pair", "commit", "-qm", "start");
	await prepare(e, "code", true, await dirtyFiles(h.cwd));
	await h.say("Some earlier talk a check does not need.", [{ type: "text", text: "Noted." }]);
	// The user put part of the code in a file the card never named: git still shows it to the check.
	const nextSteps = ["Keep the other binding unchanged.", "If unsure, ask about line 1."];
	e.code(); h.write("a.txt", "after\n"); h.write("b.txt", "helper\n"); h.state.script = [[call("assess", "pair_lesson", { action: "assess", passed: false, feedback: "Repair the edge.", nextSteps })]]; const calls = h.state.seen.length;
	const checkedPaths: string[][] = []; h.state.bridgeGate = async (method, args) => { if (method === "buffer_state") checkedPaths.push(args.paths); };
	await check(h); await until(() => e.step().code!.attempts.at(-1)?.state === "failed", "failed check"); await h.turn();
	assert.ok(checkedPaths.length >= 2); for (const paths of checkedPaths) { assert.ok(paths.some((path) => path.endsWith("/a.txt"))); assert.ok(paths.some((path) => path.endsWith("/b.txt"))); }
	assert.equal(h.state.seen.length, calls + 1, "one model call"); assert.equal(h.state.seen.at(-1), 3, "the system prompt, the check's message and its contract");
	assert.ok(h.state.tools.at(-1)!.includes("pair_lesson") && h.state.tools.at(-1)!.includes("read"), "a check records its verdict and may read");
	assert.ok(!h.state.tools.at(-1)!.some((tool) => ["compress", "acp_status", "edit", "write"].includes(tool)), "but never manages context or edits");
	const contract = h.state.contracts.at(-1)!;
	assert.equal(contract.split("\n\n")[1], UNCERTAINTY_GUIDANCE, "the lean check keeps the always-on decision rule without pulling in history");
	assert.match(contract, /Changes one binding and keeps the other\./); assert.match(contract, /a\.txt:\n```\nafter\n/); assert.match(contract, /b\.txt:\n```\nhelper\n/);
	assert.doesNotMatch(contract, /Saved Pair dialogue|earlier talk|agent\/pi-pair\/workspace\.sqlite|\.pi\/pi-pair\/workspace\.sqlite/);
	// The feedback is the start of the card's conversation, where the user can answer it.
	const feedbackText = () => h.text(200).split("\n").map((row) => row.split("┆").at(-1)).join(" ").replace(/▐/g, "").replace(/\s+/g, " ");
	const feedback = feedbackText();
	assert.match(feedback, /Repair the edge/); assert.match(feedback, /Save a change to a\.txt first/); assert.equal(h.text().match(/┆ {1,2}Check my/g)?.length, 1, "the check once in the conversation");
	assert.deepEqual(e.step().code!.attempts.at(-1)!.result!.nextSteps, nextSteps);
	for (const line of nextSteps) assert.ok(feedback.includes(line), feedback);
	assert.doesNotMatch(h.text(), /╌╌ Next/); assert.equal(e.path()!.position, 0, "suggestions cannot pass or advance the step");
	const gate = h.block("release"), replying = h.say("Explain the edge again", gate.step);
	try { await gate.entered; for (const line of nextSteps) assert.ok(!feedbackText().includes(line), "the next prompt hides assessment suggestions immediately"); }
	finally { gate.release(); await replying; await h.turn(); }
	for (const line of nextSteps) assert.ok(!feedbackText().includes(line), "an ordinary reply cannot revive old assessment suggestions");
	assert.deepEqual(h.errors, []);
});
test("a reply on the code card can pass its saved code without advancing", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e; await prepare(e, "code"); const step = e.step().id;
	e.code(); h.write("a.txt", "after\n"); h.state.script = [assess(false)]; await check(h); await until(() => e.step().code!.attempts.at(-1)?.state === "failed", "failed check"); await h.turn();
	await h.say("It does keep the other binding: look at line 1 again.", [call("no-pass-hints", "pair_lesson", { action: "assess", passed: true, feedback: "agreed", nextSteps: ["Not for a passed check."] }), ...assess(true, "agreed")]);
	assert.equal(h.result("no-pass-hints")?.isError, true, "successful assessments use app-written navigation, not model suggestions");
	await until(() => e.path()!.steps.find((item) => item.id === step)!.code!.attempts.at(-1)?.state === "passed", "pass from the conversation"); await h.turn();
	assert.match(h.state.contracts.find((text) => /captured with this message/.test(text))!, /a\.txt:\n```\nafter\n/);
	assert.equal(e.path()!.position, 0); assert.equal(e.record().history.filter((row) => row.id.endsWith(":next")).length, 0); assert.deepEqual(h.errors, []);
});
test("the next step's request starts with the files it builds on, already read, and ends once the step's question is saved", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e; await prepare(e, "code");
	e.code(); h.write("a.txt", "after\n");
	const cards = () => e.step().cards!.map((note) => note.id);
	h.state.script = [assess(true),
		[call("teach", "pair_lesson", { action: "teach", cards: [{ title: "Your binding", body: "Look at what you wrote.", at: { path: "a.txt", start_line: 1, end_line: 1 } }] }), call("pin", "pair_card", { path: "a.txt", start_line: 1, kind: "explain", text: "This line is yours." })],
		[call("ask", "pair_lesson", { action: "question", question: draft })],
		[{ type: "text", text: "Never sent: the saved question ended the request." }]];
	await check(h); await until(() => e.step()?.code?.attempts.at(-1)?.state === "passed" && !h.session.isStreaming, "settled pass"); await h.turn();
	assert.equal(e.path()!.position, 0); assert.equal(h.result("teach"), undefined);
	h.click("Next lesson", true); await until(() => e.path()!.position === 1 && !!e.step().check, "step 2 written"); await until(() => !h.session.isStreaming, "request ended"); await h.turn();
	const brief = h.state.contracts.find((text) => /Write step 2/.test(text))!;
	assert.match(brief, /Files this step builds on/); assert.match(brief, /a\.txt:\n```\n   1  after\n```/);
	assert.equal(h.result("pin")?.isError, false, h.result("pin")?.content?.[0]?.text);
	assert.equal(Object.values(e.work().cards).find((note) => note.kind === "explain")?.code?.text, "after", "pinned without reading the file again");
	assert.equal(h.state.script.length, 1, "no message after the question"); assert.equal(cards().length, 1); assert.deepEqual(h.errors, []);
});
test("a passed check keeps its card and the next step can be browsed while Pair writes it", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e; await prepare(e, "code");
	e.code(); h.write("a.txt", "after\n");
	const block = h.block("release"); h.state.script = [assess(true), block.step];
	await check(h); await until(() => e.step()?.code?.attempts.at(-1)?.state === "passed" && !h.session.isStreaming, "settled pass"); await h.turn();
	assert.equal(e.path()!.position, 0); assert.match(h.text(), /Check passed/);
	h.click("Next lesson", true); await block.entered;
	try {
		h.key(KEY.esc);
		const text = h.text(); assert.match(text, /Lessons[\s\S]*1\/2 done/); assert.match(text, /1\s+Predict assignment.*Done/); assert.match(text, /2\s+Explain the repair.*Later/); assert.match(text, /0 steps · Not taught yet/);
		h.click("2  Explain the repair"); assert.match(h.text(), /Pair is preparing this lesson/); assert.doesNotMatch(h.text(), /Start lesson/); assert.equal(e.path()!.position, 1);
	} finally { block.release(); await until(() => !h.session.isStreaming, "step request ended"); await h.turn(); }
	assert.doesNotMatch(h.text(), /Pair is preparing this lesson/); assert.match(h.text(), /Start lesson/); assert.deepEqual(h.errors, []);
});
test("a card reply cannot assess code that was not captured, and cannot move the code card", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e; await prepare(e, "code"); const note = e.step().code!.card;
	e.code(); h.write("a.txt", "after\n"); h.state.dirty = true;
	await h.say("Check it please", assess(true, "unsaved"), [call("move", "pair_card", { id: note, path: "b.txt", start_line: 1, text: "Write it here instead." })],
		[call("reword", "pair_lesson", { action: "revise", card: note, body: "Clearer words." })], []);
	assert.match(h.result("unsaved")?.content?.[0]?.text, /Save this file/); assert.ok(h.result("move")?.isError);
	assert.match(h.result("reword")?.content?.[0]?.text, /code card stays as written/);
	assert.equal(e.step().code!.attempts.length, 0); assert.equal(e.work().cards[note].path, "a.txt"); assert.deepEqual(h.errors, []);
});

async function editorCheck(t: import("node:test").TestContext, kind: "lesson" | "work", options: { editor?: boolean; bufferState?: boolean } = {}) {
	if (kind === "lesson") {
		const e = await learning(t, options); await prepare(e, "code"); e.code(); e.h.write("a.txt", "saved\n");
		await savedChange(e.h);
		return { h: e.h, e, note: e.work().cards[e.step().code!.card], press: () => e.h.key("k"), feedback: (id: string) => assess(true, id) };
	}
	const h = await harness(t, options); await h.setSettings({ driver: "user" });
	await h.say("Guide this change", [call("source", "read", { path: "a.txt" })], [call("guide", "pair_card", { path: "a.txt", start_line: 1, kind: "guidance", text: "Change the binding." })]);
	const note = Object.values(h.work().cards)[0]; h.key(KEY.right); h.key(KEY.right); h.key(KEY.enter); h.write("a.txt", "saved\n");
	await savedChange(h, "work");
	return { h, e: undefined, note, press: () => h.key("c"), feedback: (id: string) => [call(id, "pair_card", { id: note.id, path: "a.txt", start_line: 1, text: "The saved change matches." })] };
}

for (const kind of ["lesson", "work"] as const) test(`${kind}: absent editor defaults to Cancel, Esc consumes nothing, and explicit disk consent is one-time`, async (t) => {
	const { h, e, note, press, feedback } = await editorCheck(t, kind), initial = structuredClone(h.work().cards[note.id].baselines), turns = h.state.contracts.length;
	press(); await until(() => h.text().includes("No editor attached"));
	assert.match(modalWords(h.text()), /VS Code or Emacs/); assert.match(modalWords(h.text()), /unsaved buffers cannot be detected/);
	assert.match(modalWords(h.text()), /a\.txt/); h.key(KEY.enter); await h.turn(); assert.doesNotMatch(h.text(), /No editor attached/);
	press(); await until(() => h.text().includes("No editor attached")); h.key(KEY.esc); await h.turn();
	assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.work().cards[note.id].baselines, initial); if (e) assert.equal(e.step().code!.attempts.length, 0);
	h.state.script = [e ? assess(false, "disk-pass") : feedback("disk-pass"), []]; press(); await until(() => h.text().includes("No editor attached"));
	await h.settledRequest("disk-only check", () => h.click("Check saved files only", true)); assert.equal(h.result("disk-pass")?.isError, false);
	if (e) { assert.equal(e.step().code!.attempts.at(-1)!.state, "failed"); assert.equal(e.path()!.position, 0); }
	else assert.notDeepEqual(h.work().cards[note.id].baselines, initial);
	h.write("a.txt", "another saved change\n"); await savedChange(h, kind); press(); await until(() => h.text().includes("No editor attached")); h.key(KEY.esc); await h.turn();
	if (e) {
		await h.say("Check it again in chat", assess(true, "no-reused-consent")); assert.equal(h.result("no-reused-consent")?.isError, true); assert.match(h.result("no-reused-consent")?.content?.[0]?.text, /Connect your editor/);
		h.state.script = [assess(true, "fresh-disk-pass")]; press(); await until(() => h.text().includes("No editor attached"));
		await h.settledRequest("fresh disk-only check", () => h.click("Check saved files only", true)); assert.equal(e.step().code!.attempts.at(-1)?.state, "passed");
		h.state.script = [[]]; await h.settledRequest("next lesson teaching", () => h.click("Next lesson", true)); assert.equal(e.path()!.position, 1);
	}
	assert.deepEqual(h.errors, []);
});

for (const kind of ["lesson", "work"] as const) test(`${kind}: a connected editor refuses save-then-type before any assessment`, async (t) => {
	const { h, e, note, press, feedback } = await editorCheck(t, kind, { editor: true }), turns = h.state.contracts.length, base = structuredClone(h.work().cards[note.id].baselines);
	let queries = 0; h.state.bridgeGate = async (method) => { if (method === "buffer_state" && ++queries === 2) h.state.dirty = true; };
	h.state.script = [feedback("never")]; press(); await until(() => h.text().includes("Save this file")); await h.turn();
	assert.equal(h.state.contracts.length, turns); assert.equal(h.result("never"), undefined); assert.deepEqual(h.work().cards[note.id].baselines, base); if (e) assert.equal(e.step().code!.attempts.length, 0);
	assert.doesNotMatch(h.text(), /Check saved files only/); assert.deepEqual(h.errors, []);
});

for (const kind of ["lesson", "work"] as const) test(`${kind}: disk confirmation cannot approve a later snapshot or stale selected owner`, async (t) => {
	const { h, e, note, press } = await editorCheck(t, kind), turns = h.state.contracts.length, base = structuredClone(h.work().cards[note.id].baselines);
	press(); await until(() => h.text().includes("No editor attached")); h.write("a.txt", "changed while deciding\n"); h.click("Check saved files only", true);
	await until(() => /Pair error/.test(h.text())); assert.equal(h.state.contracts.length, turns); if (e) assert.equal(e.step().code!.attempts.length, 0); h.key(KEY.esc);
	press(); await until(() => h.text().includes("No editor attached"));
	await h.edit(async (s) => { const record = h.snapshot().works[e?.id ?? h.workId]; await s.selectTask({ workId: record.id, revision: record.revision }, { planId: record.planId!, revision: s.inspect()!.plans[record.planId!].revision }, "2"); });
	h.click("Check saved files only", true); await until(() => /Pair error/.test(h.text()), "stale owner refusal");
	assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.work().cards[note.id]?.baselines ?? base, base); assert.deepEqual(h.errors, []);
});

for (const kind of ["lesson", "work"] as const) for (const failure of ["dirty", "missing capability", "disconnect", "invalid reply", "timeout"] as const) test(`${kind}: ${failure} refuses before assessment with no disk shortcut`, async (t) => {
	const { h, e, note, press } = await editorCheck(t, kind, { editor: true, bufferState: failure !== "missing capability" }), turns = h.state.contracts.length, baseline = structuredClone(h.work().cards[note.id].baselines);
	if (failure === "dirty") h.state.dirty = true;
	else if (failure === "disconnect") h.disconnect();
	else if (failure === "invalid reply") h.state.bufferReply = { ok: true, buffers: [] };
	else if (failure === "timeout") h.state.bridgeGate = async (method) => { if (method === "buffer_state") throw new Error("Timed out waiting for buffer state."); };
	const refusal = failure === "dirty" ? /Save this file/ : /Update|Reconnect|reconnect/;
	press(); await until(() => refusal.test(h.text()), `${failure} refusal`);
	assert.equal(h.state.contracts.length, turns); assert.doesNotMatch(h.text(), /Check saved files only|No editor attached/); assert.match(h.text(), refusal);
	assert.deepEqual(h.work().cards[note.id].baselines, baseline); if (e) assert.equal(e.step().code!.attempts.length, 0); assert.deepEqual(h.errors, []);
});

for (const appearance of ["dark", "light"] as const) test(`No-editor confirmation keeps Cancel focused and fits production sizes (${appearance})`, async (t) => {
	initTheme(appearance); t.after(() => initTheme("dark")); const { h, e, press } = await editorCheck(t, "lesson"); assert.equal(h.theme.appearance, appearance);
	const turns = h.state.contracts.length;
	for (const [width, height] of [[100, 30], [120, 40]]) {
		h.resize(height - h.nativeDock(width).split("\n").length); press(); await until(() => h.text(width).includes("No editor attached"));
		const lines = h.draw(width), text = lines.map(stripTerminalSequences).join("\n"), complete = h.text(width).split("\n");
		assert.ok(complete.length <= height && complete.every((line) => visibleWidth(line) <= width));
		assert.match(text, /No editor attached/); assert.match(text, /VS Code or Emacs/); assert.match(text, /unsaved buffers cannot be detected/); assert.match(text, /a\.txt/);
		assert.match(text, /Check saved files only[^\n]*Cancel/); assert.ok(lines.some((line) => stripTerminalSequences(line).includes("Cancel") && /\x1b\[48;/.test(line)), "Cancel has the filled focus treatment");
		h.key(KEY.enter); await h.turn(); assert.doesNotMatch(h.text(width), /No editor attached/); assert.equal(e!.step().code!.attempts.length, 0); assert.equal(h.state.contracts.length, turns);
	}
	assert.deepEqual(h.errors, []);
});

for (const kind of ["lesson", "work"] as const) for (const change of ["source", "dirty", "disconnect"] as const) test(`${kind}: ${change} before assessment publication refuses the outcome`, async (t) => {
	const { h, e, note, press, feedback } = await editorCheck(t, kind, { editor: true }), original = structuredClone(h.work().cards[note.id]);
	const block = h.block("release", feedback("unpublishable")); t.after(block.release); h.state.script = [block.step]; press(); await block.entered;
	if (change === "source") h.write("a.txt", "unassessed\n"); else if (change === "dirty") h.state.dirty = true; else h.disconnect();
	block.release(); await h.turn(); assert.equal(h.result("unpublishable")?.isError, true); assert.deepEqual(h.work().cards[note.id], original);
	if (e) assert.equal(e.step().code!.attempts.at(-1)?.state, "cancelled"); assert.deepEqual(h.errors, []);
});

for (const change of ["source", "dirty", "disconnect"] as const) test(`Work card: ${change} during assessment never advances its baseline`, async (t) => {
	const { h, note, press, feedback } = await editorCheck(t, "work", { editor: true }), baseline = structuredClone(h.work().cards[note.id].baselines), block = h.block("release"); t.after(block.release);
	h.state.script = [feedback("provisional-card"), block.step]; press(); await block.entered;
	if (change === "source") h.write("a.txt", "unassessed\n"); else if (change === "dirty") h.state.dirty = true; else h.disconnect();
	block.release(); await h.turn(); assert.deepEqual(h.work().cards[note.id].baselines, baseline); assert.match(h.text(), /check was cancelled|no saved-change baseline/i); assert.deepEqual(h.errors, []);
});
