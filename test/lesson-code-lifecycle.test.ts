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
for (const driver of ["user", "model"] as const) test(`${driver}: a source pass settles only into its Work, stays unknown-authored, and waits for explicit Next after settlement`, async (t) => {
	const e = await learning(t, { driver, editor: true }), { h } = e, b = await sibling(e); await prepare(e, "code"); const note = structuredClone(Object.values(e.work().cards)[0]);
	e.code(); h.write("a.txt", "after\n"); const block = h.block("release"); t.after(block.release);
	h.state.script = [held(), block.step, [{ type: "text", text: "Step 2's notes." }], []]; h.click("Check my changes", true); await block.entered;
	assert.equal(e.step().code!.attempts.at(-1)!.state, "checking"); assert.equal(e.step().code!.attempts.at(-1)!.result!.passed, true); assert.ok(!Object.values(e.record().evidence).some((x) => x.kind === "code")); assert.equal(e.path()!.position, 0);
	block.release(); await until(() => e.step()?.code?.attempts.at(-1)?.state === "passed" && !h.session.isStreaming, "settled pass"); await h.turn();
	assert.equal(e.path()!.position, 0); assert.equal(e.record().history.filter((x) => x.id.endsWith(":next")).length, 0);
	h.key(KEY.esc); h.click("Next step", true); await until(() => e.path()?.position === 1 && !h.session.isStreaming, "explicit Next"); await h.turn();
	assert.equal(e.path()!.steps[0].code!.attempts.at(-1)!.state, "passed");
	const evidence = Object.values(e.record().evidence).find((x) => x.kind === "code")!; assert.equal(evidence.authorship, "unknown"); assert.equal(evidence.assistance, "unknown"); assert.ok(!memoryEvidence(e.work(), e.task).some((x) => x.kind === "code"));
	assert.deepEqual(e.work().cards[note.id].baselines, note.baselines); assert.equal(e.work().cards[note.id].revisions!.at(-1)!.code.text, "after"); assert.deepEqual(h.snapshot().works[b.id], b);
	assert.equal(e.record().history.filter((x) => x.id.endsWith(":next")).length, 1); assert.match(h.state.contracts.at(-1)!, /Write step 2/);
	assert.deepEqual(h.snapshot().works[b.id], b); assert.equal(e.record().completedTasks, undefined); assert.deepEqual(h.errors, []);
});
test("a pass whose source changed before settlement does not finish the step", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e; await prepare(e, "code");
	e.code(); h.write("a.txt", "after\n"); const block = h.block("release"); t.after(block.release); h.state.script = [held(), block.step]; h.click("Check my changes", true); await block.entered;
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
	e.code(); h.state.script = [[...assess(), call("assess-write", "write", { path: "a.txt", content: "no\n" })], []]; h.key("c"); await until(() => e.step().code!.attempts.at(-1)?.state === "passed"); await h.turn(); assert.ok(h.result("assess-write")?.isError);
	assert.equal(h.read("a.txt"), "model artifact\n"); assert.ok(!memoryEvidence(e.work(), e.task).some((x) => x.kind === "code")); assert.deepEqual(h.errors, []);
});
// Which relationship changes make a captured request stale is runtime-lifecycle's job; one stands in for them here.
for (const change of ["source", "guidance", "path", "profile", "cancel", "stop", "disconnect"] as const) test(`a provisional code pass cannot survive ${change} before settlement`, async (t) => {
	const e = await learning(t, { driver: "model", editor: true }), { h } = e, b = await sibling(e); await prepare(e, "code"); const context = e.record().selectedContextId;
	e.code(); h.write("a.txt", "checked\n"); const block = h.block(change === "cancel" ? "abort" : "release"); t.after(block.release); h.state.script = [held(), block.step]; h.key("c"); await block.entered;
	if (change === "source") h.write("a.txt", "changed again\n");
	else if (change === "guidance") await e.save((w) => ({ ...w, cards: updateCard(w.cards, e.step().code!.card, { text: "A new requirement" }) }));
	else if (change === "path") await e.save((w) => planPath(w, e.task, e.path()!.revision, "New future", reasoningFor(w, e.task).map((x) => x.id), [{ title: "New future", expectation: "answer" }]) as WorkView);
	else if (change === "profile") await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, driver: "user" } }));
	else if (change === "cancel") await h.session.abort(); else if (change === "stop") await h.session.prompt("/pair:stop"); else h.disconnect();
	block.release(); await h.turn(); const path = e.record().contexts[context].path!; assert.equal(path.position, 0); assert.notEqual(path.steps[0].code!.attempts.at(-1)!.state, "passed"); assert.ok(!Object.values(e.record().evidence).some((x) => x.kind === "code")); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});
for (const change of ["dirty", "unchanged", "missing-capability"] as const) test(`Check refuses ${change} source without an attempt`, async (t) => {
	const e = await learning(t, { linked: false, editor: true, bufferState: change !== "missing-capability" }), { h } = e; await prepare(e, "code"); if (change !== "unchanged") h.write("a.txt", "saved\n"); if (change === "dirty") h.state.dirty = true;
	e.code(); assert.match(h.text(), /Check my changes/); h.key("c"); await h.turn(); assert.equal(e.step().code!.attempts.length, 0); assert.equal(e.path()!.position, 0); assert.deepEqual(h.errors, []);
});
for (const connection of ["none", "missing capability", "disconnected"] as const) test(`Check explains ${connection} and cannot assess saved files instead`, async (t) => {
	const e = await learning(t, { editor: connection !== "none", bufferState: connection !== "missing capability" }), { h } = e;
	await prepare(e, "code"); h.write("a.txt", "saved application\n"); e.code();
	if (connection === "disconnected") { h.disconnect(); await until(() => h.text().includes("Reconnect to confirm unsaved files"), "disconnected check control"); }
	const text = h.text().replace(/\s+/g, " "); assert.match(text, /Check my changes/);
	assert.match(text, connection === "none" ? /Connect your editor/ : connection === "missing capability" ? /Update the Pair integration/ : /Reconnect to confirm unsaved files/);
	const turns = h.state.contracts.length; h.key("c"); await h.turn();
	assert.equal(h.state.contracts.length, turns); assert.equal(e.step().code!.attempts.length, 0);
	if (connection === "none") {
		await h.say("Check the saved application", assess(true, "no-editor-assessment"));
		assert.equal(h.result("no-editor-assessment")?.isError, true); assert.match(h.result("no-editor-assessment")?.content?.[0]?.text, /Connect your editor/);
	}
	assert.equal(e.step().code!.attempts.length, 0); assert.equal(e.path()!.position, 0); assert.deepEqual(h.errors, []);
});

test("editor waits do not hold the storage queue and recheck changed guidance before starting", async (t) => {
	const e = await learning(t, { linked: false, editor: true }), { h } = e; await prepare(e, "code"); h.write("a.txt", "saved\n"); const entered = deferred(), release = deferred(); t.after(release.resolve); let held = false;
	h.state.bridgeGate = async (method) => { if (method === "buffer_state" && !held) { held = true; entered.resolve(); await release.promise; } }; e.code(); h.key("c"); await entered.promise;
	await e.save((w) => ({ ...w, cards: updateCard(w.cards, e.step().code!.card, { text: "Changed during editor wait" }) })); release.resolve();
	await until(() => h.text().includes("This changed while you were looking at it"), "changed guidance refusal settles before teardown");
	await h.turn(); assert.equal(e.step().code!.attempts.length, 0); assert.deepEqual(h.errors, []);
});
test("guidance for a file the user has yet to create links its code step; files named in a revision count as changed", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e, evidence = await e.reason();
	await e.save((w) => planPath(w, e.task, 0, "Write the new parameter section", [evidence], [{ title: "Write the struct", expectation: "code" }]) as WorkView);
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [{ title: "A struct", body: "A struct describes the container." }]) as WorkView);
	const note = () => Object.values(e.work().cards)[0];
	h.state.script = [[call("template", "read", { path: "a.txt" })],
		[call("guidance", "pair_card", { path: "a.txt", start_line: 1, kind: "guidance", files: ["params.rs"], text: "Use this as a template; write yours in params.rs." })],
		async () => [call("revise", "pair_card", { id: note().id, path: "a.txt", start_line: 1, files: ["editor.rs"], text: "Write yours in params.rs; editor.rs comes later." })],
		async () => [call("link", "pair_lesson", { action: "code", card: note().id, expect: ["Declares struct Params in params.rs."] })]];
	h.key("s"); h.click("Teach step", true); await until(() => !h.session.isStreaming && !!h.result("link")); await h.turn();
	assert.equal(h.result("link")?.isError, false, h.result("link")?.content?.[0]?.text);
	// The step's notes were already saved, so the request finishes it rather than teaching them again.
	assert.match(JSON.stringify(h.session.messages.filter((message) => message.role === "custom")), /Finish step 1[^"]*do not teach them again/);
	// A file named only in a revision gets no baseline, so whatever the user already wrote there still counts as changed.
	assert.equal(note().baselines?.["params.rs"], null); assert.equal(Object.hasOwn(note().baselines!, "editor.rs"), false); assert.ok(note().baselines?.["a.txt"]);
	assert.equal(e.step().code?.card, note().id);
	// Creating the file is the change a check looks for.
	h.write("params.rs", "struct Params;\n"); e.code(); await until(() => /You changed params\.rs/.test(h.text()), "absent file created");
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
	h.key("c"); await until(() => e.step().code!.attempts.at(-1)?.state === "failed", "failed check"); await h.turn();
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
	assert.match(feedback, /Repair the edge/); assert.match(feedback, /reply if you think it is right/); assert.equal(h.text().match(/┆ {1,2}Check my/g)?.length, 1, "the check once in the conversation");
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
	e.code(); h.write("a.txt", "after\n"); h.state.script = [assess(false)]; h.key("c"); await until(() => e.step().code!.attempts.at(-1)?.state === "failed", "failed check"); await h.turn();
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
	h.key("c"); await until(() => e.step()?.code?.attempts.at(-1)?.state === "passed" && !h.session.isStreaming, "settled pass"); await h.turn();
	assert.equal(e.path()!.position, 0); assert.equal(h.result("teach"), undefined);
	h.key(KEY.esc); h.click("Next step", true); await until(() => e.path()!.position === 1 && !!e.step().check, "step 2 written"); await until(() => !h.session.isStreaming, "request ended"); await h.turn();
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
	h.key("c"); await until(() => e.step()?.code?.attempts.at(-1)?.state === "passed" && !h.session.isStreaming, "settled pass"); await h.turn();
	assert.equal(e.path()!.position, 0); assert.match(h.text(), /Check passed/);
	h.key(KEY.esc); h.click("Next step", true); await block.entered;
	try {
		h.key(KEY.esc);
		const text = h.text(); assert.match(text, /Lessons[\s\S]*1\/2 done/); assert.match(text, /1\s+Predict assignment.*Done/); assert.match(text, /2\s+Explain the repair.*Later/); assert.match(text, /0 steps · Not taught yet/);
		h.click("2  Explain the repair"); assert.match(h.text(), /Teach step/); assert.equal(e.path()!.position, 1);
	} finally { block.release(); await until(() => !h.session.isStreaming, "step request ended"); await h.turn(); }
	assert.doesNotMatch(h.text(), /writing…/); assert.deepEqual(h.errors, []);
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
