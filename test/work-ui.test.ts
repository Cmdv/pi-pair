/** Handbacks, native follow-ups and explicit Work-local acceptance. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sliceByColumn, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { call, harness, KEY, textOf } from "./fixtures/shell.ts";

for (const driver of ["model", "user"] as const) test(`${driver} footer uses the saved Work profile and opening stays passive`, async (t) => {
	const h = await harness(t); await h.setSettings({ driver });
	assert.match(h.text(), /Start task/); assert.doesNotMatch(h.text(), /Write first prompt|Talk about this task here|collect on the right/); assert.equal(h.state.contracts.length, 0);
	assert.ok(Object.values(h.record().contexts).every((context) => !context.participates));
	await h.say("Discuss this task without implementation");
	assert.match(h.state.contracts.at(-1)!, new RegExp(`Driving: ${driver === "model" ? "Model drives" : "You drive"}`));
	assert.doesNotMatch(h.text(), /\bContinue\b|\bMore\b|Mark blocker resolved/);
	assert.equal(/Complete task/.test(h.text()), driver === "user");
	for (const width of [38, 42, 64, 80, 130]) for (const rows of [12, 30]) {
		h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	}
	assert.deepEqual(h.errors, []);
});

test("linked Plan browsing is passive and cancelling its first interaction sends no request", async (t) => {
	const h = await harness(t), before = structuredClone(h.plan()), history = h.work().history;
	const conversation = h.session.sessionFile;
	h.key("p"); assert.match(h.text(), /Flow  Plan/); assert.match(h.text(), /Manage Plan/);
	assert.equal(h.session.sessionFile, conversation); assert.match(h.text(), /New task/); assert.match(h.text(), /Send to Plan/);
	h.click(`1  ${before.tasks[0].name}`); assert.match(h.text(), /Questions[─ ]+1 of 1 answered/);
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
		await gate.entered; assert.match(h.text(), /1 First/); assert.match(h.text(), /Manage Work/); assert.doesNotMatch(h.text(), /Complete task/);
		const requests = h.state.contracts.length; h.key("c"); h.key("n");
		assert.ok(!h.record().completedTasks?.includes("1")); assert.equal(h.state.contracts.length, requests, "busy shortcuts cannot complete or continue the task");
	}
	finally { gate.release(); await running; await h.turn(); }
	assert.match(h.text(), /Complete task/); assert.doesNotMatch(h.text(), /Review changes|View changes/);
	assert.match(h.text(), /Review[\s\S]*Changes →[\s\S]*Checks[\s\S]*Commit message/);
	assert.match(h.text(), /I’ve finished the work on this task\./);
	assert.doesNotMatch(h.text(), /╌╌ Next/);
	assert.match(textOf(h.result("ready")), /^Commit message:\n/);
	assert.doesNotMatch(h.text(), /Task implementation|Awaiting your acceptance/);
	assert.doesNotMatch(h.text(), /Check progress/);
	assert.match(h.text(), /▸ Finished the change\./);
	assert.match(h.text(), /○ a.txt\s+\+1 −1/, "compact file rows include their recorded line delta");
	const changes = h.draw().map((line) => stripTerminalSequences(line).split("┆").at(-1)).join("\n");
	assert.equal(changes.match(/\ba\.txt\b/g)?.length, 1, "the compact Changes list does not repeat the selected filename");
	assert.doesNotMatch(changes, /The requested change|Enter opens diff/);
	assert.equal(h.state.views.filter(([method]) => method === "diff").length, 0, "passive presentation opens no editor preview");
	const requests = h.state.contracts.length;
	await h.pick("○ a.txt"); assert.equal(h.state.views.filter(([method]) => method === "diff").length, 0, "selection leaves the diff hidden");
	h.key(KEY.enter); await h.turn(); assert.equal(h.state.views.filter(([method]) => method === "diff").at(-1)![1].focus, undefined, "showing a diff keeps focus in Pair for r / Enter");
	const previewEvents = () => h.state.views.filter(([method]) => method === "diff" || method === "diff_close").length, opened = previewEvents();
	h.key(KEY.enter); await h.turn(); assert.equal(previewEvents(), opened, "Enter on the open diff neither closes nor reopens it");
	h.key(KEY.esc); await h.turn(); assert.equal(h.state.views.at(-1)![0], "diff_close");
	await h.pick("▸ Finished"); assert.match(h.text(), /▾ Finished the change\./);
	assert.match(h.text(), /○ a.txt/, "the heading toggles only its description, never its files");
	h.text(); await h.turn(); assert.match(h.text(), /▾ Finished the change\./, "repainting keeps the chosen description state");
	assert.doesNotMatch(h.text(), /< Older|Newer >/, "one handback needs no switcher");
	h.click("○ a.txt"); h.key("n"); assert.match(h.text(), /✓ a.txt/);
	h.key(KEY.esc); await h.turn();
	await h.say("Follow up without accepting"); assert.equal(h.state.contracts.length, requests + 1);
	assert.ok(!h.record().completedTasks?.includes("1"), "a native follow-up is not acceptance");
	await h.say("Make a second handback", [call("read-second", "read", { path: "a.txt" })],
		[call("write-second", "write", { path: "a.txt", content: "second handback\n" })],
		[call("ready-second", "pair_report", { status: "implemented", summary: "Second change.\nA fuller description that stays available without hiding the file list.", checks: "No checks needed", commitMessage: "feat: second change", changes: [{ path: "a.txt", why: "Second change" }] })]);
	await h.changes(); h.key(">"); h.click("○ a.txt"); assert.match(h.text(), /Changes/); assert.match(h.text(), /▸ Second change\./); assert.doesNotMatch(h.text(), /▾ Finished the change\./); assert.match(h.text(), /< Older.*2\/2.*Newer >/);
	assert.match(h.text(), /▌ ○ a.txt/, "Right enters the current handback's file list"); assert.doesNotMatch(h.text(), /Tab.*details|Tab.*handback/);
	const navigationRequests = h.state.contracts.length;
	const panel = () => {
		const rows = h.draw(), left = rows.map(stripTerminalSequences).find((line) => line.includes("Changes"))!.indexOf("Changes");
		return rows.map((line) => stripTerminalSequences(sliceByColumn(line, left, 130))).join("\n");
	};
	assert.doesNotMatch(panel(), /A fuller description/);
	h.key(KEY.tab); assert.match(h.text(), /▾ Second change\./); assert.match(h.text(), /▌ ○ a.txt/, "Tab from a file preserves its selection");
	assert.match(panel(), /A fuller description/); assert.match(panel(), /○ a.txt/, "Tab expands the description without hiding files");
	h.key(KEY.tab); await h.turn(); assert.match(h.text(), /▸ Second change\./);
	assert.doesNotMatch(panel(), /A fuller description/); assert.match(h.text(), /▌ ○ a.txt/, "Tab collapses only the description");
	h.key(KEY.up); h.key(KEY.tab); assert.match(h.text(), /▌ ▾ Second change\./, "Tab also works on the title itself");
	h.key(KEY.tab); h.key(KEY.down);
	h.key("v"); assert.match(panel(), /second handback/);
	h.key(KEY.tab); assert.match(panel(), /A fuller description/); assert.match(panel(), /second handback/, "Tab in the local reader retains the open diff");
	h.key(KEY.tab); assert.doesNotMatch(panel(), /A fuller description/);
	h.key(KEY.enter); assert.match(panel(), /second handback/, "Enter never hides the local reader");
	h.key(KEY.esc); await h.turn(); assert.match(h.text(), /▌ ○ a.txt/);
	h.key("<"); await h.turn(); assert.match(h.text(), /✓ a.txt/);
	h.key("<"); assert.match(h.text(), /▸ Finished the change\./); assert.doesNotMatch(h.text(), /▸ Second change\./, "the oldest handback does not wrap");
	for (const width of [38, 80, 130]) for (const rows of [12, 30]) {
		h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	}
	h.resize(48); h.draw(130); await h.pick("Newer >"); h.key(">"); assert.match(h.text(), /▸ Second change\./); await h.pick("< Older");
	assert.equal(h.state.contracts.length, navigationRequests, "handback navigation never starts a model request");
	assert.match(h.text(), /✓ a.txt/, "earlier marks survive reopening");
	h.click("✓ a.txt"); h.key("v"); assert.match(h.text(), /finished change/); assert.doesNotMatch(h.text(), /\+second handback/); h.key(KEY.esc); h.key(KEY.esc); await h.turn();
	assert.equal(h.snapshot().reviews?.[h.workId].length, 2);
	h.write("a.txt", "my later edits\n");
	const beforeRestore = h.state.contracts.length;
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	await h.changes(); assert.match(h.text(), /▸ Second change\./); h.click("○ a.txt"); assert.match(h.text(), /○ a.txt/);
	assert.doesNotMatch(h.text(), /No snapshot was saved|coverage is unknown/);
	h.key(KEY.enter); await h.turn();
	const restoredDiff = () => h.state.views.filter(([method]) => method === "diff").at(-1)![1];
	assert.equal(restoredDiff().files[0].before, "finished change\n"); assert.equal(restoredDiff().files[0].after, "second handback\n"); assert.equal(restoredDiff().files[0].changedSince, true);
	h.key("<"); await h.turn(); assert.match(h.text(), /▸ Finished the change\./); h.click("○ a.txt"); h.key(KEY.enter); await h.turn();
	assert.equal(restoredDiff().files[0].before, "before\n"); assert.equal(restoredDiff().files[0].after, "finished change\n");
	h.key("v"); assert.match(h.text(), /finished change/); assert.doesNotMatch(h.text(), /\+my later edits/);
	h.key(KEY.esc); h.key(KEY.esc); await h.turn();
	assert.equal(h.state.contracts.length, beforeRestore, "restoring review evidence never starts a request");
	assert.equal(h.read("a.txt"), "my later edits\n"); assert.ok(h.notices.every((notice) => !notice.includes("only in this session")));
	const beforeFollowup = h.state.contracts.length;
	await h.say("Follow up on the saved changes"); assert.equal(h.state.contracts.length, beforeFollowup + 1);
	await h.changes(); h.key(">"); await h.turn(); assert.match(h.text(), /▸ Second change\./); assert.match(h.text(), /○ a.txt/, "continuing does not mark or accept anything"); h.key(KEY.esc); await h.turn();
	await h.say("Continue but hit a blocker", [call("blocked", "pair_report", { status: "blocked", summary: "Need a decision", checks: "Waiting for a decision" })]);
	assert.match(h.text(), /Blocked/); assert.match(h.text(), /Complete task/);
	await h.changes(); h.key(">"); assert.match(h.text(), /▸ Need a decision/); assert.match(h.text(), /No file changes were recorded/); h.key(KEY.esc); await h.turn();
	assert.ok(!h.record().completedTasks?.includes("1")); assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false); assert.deepEqual(h.errors, []);
});

test("blocked reports warn inline until a native follow-up, survive reload, and can warn again", async (t) => {
	const h = await harness(t), warning = /! Blocked report\./;
	const report = { status: "blocked", summary: "Need a project decision", checks: "Waiting for your decision" };
	await h.say("Report the obstacle", [call("blocked-first", "pair_report", report)]);
	assert.match(h.text(), warning); assert.doesNotMatch(h.text(), /Mark blocker resolved/);
	assert.equal(h.result("blocked-first").isError, false);
	const saved = structuredClone(h.work().history!.find((entry) => entry.report)!);
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	assert.match(h.text(), warning);
	const gate = h.block("release"), followup = h.say("Here is the missing decision", gate.step);
	try { await gate.entered; assert.doesNotMatch(h.text(), warning); }
	finally { gate.release(); await followup; await h.turn(); }
	assert.deepEqual(h.work().history!.find((entry) => entry.id === saved.id), saved, "a follow-up does not rewrite or resolve the report");
	assert.ok(!h.record().completedTasks?.includes("1")); assert.equal(h.record().status, "open");
	assert.ok(h.work().history!.every((entry) => !entry.id.startsWith("block-resolved:")), "no synthetic acknowledgement is created");
	await h.say("A different obstacle remains", [call("blocked-again", "pair_report", { ...report, summary: "Another decision is needed" })]);
	assert.match(h.text(), warning); assert.equal(h.work().history!.filter((entry) => entry.report?.status === "blocked").length, 2);
	assert.deepEqual(h.errors, []);
});

test("follow-up questions do not accept the task; the user's action does not finish Work or close Plan", async (t) => {
	const h = await harness(t), report = { status: "implemented", summary: "Finished.", checks: "No checks needed", commitMessage: "fix: preserve explicit acceptance", changes: [] };
	await h.say("Finish this task", [call("ready", "pair_report", report)]);
	assert.deepEqual(h.work().history!.find((entry) => entry.report)?.report, report);
	for (const question of ["Is the task complete?", "Give me a commit message"]) {
		await h.say(question, [{ type: "text", text: "Review and accept the implementation." }]);
		assert.equal(h.work().progress["1"].outcome, undefined); assert.match(h.text(), /Complete task/); assert.ok(!h.record().completedTasks?.includes("1"));
	}
	await h.changes(); assert.match(h.text(), /No file changes were recorded/); h.key(KEY.esc); await h.turn();
	const requests = h.state.contracts.length; await h.say("Follow up on the empty handback"); assert.equal(h.state.contracts.length, requests + 1, "a native follow-up needs no review gate");
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	assert.match(h.text(), /Changes/); assert.doesNotMatch(h.text(), /Check progress|Review changes|View changes/);
	await h.changes(); assert.match(h.text(), /No file changes were recorded/); h.key(KEY.esc); await h.turn();
	const known = h.state.contracts.length; await h.say("Follow up after reloading"); assert.equal(h.state.contracts.length, known + 1, "saved empty handbacks do not gate follow-ups");
	await h.pick("Complete task", true); assert.ok(h.record().completedTasks?.includes("1")); assert.ok(!h.record().completedTasks?.includes("2"));
	assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false); assert.deepEqual(h.errors, []);
});

test("two Works complete independently; revised Plan definitions do not undo completion and a finished Plan permits Reopen task", async (t) => {
	const h = await harness(t), sibling = (await h.edit((s) => s.createWork({ title: "Independent B", plan: { planId: h.planId, revision: h.plan().revision } }))).value;
	const plan = structuredClone(h.plan()), other = structuredClone(h.snapshot().works[sibling.id]);
	await h.say("Deliver task one", [call("local-ready", "pair_report", { status: "implemented", summary: "Ready", checks: "Fixture", commitMessage: "fix: local delivery" })]);
	await h.pick("Complete task", true);
	assert.deepEqual(h.record().completedTasks, ["1"]); assert.deepEqual(h.plan(), plan); assert.deepEqual(h.snapshot().works[sibling.id], other);
	assert.match(h.draw().map((line) => stripTerminalSequences(line).split("┆")[0]).join("\n"), /First\s+Done/);
	await h.edit((s) => s.editPlan({ planId: h.planId, revision: h.plan().revision }, { tasks: h.plan().tasks.map((task) => task.id === "1" ? { ...task, text: "Revised definition" } : task) }));
	assert.deepEqual(h.record().completedTasks, ["1"]); assert.match(h.draw().map((line) => stripTerminalSequences(line).split("┆")[0]).join("\n"), /First\s+Done/);
	await h.command(`/pair:start --session ${JSON.stringify({ id: sibling.id })}`); h.key("w");
	assert.doesNotMatch(h.draw().map((line) => stripTerminalSequences(line).split("┆")[0]).join("\n"), /Done/, "the sibling's own tasks stay open"); await h.pick("1  First"); assert.match(h.text(180), /Accept its outline and brief/);
	await h.command(`/pair:start --session ${JSON.stringify({ id: h.workId })}`); h.key("w"); await h.pick("1  First");
	await h.edit((s) => s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true)); const closed = structuredClone(h.plan());
	assert.match(h.text(), /Continue task/); await h.pick("Continue task", true);
	assert.equal(h.record().completedTasks, undefined); assert.deepEqual(h.plan(), closed); assert.deepEqual(h.snapshot().works[sibling.id], other);
	assert.deepEqual(h.errors, []);
});

for (const kind of ["outlined", "linked"] as const) test(`${kind} Work offers page-bar Finish only after its last task and Reopen keeps completion`, async (t) => {
	const h = await harness(t);
	const id = kind === "linked" ? h.workId : await h.edit(async (s) => {
		const profile = h.record().profile, work = (await s.createWork({ title: "Outlined delivery", profile: { ...profile, learning: { ...profile.learning, enabled: true } } })).value;
		await s.draftRoute(work.id, { basis: "Two small build tasks", goals: [], targets: [], tasks: ["One", "Two"].map((name, i) => ({ taskId: String(i + 1), name, text: `Deliver ${name}`, focus: "build" as const, targets: [] })) });
		await s.settleRoute({ workId: work.id, revision: s.inspect()!.works[work.id].revision }, { status: "accepted", focus: { "1": "build", "2": "build" } });
		await s.updateWork({ workId: work.id, revision: s.inspect()!.works[work.id].revision }, { profile }); return work.id;
	});
	if (kind === "outlined") { await h.command(`/pair:start --session ${JSON.stringify({ id })}`); h.key("w"); }
	const record = () => h.snapshot().works[id], footer = () => stripTerminalSequences(h.draw().at(-1)!);
	for (const [i, name] of (kind === "linked" ? ["First", "Second"] : ["One", "Two"]).entries()) {
		if (i || kind === "outlined") await h.pick(`${i + 1}  ${name}`);
		assert.doesNotMatch(footer(), /Finish Work/);
		await h.say(`Deliver ${name}`, [call(`handback-${i}`, "pair_report", { status: "implemented", summary: `${name} is ready.`, checks: "Fixture check only", commitMessage: `feat: deliver ${name}` })]);
		assert.doesNotMatch(h.text(), /╌╌ Next/); assert.match(footer(), /Complete task/);
		await h.say("Please explain the change", [{ type: "text", text: "A follow-up does not accept the task." }]);
		assert.match(footer(), /Complete task/); h.key("c"); await h.turn();
		assert.equal(record().status, "open"); assert.deepEqual(record().completedTasks, Array.from({ length: i + 1 }, (_, index) => String(index + 1)));
		assert.equal(/Finish Work/.test(footer()), i === 1);
		if (i === 1) assert.match(h.draw().map((line) => stripTerminalSequences(line).split("┆")[1] ?? "").join(" ").replace(/\s+/g, " "), /Choose Finish Work/);
	}
	const turns = h.state.contracts.length; h.key("f"); await h.turn();
	assert.equal(record().status, "finished"); assert.doesNotMatch(h.text(), /Finish anyway|Finish the work from Manage Work/);
	if (kind === "linked") { assert.match(h.text(), /Finish anything else/); h.key(KEY.esc); }
	h.key("m"); h.key(KEY.right); h.key(KEY.enter); await h.turn();
	assert.equal(record().status, "open"); assert.deepEqual(record().completedTasks, ["1", "2"]);
	assert.match(footer(), /Finish Work/); assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.errors, []);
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
	assert.match(h.text(), /I couldn’t finish this task\./); assert.doesNotMatch(h.text(), /Complete task|Commit message|╌╌ Next/);
	assert.equal(textOf(h.result("incomplete")), "Work is blocked.");
	assert.deepEqual(h.work().history!.find((entry) => entry.report)?.report?.nextSteps, nextSteps);
	const chatText = () => h.draw().map((line) => { const parts = stripTerminalSequences(line).split("┆"); return parts.length > 1 ? parts[1] : parts[0]; }).join(" ").replace(/\s+/g, " ");
	for (const line of nextSteps) assert.ok(chatText().includes(line), h.text());
	assert.ok(h.work().history!.every((entry) => entry.who !== "You" || !nextSteps.some((line) => entry.text?.includes(line))), "guidance is a system note, not a user bubble");
	await h.say("Finish after the decision", [call("complete", "pair_report", { status: "implemented", summary: "Finished", checks: "No checks needed", commitMessage: "  fix: finish the task\n\nKeep explicit acceptance.\n" })]);
	assert.equal(h.result("complete").isError, false); assert.equal(h.result("complete").details.report.commitMessage, "fix: finish the task\n\nKeep explicit acceptance.");
	assert.match(textOf(h.result("complete")), /^Commit message:\nfix: finish the task/);
	assert.match(h.text(), /I’ve finished the work on this task\./);
	assert.match(h.text(), /Complete task/); assert.ok(!h.record().completedTasks?.includes("1"));
	for (const line of nextSteps) assert.ok(!chatText().includes(line), "the next prompt supersedes blocked suggestions too");
	assert.deepEqual(h.errors, []);
});
