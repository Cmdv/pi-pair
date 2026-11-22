/** Fresh Work footer, independent profile and explicit handback acceptance. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { sliceByColumn, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { call, harness, KEY, textOf } from "./fixtures/shell.ts";

for (const driver of ["model", "user"] as const) test(`${driver} footer uses the saved Work profile and opening stays passive`, async (t) => {
	const h = await harness(t); await h.setSettings({ driver });
	assert.match(h.text(), /Start task/); assert.doesNotMatch(h.text(), /Write first prompt|Talk about this task here|collect on the right/); assert.equal(h.state.contracts.length, 0);
	assert.ok(Object.values(h.record().contexts).every((context) => !context.participates));
	await h.say("Discuss this task without implementation");
	assert.match(h.state.contracts.at(-1)!, new RegExp(`Driving: ${driver === "model" ? "Model drives" : "You drive"}`));
	assert.match(h.text(), /Continue/);
	assert.equal(/Complete task/.test(h.text()), driver === "user");
	for (const width of [38, 42, 64, 80, 130]) for (const rows of [12, 30]) {
		h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	}
	assert.deepEqual(h.errors, []);
});

test("linked Plan browsing is passive and cancelling its first interaction sends no request", async (t) => {
	const h = await harness(t), before = structuredClone(h.plan()), history = h.work().history;
	h.click("View plan"); assert.match(h.text(), /Preview · Pi session unchanged/); assert.match(h.text(), /Back/);
	assert.match(h.text(), /Add task/); assert.doesNotMatch(h.text(), /Send to Plan/);
	h.click(`1  ${before.tasks[0].name}`); assert.match(h.text(), /Review saved answers/);
	assert.doesNotMatch(h.text(), /Send to Task|Approve task|Answer questions/);
	const delivered = h.state.contracts.length;
	await h.say("A normal Chat question", [{ type: "text", text: "A normal Chat answer" }]);
	assert.match(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, delivered);
	await h.pick("Cancel"); assert.equal(h.state.editorText, "A normal Chat question");
	assert.equal(h.state.seen.length, 0);
	assert.deepEqual(h.plan(), before); assert.deepEqual(h.work().history, history); assert.deepEqual(h.errors, []);
});

test("model handback keeps acceptance available after a blocker but not during execution", async (t) => {
	const h = await harness(t, { editor: true }), gate = h.block("release", [call("write", "write", { path: "a.txt", content: "finished change\n" })]);
	h.state.script = [[call("read", "read", { path: "a.txt" })], gate.step, [call("ready", "pair_report", { status: "implemented", summary: "Finished the change.", checks: "No checks needed", commitMessage: "feat: finish the change", changes: [{ path: "a.txt", why: "The requested change" }] })]];
	const running = h.session.prompt("Make a change");
	try {
		await gate.entered; assert.match(h.text(), /Choose task.*View plan/);
		const requests = h.state.contracts.length; h.key("c"); h.key("n");
		assert.ok(!h.plan().tasks[0].done); assert.equal(h.state.contracts.length, requests, "busy shortcuts cannot complete or continue the task");
	}
	finally { gate.release(); await running; await h.turn(); }
	assert.match(h.text(), /Continue.*Complete task/); assert.doesNotMatch(h.text(), /Review changes|View changes/);
	assert.match(h.text(), /Summary[\s\S]*Commit message/);
	assert.doesNotMatch(h.text(), /Ready for your review\./);
	assert.match(textOf(h.result("ready")), /^Commit message:\n/);
	assert.doesNotMatch(h.text(), /Task implementation|Awaiting your acceptance/);
	assert.doesNotMatch(h.text(), /Check progress/);
	assert.match(h.text(), /▸ Finished the change\./);
	assert.match(h.text(), /○ a.txt\s+Needs review/, "files stay visible with the description collapsed to one line");
	assert.equal(h.state.views.filter(([method]) => method === "diff").length, 0, "passive presentation opens no editor preview");
	const requests = h.state.contracts.length;
	await h.pick("○ a.txt"); assert.equal(h.state.views.filter(([method]) => method === "diff").length, 0, "selection leaves the diff hidden");
	h.key(KEY.enter); await h.turn(); assert.equal(h.state.views.filter(([method]) => method === "diff").at(-1)![1].focus, undefined, "showing a diff keeps focus in Pair for r / Enter");
	const previewEvents = () => h.state.views.filter(([method]) => method === "diff" || method === "diff_close").length, opened = previewEvents();
	h.key(KEY.enter); await h.turn(); assert.equal(previewEvents(), opened, "Enter on the open diff neither closes nor reopens it");
	h.key(KEY.esc); await h.turn(); assert.equal(h.state.views.at(-1)![0], "diff_close");
	await h.pick("▸ Finished"); assert.match(h.text(), /▾ Finished the change\./);
	assert.match(h.text(), /○ a.txt\s+Needs review/, "the heading toggles only its description, never its files");
	h.text(); await h.turn(); assert.match(h.text(), /▾ Finished the change\./, "repainting keeps the chosen description state");
	await h.pick("Continue", true); assert.match(h.text(), /Continue without reviewing\?/); assert.match(h.text(), /1 file is not marked reviewed/);
	await h.pick("Cancel"); assert.equal(h.state.contracts.length, requests);
	await h.pick("Continue", true); await h.pick("Review changes"); assert.match(h.text(), /▾ Finished the change\./); assert.match(h.text(), /Needs review/);
	assert.doesNotMatch(h.text(), /← Older|Newer →/, "one handback needs no switcher");
	h.key(KEY.esc); await h.turn(); await h.pick("Continue", true); assert.match(h.text(), /Continue without reviewing\?/, "opening a file does not mark it reviewed");
	await h.pick("Review changes"); h.key("m"); h.key(KEY.esc); await h.turn();
	await h.pick("Continue", true); assert.equal(h.state.contracts.length, requests + 1); assert.doesNotMatch(h.text(), /Continue without reviewing\?/);
	await h.say("Make a second handback", [call("read-second", "read", { path: "a.txt" })],
		[call("write-second", "write", { path: "a.txt", content: "second handback\n" })],
		[call("ready-second", "pair_report", { status: "implemented", summary: "Second change.\nA fuller description that stays available without hiding the file list.", checks: "No checks needed", commitMessage: "feat: second change", changes: [{ path: "a.txt", why: "Second change" }] })]);
	await h.changes(); assert.match(h.text(), /Changes/); assert.match(h.text(), /▸ Second change\./); assert.doesNotMatch(h.text(), /▾ Finished the change\./); assert.match(h.text(), /< Older.*2\/2.*Newer >/);
	assert.match(h.text(), /▌ ○ a.txt/, "Right enters the current handback's file list"); assert.doesNotMatch(h.text(), /Tab.*details|Tab.*handback/);
	const navigationRequests = h.state.contracts.length;
	const panel = () => {
		const rows = h.draw(), left = rows.map(stripTerminalSequences).find((line) => line.includes("Changes"))!.indexOf("Changes");
		return rows.map((line) => stripTerminalSequences(sliceByColumn(line, left, 130))).join("\n");
	};
	assert.doesNotMatch(panel(), /A fuller description/);
	h.key(KEY.tab); assert.match(h.text(), /▾ Second change\./); assert.match(h.text(), /▌ ○ a.txt/, "Tab from a file preserves its selection");
	assert.match(panel(), /A fuller description/); assert.match(panel(), /○ a.txt\s+Needs review/, "Tab expands the description without hiding files");
	h.key(KEY.tab); await h.turn(); assert.match(h.text(), /▸ Second change\./);
	assert.doesNotMatch(panel(), /A fuller description/); assert.match(h.text(), /▌ ○ a.txt\s+Needs review/, "Tab collapses only the description");
	h.key(KEY.up); h.key(KEY.tab); assert.match(h.text(), /▌ ▾ Second change\./, "Tab also works on the title itself");
	h.key(KEY.tab); h.key(KEY.down);
	h.key("v"); assert.match(panel(), /second handback/);
	h.key(KEY.tab); assert.match(panel(), /A fuller description/); assert.match(panel(), /second handback/, "Tab in the local reader retains the open diff");
	h.key(KEY.tab); assert.doesNotMatch(panel(), /A fuller description/);
	h.key(KEY.enter); assert.match(panel(), /second handback/, "Enter never hides the local reader");
	h.key(KEY.esc); await h.turn(); assert.match(h.text(), /▌ ○ a.txt/);
	h.key("<"); await h.turn(); assert.match(h.text(), /▌ ✓ a.txt/); assert.match(h.text(), /Reviewed/);
	h.key("<"); assert.match(h.text(), /▸ Finished the change\./); assert.doesNotMatch(h.text(), /▸ Second change\./, "the oldest handback does not wrap");
	for (const width of [38, 80, 130]) for (const rows of [12, 30]) {
		h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	}
	h.resize(48); h.draw(130); await h.pick("Newer >"); h.key(">"); assert.match(h.text(), /▸ Second change\./); await h.pick("< Older");
	assert.equal(h.state.contracts.length, navigationRequests, "handback navigation never starts a model request");
	assert.match(h.text(), /▌ ✓ a.txt/, "earlier marks survive reopening");
	h.key("v"); assert.match(h.text(), /finished change/); assert.doesNotMatch(h.text(), /\+second handback/); h.key(KEY.esc); h.key(KEY.esc); await h.turn();
	assert.equal(h.snapshot().reviews?.[h.workId].length, 2);
	h.write("a.txt", "my later edits\n");
	const beforeRestore = h.state.contracts.length;
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	await h.changes(); assert.match(h.text(), /▸ Second change\./); assert.match(h.text(), /Needs review/);
	assert.doesNotMatch(h.text(), /No snapshot was saved|coverage is unknown/);
	h.key(KEY.enter); await h.turn();
	const restoredDiff = () => h.state.views.filter(([method]) => method === "diff").at(-1)![1];
	assert.equal(restoredDiff().files[0].before, "finished change\n"); assert.equal(restoredDiff().files[0].after, "second handback\n"); assert.equal(restoredDiff().files[0].changedSince, true);
	h.key("<"); await h.turn(); assert.match(h.text(), /▸ Finished the change\./); h.key(KEY.enter); await h.turn();
	assert.equal(restoredDiff().files[0].before, "before\n"); assert.equal(restoredDiff().files[0].after, "finished change\n");
	h.key("v"); assert.match(h.text(), /finished change/); assert.doesNotMatch(h.text(), /\+my later edits/);
	h.key(KEY.esc); h.key(KEY.esc); await h.turn();
	assert.equal(h.state.contracts.length, beforeRestore, "restoring review evidence never starts a request");
	assert.equal(h.read("a.txt"), "my later edits\n"); assert.ok(h.notices.every((notice) => !notice.includes("only in this session")));
	const beforeOverride = h.state.contracts.length;
	await h.pick("Continue", true); assert.match(h.text(), /1 file is not marked reviewed/); await h.pick("Continue anyway");
	assert.equal(h.state.contracts.length, beforeOverride + 1);
	await h.changes(); h.key(">"); await h.turn(); assert.match(h.text(), /▸ Second change\./); assert.match(h.text(), /Needs review/, "override does not mark or accept anything"); h.key(KEY.esc); await h.turn();
	await h.pick("Continue", true); assert.match(h.text(), /Continue without reviewing\?/);
	await h.say("Continue but hit a blocker", [call("blocked", "pair_report", { status: "blocked", summary: "Need a decision", checks: "Waiting for a decision" })]);
	const afterBlock = h.state.contracts.length; await h.pick("Continue anyway");
	assert.equal(h.state.contracts.length, afterBlock, "an old warning cannot authorize continuing a newer handback");
	assert.match(h.text(), /The Work changed/); h.key(KEY.esc); await h.turn();
	assert.match(h.text(), /Blocked/); assert.match(h.text(), /Complete task/);
	await h.changes(); assert.match(h.text(), /▸ Need a decision/); assert.match(h.text(), /No file changes were recorded/); h.key(KEY.esc); await h.turn();
	assert.ok(!h.plan().tasks[0].done); assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false); assert.deepEqual(h.errors, []);
});

test("follow-up questions do not accept the task; the user's action does not finish Work or close Plan", async (t) => {
	const h = await harness(t), report = { status: "implemented", summary: "Finished.", checks: "No checks needed", commitMessage: "fix: preserve explicit acceptance", changes: [] };
	await h.say("Finish this task", [call("ready", "pair_report", report)]);
	assert.deepEqual(h.work().history!.find((entry) => entry.report)?.report, report);
	for (const question of ["Is the task complete?", "Give me a commit message"]) {
		await h.say(question, [{ type: "text", text: "Review and accept the implementation." }]);
		assert.equal(h.work().progress["1"].outcome, undefined); assert.match(h.text(), /Complete task/); assert.ok(!h.plan().tasks[0].done);
	}
	await h.changes(); assert.match(h.text(), /No file changes were recorded/); h.key(KEY.esc); await h.turn();
	const requests = h.state.contracts.length; await h.pick("Continue", true); assert.equal(h.state.contracts.length, requests + 1, "a known empty handback needs no warning");
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	assert.match(h.text(), /Changes/); assert.doesNotMatch(h.text(), /Check progress|Review changes|View changes/);
	await h.changes(); assert.match(h.text(), /No file changes were recorded/); h.key(KEY.esc); await h.turn();
	const known = h.state.contracts.length; await h.pick("Continue", true); assert.equal(h.state.contracts.length, known + 1, "saved empty handbacks retain known coverage");
	// A report without saved snapshots must not gain an invented baseline.
	const db = new DatabaseSync(join(h.agentDir, "pi-pair/workspace.sqlite"));
	try { db.exec("BEGIN IMMEDIATE; DELETE FROM reviews; DELETE FROM collection_sections WHERE kind = 'reviews'; UPDATE workspace SET revision = revision + 1; COMMIT"); }
	finally { db.close(); }
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	await h.changes(); assert.match(h.text(), /No snapshots were saved/); h.key(KEY.esc); await h.turn();
	const restored = h.state.contracts.length; await h.pick("Continue", true); assert.match(h.text(), /coverage is unknown/); await h.pick("Cancel"); assert.equal(h.state.contracts.length, restored);
	await h.pick("Complete task", true); assert.equal(h.plan().tasks[0].done, true); assert.ok(!h.plan().tasks[1].done);
	assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false); assert.deepEqual(h.errors, []);
});

test("new completed reports require commit text and incomplete reports cannot offer it", async (t) => {
	const h = await harness(t);
	for (const [id, params, error] of [
		["missing", { status: "implemented" }, /requires a nonblank commitMessage/],
		["blank", { status: "implemented", commitMessage: "   " }, /requires a nonblank commitMessage/],
		["blocked-commit", { status: "blocked", commitMessage: "fix: not complete" }, /incomplete report cannot include/],
	] as const) {
		await h.say("Report this request", [call(id, "pair_report", { ...params, summary: "Not saved", checks: "No checks run" })]);
		assert.equal(h.result(id).isError, true); assert.match(JSON.stringify(h.result(id).content), error);
		assert.ok(h.work().history!.every((entry) => !entry.report)); assert.doesNotMatch(h.text(), /Complete task/);
	}
	for (const [i, nextSteps] of [[], ["   "], ["one", "two", "three", "four"], ["x".repeat(301)]].entries()) {
		await h.say("Reject malformed guidance", [call(`invalid-next-${i}`, "pair_report", { status: "blocked", summary: "Not saved", checks: "No checks run", nextSteps })]);
		assert.equal(h.result(`invalid-next-${i}`).isError, true); assert.ok(h.work().history!.every((entry) => !entry.report));
	}
	const nextSteps = ["Check the local editor connection.", "If unavailable, reconnect it."];
	await h.say("Report a block", [call("incomplete", "pair_report", { status: "blocked", summary: "Editor connection unavailable", checks: "No checks run", nextSteps })]);
	assert.match(h.text(), /Work is blocked\./); assert.doesNotMatch(h.text(), /Complete task|Commit message/);
	assert.equal(textOf(h.result("incomplete")), "Work is blocked.");
	assert.deepEqual(h.work().history!.find((entry) => entry.report)?.report?.nextSteps, nextSteps);
	for (const line of nextSteps) assert.ok(h.text().includes(line), h.text());
	await h.say("Finish after the decision", [call("complete", "pair_report", { status: "implemented", summary: "Finished", checks: "No checks needed", commitMessage: "  fix: finish the task\n\nKeep explicit acceptance.\n" })]);
	assert.equal(h.result("complete").isError, false); assert.equal(h.result("complete").details.report.commitMessage, "fix: finish the task\n\nKeep explicit acceptance.");
	assert.match(textOf(h.result("complete")), /^Commit message:\nfix: finish the task/);
	assert.doesNotMatch(h.text(), /Ready for your review\./);
	assert.match(h.text(), /Complete task/); assert.ok(!h.plan().tasks[0].done);
	for (const line of nextSteps) assert.ok(!h.text().includes(line), "the next prompt supersedes blocked suggestions too");
	assert.deepEqual(h.errors, []);
});
