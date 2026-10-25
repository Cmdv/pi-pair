import assert from "node:assert/strict";
import { test } from "node:test";
import { Type } from "typebox";
import { parsePlan } from "../src/tasks.ts";
import { addTasks, completeTask, newPlan, setArchived, viewOf, writeTask } from "../src/core/plan.ts";
import { readPlan, writePlan } from "../src/core/plan-store.ts";
import { emptyWork, readWork, writeWork } from "../src/core/work.ts";
import { workFile } from "../src/core/plan-store.ts";
import { join } from "node:path";
import { call, harness } from "./fixtures/shell.ts";
import { OPTIONS, TOGGLE } from "../src/menu.ts";
import { defaultSettings } from "../src/core/settings.ts";
import { sha256 } from "../src/core/hash.ts";

/** Options' row back to the current plan's page. */
const HERE = /^(Plan|Work) — flow$/;

test("the model drives an approved task: edits land, the report hands back, and the run's progress is recorded without touching the plan", async (t) => {
	const h = await harness(t);
	const revision = h.revision();
	await h.say("Build it.", [call("make", "write", { path: "new.txt", content: "hello\n" })],
		[call("report", "pair_report", { status: "implemented", summary: "Made new.txt.", checks: "Not run: no runner.", changes: [{ path: "new.txt", why: "The new file." }] }),
			call("late", "write", { path: "late.txt", content: "too late" })]);
	assert.equal(h.read("new.txt"), "hello\n");
	assert.equal(h.result("late").isError, true); // Handing back ends writes, even later in the same batch.
	assert.throws(() => h.read("late.txt"));
	assert.deepEqual(h.progress(), { started: true, outcome: "ready" });
	assert.equal(h.revision(), revision); // Progress is not a plan change.
	assert.ok(h.notices.some((notice) => /Task 1 is handed back for review\. Made new\.txt/.test(notice)));
	assert.match(h.statuses.at(-1) ?? "", /Task 1 · Ready for review/);
	assert.match(h.state.contracts[0], /^Pair request 1: The model writes the code/);
});

test("a refused call is only that call: the request goes on, and nothing is left blocked for the next one", async (t) => {
	const h = await harness(t, { editor: true });
	h.state.dirty = true;
	h.state.gate = async (_name, input) => { if (input.path === "second.txt") h.state.dirty = false; }; // The user saves before the second write.
	await h.say("Write two files.", [call("first", "write", { path: "first.txt", content: "1" })], [call("second", "write", { path: "second.txt", content: "2" })]);
	assert.match(h.result("first").content[0].text, /unsaved changes in the editor/);
	assert.throws(() => h.read("first.txt"));
	assert.equal(h.read("second.txt"), "2"); // The same request carried on once the file was saved.
	// Another refusal kind (a file the model never read), then a fresh request that simply works.
	await h.say("Replace a.txt.", [call("blind", "write", { path: "a.txt", content: "lost" })]);
	assert.equal(h.result("blind").isError, true);
	assert.equal(h.read("a.txt"), "before\n");
	await h.say("Add third.", [call("third", "write", { path: "third.txt", content: "3" })]);
	assert.equal(h.read("third.txt"), "3");
	assert.deepEqual(h.errors, []);
});

test("a file is replaced only from the version the model read: unread or since-saved files are left alone", async (t) => {
	const h = await harness(t);
	await h.say("Replace a.txt.", [call("read", "read", { path: "a.txt" })], [call("replace", "write", { path: "a.txt", content: "model's version\n" })]);
	assert.equal(h.read("a.txt"), "model's version\n");
	// Read it again; the developer saves a change before the model writes: their version stays.
	h.state.gate = async (name) => { if (name === "write") h.write("a.txt", "developer's version\n"); };
	await h.say("Replace it again.", [call("read2", "read", { path: "a.txt" })], [call("replace2", "write", { path: "a.txt", content: "model's second version\n" })]);
	assert.match(h.result("replace2").content[0].text, /changed since the model last read it/);
	assert.equal(h.read("a.txt"), "developer's version\n");
});

test("a queued prompt does not cancel the running request; it is served as its own request when Pi delivers it", async (t) => {
	const h = await harness(t);
	const hold = h.block("release", [call("first", "write", { path: "one.txt", content: "1" })]);
	h.state.script = [hold.step, [call("second", "write", { path: "two.txt", content: "2" })]];
	const running = h.session.prompt("Write one.");
	await hold.entered;
	await h.session.followUp("Write two."); // Queued while the first request is mid-run.
	hold.release();
	await running;
	await h.session.waitForIdle();
	assert.equal(h.result("first").isError, false); // Queuing did not revoke the running request's edit.
	assert.equal(h.read("one.txt"), "1");
	assert.equal(h.read("two.txt"), "2");
	assert.deepEqual(h.state.contracts.map((text) => text.match(/^Pair request (\d+):/)![1]).filter((id, i, all) => all.indexOf(id) === i), ["1", "2"]);
});

test("Stop ends the run, not the task: it reads Paused, saved changes stay, and a normal prompt carries on", async (t) => {
	const h = await harness(t);
	const hang = h.block("abort");
	h.state.script = [[call("make", "write", { path: "kept.txt", content: "saved before Stop\n" })], hang.step]; // Writes, then hangs until Stop.
	const running = h.session.prompt("Work on it.");
	await hang.entered;
	await h.session.abort();
	await running;
	assert.equal(h.read("kept.txt"), "saved before Stop\n"); // Changes saved before Stop are not rolled back.
	assert.deepEqual(h.progress(), { started: true, outcome: "paused" });
	assert.match(h.statuses.at(-1) ?? "", /Task 1 · Paused/);
	assert.ok(h.notices.some((notice) => /Task 1 stopped/.test(notice)));
	await h.say("Carry on, but call it done.txt.", [call("again", "write", { path: "done.txt", content: "after Stop\n" })]);
	assert.equal(h.read("done.txt"), "after Stop\n");
	assert.equal(h.result("again").isError, false);
	assert.equal(h.read("kept.txt"), "saved before Stop\n");
	assert.deepEqual(h.errors, []);
});

test("switching to User stops model edits at once without blocking anything later; switching back starts nothing", async (t) => {
	const h = await harness(t);
	h.state.gate = async (_name, input) => { if (input.path === "second.txt") h.setSettings({ driver: "user" }); };
	await h.say("Write two.", [call("one", "write", { path: "first.txt", content: "1" })], [call("two", "write", { path: "second.txt", content: "2" })]);
	assert.equal(h.read("first.txt"), "1");
	assert.match(h.result("two").content[0].text, /user is writing the code/);
	assert.throws(() => h.read("second.txt"));
	h.state.gate = async () => {};
	h.setSettings({ driver: "model" });
	assert.equal(h.state.script.length, 0); // Changing settings sent nothing to the model.
	await h.say("Now write.", [call("three", "write", { path: "third.txt", content: "3" })]);
	assert.equal(h.read("third.txt"), "3");
});

test("a typed prompt takes its purpose from the view: Plan cannot edit, user-writes guides with notes", async (t) => {
	const plan = await harness(t, { view: "plan" });
	await plan.say("Tighten the plan.", [call("w", "write", { path: "x.txt", content: "no" })]);
	assert.match(plan.state.contracts[0], /^Pair request 1: Iterate on the selected task/);
	assert.equal(plan.result("w").isError, true);
	assert.throws(() => plan.read("x.txt"));

	const guiding = await harness(t, { editor: true });
	guiding.setSettings({ driver: "user" });
	await guiding.say("Where do I start?", [call("read", "read", { path: "a.txt" })], [call("w", "write", { path: "x.txt", content: "no" })],
		[call("n", "pair_note", { path: "a.txt", start_line: 1, note: "Start here." })]);
	assert.match(guiding.state.contracts[0], /^Pair request 1: The user writes the code/);
	assert.equal(guiding.result("w").isError, true);
	assert.equal(guiding.result("n").isError, false);
	const [note] = Object.values(readWork(guiding.work).notes);
	assert.deepEqual([note.kind, note.task, note.text, Object.keys(note.baselines!)], ["guidance", "1", "Start here.", ["a.txt"]]);
	assert.equal(guiding.state.annotations.length, 1);
	assert.equal(guiding.state.annotations[0].id, note.id);
});

test("revising a note by id keeps its identity and its baselines, and shows it in place", async (t) => {
	const h = await harness(t, { editor: true });
	h.setSettings({ driver: "user" });
	await h.say("Guide me.", [call("read", "read", { path: "a.txt" })], [call("a", "pair_note", { path: "a.txt", start_line: 1, note: "First version." })]);
	const [first] = Object.values(readWork(h.work).notes);
	h.write("a.txt", "changed\n"); // The user edits; the note's baseline must not move because the note was revised.
	await h.say("Explain differently.", [call("b", "pair_note", { id: first.id, path: "a.txt", start_line: 1, end_line: 2, note: "Second version." })]);
	const notes = Object.values(readWork(h.work).notes);
	assert.equal(notes.length, 1);
	assert.deepEqual([notes[0].id, notes[0].text, notes[0].end_line, notes[0].baselines], [first.id, "Second version.", 2, first.baselines]);
	assert.deepEqual(h.state.annotations.map((annotation) => [annotation.id, annotation.note]), [[first.id, "First version."], [first.id, "Second version."]]);
});

test("Check my changes stays local for unsaved/unchanged files, then assesses trusted saved snapshots and updates only its note", async (t) => {
	const h = await harness(t, { editor: true }); h.setSettings({ driver: "user" });
	h.write("helper.txt", "helper before\n");
	await h.say("Guide me.", [call("r1", "read", { path: "a.txt" }), call("r2", "read", { path: "helper.txt" })],
		[call("a", "pair_note", { path: "a.txt", start_line: 1, note: "A" }), call("b", "pair_note", { path: "a.txt", start_line: 1, note: "B" })]);
	const [a, b] = Object.values(readWork(h.work).notes), revision = h.revision(), requests = h.state.tools.length;
	const args = { phase: "check", plan: "flow", note: b.id };
	h.state.dirty = true;
	assert.match((await h.noteAction(args)).error, /Save this file|Save these files/);
	h.state.dirty = false;
	assert.match((await h.noteAction(args)).error, /No changes found/);
	assert.equal(h.state.tools.length, requests);
	assert.deepEqual(readWork(h.work).notes[b.id].baselines, b.baselines);
	// A helper read for the guidance matters even when the anchor itself did not change.
	h.write("helper.txt", "helper assessed\n");
	h.state.gate = async (name) => { if (name === "read") throw new Error("Read permission denied"); };
	h.state.script = [[call("denied-read", "read", { path: "helper.txt" })],
		[call("wrong", "pair_note", { id: a.id, path: "a.txt", start_line: 1, note: "Wrong" }),
			call("duplicate", "pair_note", { path: "a.txt", start_line: 1, note: "Duplicate" }), call("edit", "write", { path: "a.txt", content: "Wrong" })],
		[call("feedback", "pair_note", { id: b.id, path: "a.txt", start_line: 1, note: "Feedback B" })]];
	assert.deepEqual(await h.noteAction(args), { ok: true }); await h.turn();
	for (const id of ["denied-read", "wrong", "duplicate", "edit"]) assert.equal(h.result(id).isError, true);
	assert.equal(h.result("feedback").isError, false);
	assert.ok(h.state.contracts.some((text) => text.includes("helper assessed\\n")));
	assert.deepEqual(readWork(h.work).notes[a.id], a);
	assert.equal(readWork(h.work).notes[b.id].baselines!["helper.txt"], sha256("helper assessed\n"));
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.revision(), revision);
	assert.equal(viewOf(readPlan(h.plan).plan).tasks[0].completed, false);
	assert.match((await h.noteAction(args)).error, /No changes found/);
});

test("replying to a completed task's note cannot borrow the selected approved task's source-edit authority", async (t) => {
	const h = await harness(t, { editor: true, selection: "2" }); h.setSettings({ driver: "user" });
	await h.say("Guide task 2.", [call("n", "pair_note", { path: "a.txt", start_line: 1, note: "Task 2 guidance" })]);
	const [note] = Object.values(readWork(h.work).notes);
	h.state.choices = [HERE, /^2\./, "Mark task complete"]; await h.settle("/pair --control menu");
	h.state.choices = [HERE, /^1\./, "Start task"]; await h.settle("/pair --control menu"); await h.turn();
	h.setSettings({ driver: "model" });
	const prepared = await h.noteAction({ phase: "prepare", plan: "flow", note: note.id });
	h.state.script = [[call("bypass", "write", { path: "bypass.txt", content: "Do not write this" })],
		[call("clarify", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "Clarified without reopening the task" })]];
	assert.deepEqual(await h.noteAction({ phase: "submit", plan: "flow", note: note.id, token: prepared.token, text: "Clarify this note", context: { path: "a.txt", start_line: 1, end_line: 1, text: "before", unsaved: false } }), { ok: true });
	await h.turn();
	assert.equal(h.result("bypass").isError, true); assert.throws(() => h.read("bypass.txt"));
	assert.equal(h.result("clarify").isError, false);
	assert.equal(viewOf(readPlan(h.plan).plan).tasks.find((task) => task.id === "2")!.completed, true);
});

test("without-plan notes use session storage and the same saved-feedback safeguards without inheriting a plan's notes", async (t) => {
	const h = await harness(t, { editor: true });
	h.state.choices = ["Work", "Without a plan", `Who writes: Model${TOGGLE}`, "Use this style"]; await h.settle("/pair");
	await h.say("Guide without a plan.", [call("r", "read", { path: "a.txt" })], [call("n", "pair_note", { path: "a.txt", start_line: 1, note: "Session guidance" })]);
	const note = h.state.annotations.at(-1), args = { phase: "check", plan: null, note: note.id };
	assert.equal(note.plan, null); assert.equal(note.task, undefined);
	h.state.dirty = true; assert.match((await h.noteAction(args)).error, /Save this file/);
	h.state.dirty = false; assert.match((await h.noteAction(args)).error, /No changes found/);
	h.write("a.txt", "session assessed\n");
	h.state.script = [[call("update", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "Session feedback" })]];
	assert.deepEqual(await h.noteAction(args), { ok: true }); await h.turn();
	const entry = h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as any;
	assert.equal(entry.data.withoutPlan.notes[note.id].baselines["a.txt"], sha256("session assessed\n"));
	assert.deepEqual(readWork(h.work).notes, {});
	await h.settle("/pair flow");
	assert.deepEqual(h.state.removed.at(-1), { plan: null, ids: [note.id] });
});

test("a declared guidance dependency without a baseline counts as changed, even if its saved bytes did not change", async (t) => {
	const h = await harness(t, { editor: true }); h.setSettings({ driver: "user" }); h.write("helper.txt", "not read for guidance\n");
	await h.say("Guide.", [call("r", "read", { path: "a.txt" })], [call("n", "pair_note", { path: "a.txt", start_line: 1, note: "Guide", files: ["helper.txt"] })]);
	const [note] = Object.values(readWork(h.work).notes);
	assert.equal(Object.hasOwn(note.baselines!, "helper.txt"), false);
	h.state.script = [[call("update", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "Assessed" })]];
	assert.deepEqual(await h.noteAction({ phase: "check", plan: "flow", note: note.id }), { ok: true }); await h.turn();
	assert.equal(readWork(h.work).notes[note.id].baselines!["helper.txt"], sha256("not read for guidance\n"));
});

test("feedback advances to the dispatched snapshot, not a later save; aborted or unrecorded assessments retain the baseline", async (t) => {
	const h = await harness(t, { editor: true }); h.setSettings({ driver: "user" });
	await h.say("Guide.", [call("read", "read", { path: "a.txt" })], [call("note", "pair_note", { path: "a.txt", start_line: 1, note: "Guide" })]);
	const [note] = Object.values(readWork(h.work).notes), args = { phase: "check", plan: "flow", note: note.id };
	h.write("a.txt", "assessed\n");
	const held = h.block("release", [call("update", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "Needs another change" })]);
	h.state.script = [held.step];
	assert.deepEqual(await h.noteAction(args), { ok: true }); await held.entered;
	assert.match((await h.noteAction(args)).error, /busy/);
	h.write("a.txt", "later save\n"); held.release(); await h.turn();
	assert.equal(readWork(h.work).notes[note.id].baselines!["a.txt"], sha256("assessed\n"));
	const stopped = h.block("abort");
	h.state.script = [[call("partial", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "Not finished" })], stopped.step];
	assert.deepEqual(await h.noteAction(args), { ok: true }); await stopped.entered;
	await h.session.abort(); await h.turn();
	assert.equal(readWork(h.work).notes[note.id].baselines!["a.txt"], sha256("assessed\n"));
	h.state.script = [[{ type: "text", text: "No recorded assessment." }]];
	assert.deepEqual(await h.noteAction(args), { ok: true }); await h.turn();
	assert.equal(readWork(h.work).notes[note.id].baselines!["a.txt"], sha256("assessed\n"));
	assert.deepEqual(h.errors, []);
});

test("plan switching clears overlays but retains notes; stale-plan actions refuse locally and Dismiss persists only its id", async (t) => {
	const h = await harness(t, { editor: true }); h.setSettings({ driver: "user" });
	await h.say("Guide.", [call("a", "pair_note", { path: "a.txt", start_line: 1, note: "A" }), call("b", "pair_note", { path: "a.txt", start_line: 1, note: "B" })]);
	const [a, b] = Object.values(readWork(h.work).notes), requests = h.state.tools.length;
	await h.settle("/pair other");
	assert.deepEqual(h.state.removed.at(-1), { plan: "flow", ids: [a.id, b.id] });
	assert.deepEqual(Object.keys(readWork(h.work).notes), [a.id, b.id]);
	for (const phase of ["check", "dismiss", "prepare"]) assert.match((await h.noteAction({ phase, plan: "flow", note: b.id })).error, /another plan/);
	await h.settle("/pair flow");
	await h.settle("/pair --control show-notes");
	assert.equal(h.state.tools.length, requests);
	assert.deepEqual(h.state.annotations.slice(-2).map((note) => note.id), [a.id, b.id]);
	assert.deepEqual(await h.noteAction({ phase: "dismiss", plan: "flow", note: b.id }), { ok: true });
	assert.deepEqual(readWork(h.work).notes, { [a.id]: a });
	assert.deepEqual(h.state.removed.at(-1), { plan: "flow", ids: [b.id] });
});

test("broader feedback covers the latest request's open guidance, assesses changed notes only, and a reply revises its existing id without advancing baselines", async (t) => {
	const h = await harness(t, { editor: true }); h.setSettings({ driver: "user" });
	await h.say("Guide.", [call("r", "read", { path: "a.txt" })], [call("a", "pair_note", { path: "a.txt", start_line: 1, note: "A" }), call("b", "pair_note", { path: "a.txt", start_line: 1, note: "B" })]);
	const [a, b] = Object.values(readWork(h.work).notes);
	h.write("c.txt", "unchanged C\n");
	await h.say("Separate guidance.", [call("read-c", "read", { path: "c.txt" })], [call("c", "pair_note", { path: "c.txt", start_line: 1, note: "C" })]);
	const c = Object.values(readWork(h.work).notes).find((note) => note.id !== a.id && note.id !== b.id)!;
	h.state.choices = ["Plan", "Existing plans", /flow$/];
	await h.settle("/pair");
	const prepared = await h.noteAction({ phase: "prepare", plan: "flow", note: b.id });
	h.write("reply-helper.txt", "read for the revised guidance\n");
	h.state.script = [[call("reply-read", "read", { path: "reply-helper.txt" })], [call("reply", "pair_note", { id: b.id, path: "a.txt", start_line: 1, note: "B clarified" })]];
	assert.deepEqual(await h.noteAction({ phase: "submit", plan: "flow", note: b.id, token: prepared.token, text: "Explain B", context: { path: "a.txt", start_line: 1, end_line: 1, text: "unsaved current text", unsaved: true } }), { ok: true });
	await h.turn();
	assert.deepEqual(readWork(h.work).notes[b.id].baselines, b.baselines);
	assert.ok(readWork(h.work).notes[b.id].files!.includes("reply-helper.txt"));
	assert.deepEqual(readWork(h.work).notes[a.id], a);
	h.write("a.txt", "saved change\n");
	const requests = h.state.tools.length;
	await h.settle("/pair --control check-changes"); // The latest request's guidance is C's, and c.txt did not change.
	assert.equal(h.state.tools.length, requests);
	assert.deepEqual(await h.noteAction({ phase: "done", plan: "flow", note: c.id }), { ok: true });
	assert.equal(readWork(h.work).notes[c.id].done, true);
	assert.equal(h.state.annotations.at(-1).done, true);
	h.state.script = [[call("unassessed", "pair_note", { id: c.id, path: "c.txt", start_line: 1, note: "Wrong" })],
		[call("first", "pair_note", { id: a.id, path: "a.txt", start_line: 1, note: "A checked" })]];
	await h.settle("/pair --control check-changes"); await h.turn();
	assert.equal(readWork(h.work).notes[a.id].baselines!["a.txt"], sha256("saved change\n"));
	assert.deepEqual(readWork(h.work).notes[b.id].baselines, b.baselines, "a note without a recorded assessment keeps its baseline");
	assert.equal(h.result("unassessed").isError, true); assert.deepEqual(readWork(h.work).notes[c.id], { ...c, done: true });
	assert.deepEqual(h.errors, []);
});

test("each request that leaves notes is a group, in order, named by its prompt; kinds decide what a check covers; done and delete", async (t) => {
	const h = await harness(t, { editor: true }); h.setSettings({ driver: "user" });
	await h.say("Guide me through   the\nwhole thing.", [call("r", "read", { path: "a.txt" })],
		[call("a", "pair_note", { path: "a.txt", start_line: 1, note: "A" }), call("e", "pair_note", { path: "a.txt", start_line: 1, note: "What it does", kind: "explain" })]);
	await h.turn();
	await h.say("And the next part?", [call("r2", "read", { path: "a.txt" })], [call("b", "pair_note", { path: "a.txt", start_line: 1, note: "B" })]);
	await h.turn();
	const [a, e, b] = Object.values(readWork(h.work).notes);
	assert.deepEqual([a, e, b].map((note) => [note.kind, note.group, note.prompt]),
		[["guidance", 1, "Guide me through the"], ["explain", 1, "Guide me through the"], ["guidance", 2, "And the next part?"]]);
	assert.equal(e.baselines, undefined); // Only guidance is compared against later changes.
	const { baselines: _baselines, files: _files, ...shown } = b;
	assert.deepEqual(h.state.annotations.at(-1), { ...shown, note: "B", plan: "flow", done: false });
	assert.deepEqual(h.state.views.filter(([kind]) => kind === "notes_show").map(([, args]) => args), [{}, {}]); // New notes: the latest request's list.
	await h.say("Show me A again.", [call("again", "pair_note", { id: a.id, path: "a.txt", start_line: 1, note: "A again" })]);
	await h.turn();
	assert.deepEqual(h.state.views.at(-1), ["notes_show", { note: a.id }]); // Revised from the chat: its own note, in its own group.
	assert.equal(readWork(h.work).notes[a.id].group, 1);
	h.write("a.txt", "changed\n");
	h.state.script = [[call("check-a", "pair_note", { id: a.id, path: "a.txt", start_line: 1, note: "A checked" })]];
	assert.deepEqual(await h.noteAction({ phase: "check_prompt", plan: "flow", note: e.id }), { ok: true }); await h.turn();
	assert.match(h.state.contracts.at(-1)!, new RegExp(a.id)); assert.doesNotMatch(h.state.contracts.at(-1)!, new RegExp(`${b.id}|${e.id}`));
	assert.match((await h.noteAction({ phase: "check", plan: "flow", note: e.id })).error, /no guidance note/);
	for (const id of [a.id, b.id]) assert.deepEqual(await h.noteAction({ phase: "done", plan: "flow", note: id }), { ok: true });
	assert.match((await h.noteAction({ phase: "check_prompt", plan: "flow", note: a.id })).error, /no open guidance/);
	assert.deepEqual(await h.noteAction({ phase: "undone", plan: "flow", note: b.id }), { ok: true });
	assert.equal(readWork(h.work).notes[b.id].done, undefined);
	assert.deepEqual(await h.noteAction({ phase: "dismiss", plan: "flow", note: e.id }), { ok: true });
	assert.deepEqual(Object.keys(readWork(h.work).notes), [a.id, b.id]);
	assert.deepEqual(h.state.removed.at(-1), { plan: "flow", ids: [e.id] });
	await h.say("More, please.", [call("c", "pair_note", { path: "a.txt", start_line: 1, note: "C" })]);
	assert.equal(Object.values(readWork(h.work).notes).at(-1)!.group, 3);
});

test("plan writes stay in the task the request covers, protect recorded answers, and refuse when the plan moved", async (t) => {
	const h = await harness(t, { view: "plan" });
	await h.say("Rework task 1's questions.",
		[call("other", "pair_plan_write", { kind: "task", id: "2", sections: { Summary: "Changed." } })],
		[call("mine", "pair_plan_write", { kind: "task", id: "1", sections: { Questions: "- [ ] Q1: A rewritten question?" } })]);
	assert.match(h.result("other").content[0].text, /covers task 1 only/);
	assert.match(h.result("mine").content[0].text, /Recorded answers Q1 were kept/);
	const task = viewOf(readPlan(h.plan).plan).tasks.find((item) => item.id === "1")!;
	assert.deepEqual([task.openQuestions, task.approved, task.changedSinceApproval], [1, false, true]); // A new open question needs approval again.
	assert.match(parsePlan(readPlan(h.plan).plan.content).tasks[0].questions[0].fields.Answer ?? "", /^a$/);
	// The plan moves while a request is running: its write is stale and saves nothing.
	h.state.gate = async () => { const { plan } = readPlan(h.plan); writePlan(h.plan, plan, plan.revision); };
	await h.say("Again.", [call("stale", "pair_plan_write", { kind: "task", id: "1", sections: { Summary: "Late." } })]);
	assert.match(h.result("stale").content[0].text, /plan changed since this request began/);
});

test("Pair off is ordinary Pi; opening a plan starts nothing, and Check progress leaves the task's progress as it was", async (t) => {
	const h = await harness(t, { pairOn: false });
	await h.say("Write freely.", [call("free", "write", { path: "free.txt", content: "ordinary" })]);
	assert.equal(h.read("free.txt"), "ordinary");
	assert.equal(h.state.contracts.length, 0);
	h.state.choices = [/^1\. First/, "Start task"];
	await h.say("/pair flow", [call("report", "pair_report", { status: "implemented", summary: "Done.", checks: "None run." })]);
	await h.turn();
	assert.equal(h.state.contracts.length, 1); // Opening the plan asked nothing; Start task did.
	assert.deepEqual(h.progress(), { started: true, outcome: "ready" });
	h.state.choices = [HERE, /^1\. First/, "Check progress"];
	await h.say("/pair --control menu");
	assert.match(h.state.contracts[1], /Inspect the current code against the task/);
	assert.equal(h.state.tools.at(-1)!.includes("pair_ask"), false); // An inspection cannot act on an answer, so it is not offered a question.
	assert.deepEqual(h.progress(), { started: true, outcome: "ready" }); // An inspection is not work on the task.
	await h.settle("/pair --control exit");
	assert.equal(h.statuses.at(-1), undefined);
});

test("at a finished hand-back, Mark task complete is the user's own step: saved by code, no model call, the task reads Complete", async (t) => {
	const h = await harness(t);
	h.state.choices = ["Mark task complete"];
	await h.say("Build it.", [call("make", "write", { path: "new.txt", content: "hello\n" })],
		[call("report", "pair_report", { status: "implemented", summary: "Made new.txt.", checks: "None run." })]);
	const calls = h.state.contracts.length;
	await h.turn();
	assert.equal(viewOf(readPlan(h.plan).plan).tasks[0].completed, true);
	assert.equal(h.state.contracts.length, calls);
	assert.match(h.statuses.at(-1) ?? "", /Task 1 · Complete/);
});

test("Review changes shows the recorded changes with the model's why in the editor, and leaving it closes that view", async (t) => {
	const h = await harness(t, { editor: true });
	h.state.choices = ["Review changes", "Close"];
	await h.say("Build it.", [call("make", "write", { path: "new.txt", content: "hello\n" })],
		[call("report", "pair_report", { status: "implemented", summary: "Made new.txt.", checks: "None run.", changes: [{ path: "new.txt", why: "The greeting." }] })]);
	await h.turn();
	const [[shown, review], [closed, which]] = h.state.views;
	assert.deepEqual([shown, closed, which.id], ["diff", "diff_close", review.id]);
	assert.deepEqual(review.files, [{ path: "new.txt", before: null, after: "hello\n", requests: [1], changedSince: false, why: "The greeting." }]);
	assert.equal(review.partial, false);
});

test("at an interim checkpoint, Continue task starts the next chunk of the same task as a new request", async (t) => {
	const h = await harness(t);
	h.state.choices = ["Continue task"];
	await h.say("Build it.", [call("one", "write", { path: "one.txt", content: "1" })], [{ type: "text", text: "Paused." }],
		[call("two", "write", { path: "two.txt", content: "2" })]);
	await h.turn();
	assert.equal(h.read("two.txt"), "2");
	assert.match(h.state.contracts.at(-1)!, /^Pair request 2: The model writes the code[\s\S]*Selected task 1: First/);
	assert.deepEqual(h.progress(), { started: true, outcome: "paused" });
});

test("a planning step comes back to the page it started from when the model finishes, and Back walks up the tree from there", async (t) => {
	const h = await harness(t, { view: "plan" });
	h.state.choices = [HERE, /^1\. First/, "Discuss task", "← Back", "← Back"];
	h.state.inputs = ["Tighten it."];
	await h.say("/pair --control menu", [call("w", "pair_plan_write", { kind: "task", id: "1", sections: { Summary: "Tighter." } })]);
	await h.turn();
	assert.deepEqual(h.titles(), ["Pair › Options", "Pair › Plan — flow", "Pair › Plan — flow › Task 1", // Where the user started the discussion.
		"Pair › Plan — flow › Task 1", "Pair › Plan — flow", "Pair › Plan › Existing plans"]); // Back again, and up.
});

test("planning receives its tools even when another extension edits the old tool selection before the request", async (t) => {
	const h = await harness(t, { approved: ["1"], extensions: [(pi) => {
		// Like a tool-loading extension (a subagent launcher, say): explicitly amend Pi's pre-request snapshot, before Pair syncs the live tools.
		pi.registerTool({ name: "spawn_agent", label: "Spawn agent", description: "Start another agent.", parameters: Type.Object({}), execute: async () => ({ content: [] }) } as any);
		pi.on("before_agent_start", (event) => { event.systemPromptOptions.selectedTools.push("spawn_agent"); });
	}] });
	const { plan } = readPlan(h.plan);
	writePlan(h.plan, writeTask(plan, "2", { sections: { Task: "" } }).plan, plan.revision);
	h.state.choices = ["Plan", "Existing plans", / flow$/, /^2\. Second/, "Generate task brief"];
	await h.say("/pair", [call("brief", "pair_plan_write", { kind: "task", id: "2", sections: { Task: "The prepared brief." } })]);
	await h.turn();
	assert.ok(h.state.tools[0].includes("pair_plan_write")); // Check declarations received by the model, not just executable tools.
	assert.ok(h.state.tools[0].includes("pair_read_task"));
	assert.deepEqual(h.state.tools[0].filter((name) => ["edit", "write", "pair_note", "pair_report", "spawn_agent"].includes(name)), []);
	assert.equal(h.result("brief").isError, false);
	assert.equal(viewOf(readPlan(h.plan).plan).tasks[1].ready, true);
	assert.equal(viewOf(readPlan(h.plan).plan).tasks[0].approved, true);

	h.state.choices = [HERE, /^2\. Second/, "Settle task brief", "Work on this plan", /^1\. First/, "Start task"]; // Work opens once every task is settled.
	await h.say("/pair --control menu", [call("work", "write", { path: "new.txt", content: "work" })]);
	await h.turn();
	assert.ok(h.state.tools[1].includes("write"));
	assert.equal(h.state.tools[1].includes("pair_plan_write"), false);
	assert.equal(h.read("new.txt"), "work");
	await h.settle("/pair --control exit");
	await h.say("Ordinary chat.");
	assert.ok(h.state.tools.at(-1)!.includes("spawn_agent")); // Pair off leaves the other extension's selection alone.
	assert.deepEqual(h.errors, []);
});

test("settling a brief returns to the plan's task list, saved without a model call", async (t) => {
	const h = await harness(t, { view: "plan", approved: ["1"] });
	h.state.choices = [HERE, /^2\. Second/, "Settle task brief"];
	await h.settle("/pair --control menu");
	const last = h.state.menus.at(-1)!;
	assert.equal(last.title.split("\n")[0], "Pair › Plan — flow");
	assert.equal(viewOf(readPlan(h.plan).plan).tasks[1].approved, true);
	assert.equal(h.state.contracts.length, 0);
});

test("a task page shows its Summary only; once its brief exists each other part opens and closes under its own row, indented", async (t) => {
	const h = await harness(t, { view: "plan", approved: [] });
	h.state.choices = [HERE, /^1\. First/, `▸ Brief${TOGGLE}`, `▸ Questions${TOGGLE}`, `▾ Brief${TOGGLE}`];
	await h.settle("/pair --control menu");
	const [closed, brief, both, questions] = h.state.menus.slice(2);
	assert.match(closed.title, /Summary 1\.$/);
	assert.deepEqual(closed.options.slice(0, 4), [`▸ Brief${TOGGLE}`, `▸ Questions${TOGGLE}`, "────────", "Settle task brief"]);
	assert.doesNotMatch(brief.title, /Brief 1/); // Content is not in the page text: it opens under its row.
	assert.deepEqual(brief.options.slice(0, 4), [`▾ Brief${TOGGLE}`, "    Brief 1.", `▸ Questions${TOGGLE}`, "────────"]);
	assert.deepEqual(both.options.slice(0, 6), [`▾ Brief${TOGGLE}`, "    Brief 1.", `▾ Questions${TOGGLE}`, "    Q1: Which way?", "      Answer: a", "────────"]);
	assert.deepEqual(questions.options.slice(0, 4), [`▸ Brief${TOGGLE}`, `▾ Questions${TOGGLE}`, "    Q1: Which way?", "      Answer: a"]);
	// Without a brief there is nothing to open yet.
	const draft = await harness(t, { view: "plan", approved: [] });
	draft.write(".pi/pi-pair/specs/flow.state.json", JSON.stringify(addTasks(newPlan("Flow"), { goal: "Do the flow.", names: ["First"] })));
	draft.state.choices = [HERE, /^1\. First/];
	await draft.settle("/pair --control menu");
	assert.equal(draft.state.menus[2].options.some((option) => /^[▸▾]/.test(option)), false);
	// A task without questions has no Questions part.
	const plain = await harness(t, { view: "plan", approved: [] });
	plain.write(".pi/pi-pair/specs/flow.state.json", JSON.stringify(writeTask(addTasks(newPlan("Flow"), { goal: "Do the flow.", names: ["First"] }), "1", { sections: { Summary: "S.", Task: "B." } }).plan));
	plain.state.choices = [HERE, /^1\. First/];
	await plain.settle("/pair --control menu");
	assert.deepEqual(plain.state.menus[2].options.slice(0, 3), [`▸ Brief${TOGGLE}`, "────────", "Settle task brief"]);
	// A bold-only line in a brief is a heading row; other bold is plain text.
	const headed = await harness(t, { view: "plan", approved: [] });
	headed.write(".pi/pi-pair/specs/flow.state.json", JSON.stringify(writeTask(addTasks(newPlan("Flow"), { goal: "Do the flow.", names: ["First"] }), "1",
		{ sections: { Summary: "S.", Task: "**Done when**\n- it **builds**\n\n\n**Start from:**\n- a.ts" } }).plan));
	headed.state.choices = [HERE, /^1\. First/, `▸ Brief${TOGGLE}`];
	await headed.settle("/pair --control menu");
	assert.deepEqual(headed.state.menus[3].options.slice(0, 7), [`▾ Brief${TOGGLE}`, "    **Done when**", "    - it builds", "    ", "    **Start from**", "    - a.ts", "────────"]);
});

test("Work on this plan is dim and refuses until every task is settled; a settled task reads with a check mark", async (t) => {
	const h = await harness(t, { view: "plan", approved: ["1"] });
	h.state.choices = [HERE, "⊘ Work on this plan"];
	await h.settle("/pair --control menu");
	const page = h.state.menus[1];
	assert.deepEqual([page.options[0], page.options.find((option) => option.startsWith("1.")), page.options.find((option) => option.startsWith("2."))],
		["⊘ Work on this plan", "1. First · ✓", "2. Second · Brief ready"]);
	assert.match(page.title, /Settle every task to start work\.$/);
	assert.equal(h.state.menus.at(-1)!.title.split("\n")[0], "Pair › Plan — flow"); // Still on the plan: the work view did not open.
	assert.equal(h.state.menus.some((menu) => menu.title.startsWith("Pair › Work")), false);
});

test("the other view opens in its own tree: Back from Work goes to its plan list, not Home", async (t) => {
	const h = await harness(t, { view: "plan" });
	h.state.choices = [HERE, "Work on this plan", "← Back"];
	await h.settle("/pair --control menu");
	assert.deepEqual(h.titles(), ["Pair › Options", "Pair › Plan — flow", "Pair › Work — flow", "Pair › Work › With a plan"]);
});

test("Review decisions saves the user's answers by code: keeping one keeps the approval, changing one withdraws only that task's", async (t) => {
	const h = await harness(t, { view: "plan" });
	const approved = () => viewOf(readPlan(h.plan).plan).tasks.map((task) => task.approved);
	h.state.choices = [HERE, /^1\. First/, "Review decisions", "a (current)"];
	await h.settle("/pair --control menu");
	assert.deepEqual(approved(), [true, true]);
	assert.equal(h.state.contracts.length, 0); // Nothing changed: no model call.
	h.state.choices = [HERE, /^1\. First/, "Review decisions", "b"];
	await h.settle("/pair --control menu");
	await h.turn();
	assert.deepEqual(approved(), [false, true]);
	assert.equal(parsePlan(readPlan(h.plan).plan.content).tasks[0].questions[0].fields.Answer, "b");
	// The answer was saved by code; the model is then asked only to bring the brief in line with it.
	assert.equal(h.state.contracts.length, 1);
	assert.match(h.state.contracts[0], /Bring its brief in line[^]*Selected task 1: First/);
});

test("answering the last open question has the model bring the task's brief in line; answering only some does not", async (t) => {
	const h = await harness(t, { view: "plan", approved: [] });
	const { plan } = readPlan(h.plan);
	writePlan(h.plan, writeTask(plan, "1", { sections: { Questions: "- [ ] Q2: How long?\n  - Options: short | long\n- [ ] Q3: How often?\n  - Options: once | twice" } }).plan, plan.revision);
	h.state.choices = [HERE, /^1\. First/, "Answer open questions", "short (recommended)", "once (recommended)"];
	await h.say("/pair --control menu", [call("brief", "pair_plan_write", { kind: "task", id: "1", sections: { Task: "**Done when** short, once." } })]);
	await h.turn();
	assert.equal(h.state.contracts.length, 1);
	assert.match(h.state.contracts[0], /Bring its brief in line[^]*Selected task 1: First/);
	assert.deepEqual(h.state.menus.at(-1)!.title.split("\n")[0], "Pair › Plan — flow › Task 1"); // Back on the task, with its brief updated.
	assert.match(parsePlan(readPlan(h.plan).plan.content).tasks[0].sections.Task!.text, /short, once/);
	// A brief that already fits the answers needs no change: the task page still comes back.
	const fits = await harness(t, { view: "plan", approved: [] });
	const { plan: open } = readPlan(fits.plan);
	writePlan(fits.plan, writeTask(open, "1", { sections: { Questions: "- [ ] Q2: How long?\n  - Options: short | long" } }).plan, open.revision);
	fits.state.choices = [HERE, /^1\. First/, "Answer open questions", "short (recommended)"];
	await fits.settle("/pair --control menu");
	await fits.turn();
	assert.equal(fits.state.contracts.length, 1);
	assert.equal(fits.state.menus.at(-1)!.title.split("\n")[0], "Pair › Plan — flow › Task 1");
	assert.ok(fits.notices.includes("The brief was not changed."));
	// Only one of two answered: the brief waits.
	const some = await harness(t, { view: "plan", approved: [] });
	const { plan: again } = readPlan(some.plan);
	writePlan(some.plan, writeTask(again, "1", { sections: { Questions: "- [ ] Q2: How long?\n  - Options: short | long\n- [ ] Q3: How often?\n  - Options: once | twice" } }).plan, again.revision);
	some.state.choices = [HERE, /^1\. First/, "Answer open questions", "short (recommended)"];
	await some.settle("/pair --control menu");
	assert.equal(some.state.contracts.length, 0);
});

test("Work admits one approved task and keeps completed work reachable, but excludes draft and archived plans; browsing starts nothing", async (t) => {
	const h = await harness(t, { approved: ["1"] });
	h.write(".pi/pi-pair/specs/draft.state.json", JSON.stringify(newPlan("Draft")));
	h.write(".pi/pi-pair/specs/archived.state.json", JSON.stringify(setArchived(readPlan(h.plan).plan, true)));
	const completed = completeTask(readPlan(h.plan).plan, "1");
	h.write(".pi/pi-pair/specs/completed.state.json", JSON.stringify(writeTask(completed, "1", { sections: { Task: "Changed after completion." } }).plan));
	const revision = h.revision();
	h.state.choices = ["Work", "With a plan", / flow$/];
	await h.settle("/pair");
	assert.equal(h.state.menus[2].options.filter((option) => option !== "← Back").length, 2);
	assert.equal(h.titles().at(-1), "Pair › Work — flow");
	assert.equal(h.state.contracts.length, 0);
	assert.equal(h.progress(), undefined);
	assert.equal(h.revision(), revision);
	assert.deepEqual(viewOf(readPlan(h.plan).plan).tasks.map((task) => task.approved), [true, false]);
});

test("editing a task from Work moves to Plan without starting anything, and subsequent requests cannot edit source", async (t) => {
	const h = await harness(t);
	const revision = h.revision();
	h.state.choices = [HERE, /^1\. First/, "Edit task plan"];
	await h.settle("/pair --control menu");
	assert.equal(h.state.contracts.length, 0);
	assert.equal(h.revision(), revision);
	await h.say("Revise its brief.", [call("source", "write", { path: "x.txt", content: "no" })],
		[call("brief", "pair_plan_write", { kind: "task", id: "1", sections: { Task: "A revised brief." } })]);
	assert.equal(h.result("source").isError, true);
	assert.throws(() => h.read("x.txt"));
	assert.equal(h.result("brief").isError, false);
	assert.deepEqual(viewOf(readPlan(h.plan).plan).tasks.map((task) => task.approved), [false, true]);
	assert.equal(h.progress(), undefined);
});

test("older session names restore the same plan, task, view and without-plan settings", async (t) => {
	for (const view of ["planning", "progress"] as const) {
		const withoutPlan = emptyWork();
		withoutPlan.settings.driver = "user";
		const h = await harness(t, { editor: true, extensions: [(pi) => {
			pi.on("session_start", () => { pi.appendEntry("pi-pair", { on: true, spec: "flow", selection: "2", view, noSpec: withoutPlan }); });
		}] });
		if (view === "planning") {
			await h.say("Tighten it.", [call("brief", "pair_plan_write", { kind: "task", id: "2", sections: { Summary: "Tighter." } })]);
			assert.equal(h.result("brief").isError, false);
			assert.equal(h.progress("2"), undefined);
		} else {
			await h.say("Work on it.", [call("source", "write", { path: "x.txt", content: "yes" })]);
			assert.equal(h.read("x.txt"), "yes");
			assert.equal(h.progress("2").started, true);
			assert.equal(h.progress("1"), undefined);
		}
		h.state.choices = ["Work", "Without a plan", "Use this style"];
		await h.settle("/pair");
		await h.say("Guide me.", [call("source2", "write", { path: "y.txt", content: "no" })],
			[call("note", "pair_note", { path: "a.txt", start_line: 1, note: "A hint." })]);
		assert.equal(h.result("source2").isError, true);
		assert.equal(h.result("note").isError, false);
		assert.throws(() => h.read("y.txt"));
	}
});

test("the current plan cannot change while Pi works on it: opening another is refused and the request keeps its plan", async (t) => {
	const h = await harness(t);
	const hold = h.block("release");
	h.state.script = [hold.step];
	const running = h.session.prompt("Work on it.");
	await hold.entered;
	await h.session.prompt("/pair other");
	assert.ok(h.notices.some((notice) => /still working on the current plan/.test(notice)));
	assert.match(h.statuses.at(-1) ?? "", /Pair · flow ·/);
	assert.throws(() => h.read(".pi/pi-pair/specs/other.state.json"));
	hold.release();
	await running;
});

test("the first work request on a plan asks for the pairing style once: backing out sends nothing and keeps the words; browsing and planning never ask", async (t) => {
	const h = await harness(t, { style: false });
	h.state.choices = [HERE, /^1\. First/]; // Browsing to a task asks nothing.
	await h.settle("/pair --control menu");
	assert.equal(h.titles().some((title) => title.endsWith("Pairing style")), false);
	await h.say("Build it."); // The style page opens and is dismissed.
	await h.turn();
	assert.equal(h.state.contracts.length, 0);
	assert.equal(h.state.editorText, "Build it.");
	assert.equal(h.progress(), undefined);
	h.state.choices = [HERE, /^1\. First/, "Start task", `Who writes: Model${TOGGLE}`, "Use this style"]; // Enter cycles Model to User.
	await h.settle("/pair --control menu");
	assert.match(h.state.contracts[0], /^Pair request \d+: The user writes the code/); // The style chosen applies to the request it was asked for.
	assert.equal(readWork(h.work).styleChosen, true);
	const shown = h.titles().length;
	h.state.choices = [HERE, /^2\. Second/, "Start task"];
	await h.settle("/pair --control menu");
	await h.say("And a typed one.");
	assert.equal(h.state.contracts.length, 3);
	assert.deepEqual(h.titles().slice(shown), ["Pair › Options", "Pair › Work — flow", "Pair › Work — flow › Task 2"]); // Never asked again for this plan.

	const planning = await harness(t, { view: "plan", style: false });
	await planning.say("Tighten the plan.");
	assert.equal(planning.state.contracts.length, 1);
	assert.deepEqual(planning.titles(), []);
});

test("Options says where you are, then Home, Pairing style and Exit, with no text; Enter cycles a style choice in place, saves at once and starts nothing; TDD's Run tests is no dead end", async (t) => {
	const h = await harness(t);
	h.state.choices = ["← Back"];
	await h.settle("/pair --control menu");
	assert.deepEqual(h.titles(), ["Pair › Options"]); // From the composer, Back simply closes it.
	assert.deepEqual(h.state.menus[0].options, ["Work — flow", "────────", "Home", "Pairing style", "Exit Pair", "← Back"]);
	assert.equal(h.state.menus[0].title, "Pair › Options"); // The breadcrumb only.
	h.state.menus.length = 0;
	h.state.choices = [HERE, /^1\. First/, OPTIONS, "Pairing style", `Create tests: Only when asked${TOGGLE}`, `Create tests: With changes${TOGGLE}`, /^Run tests/, "← Back", "← Back"];
	await h.settle("/pair --control menu");
	assert.deepEqual(h.titles(), ["Pair › Options", "Pair › Work — flow", "Pair › Work — flow › Task 1", "Pair › Options", "Pair › Options › Pairing style",
		"Pair › Options › Pairing style", "Pair › Options › Pairing style", "Pair › Options › Pairing style", "Pair › Options", "Pair › Work — flow › Task 1"]);
	assert.deepEqual(readWork(h.work).settings, { ...defaultSettings(), create: "tdd" });
	assert.deepEqual(h.state.menus[4].options.slice(0, 6), ["Who writes: Model", "Learning explanations: Off", "Model pauses: After each small change", "────────", "Create tests: Only when asked", "Run tests: Before task hand-back"]
		.map((label) => label === "────────" ? label : label + TOGGLE));
	assert.ok(h.state.menus[7].options.includes("Run tests: After each change (set by TDD)")); // Fixed by TDD: no cycle mark.
	assert.ok(h.notices.some((notice) => /Before implementation \(TDD\) runs tests after each change/.test(notice)));
	assert.equal(h.state.contracts.length, 0);
});

test("a style change during a request applies from the model's next response", async (t) => {
	const h = await harness(t);
	h.state.gate = async () => { h.setSettings({ pauses: "task" }); };
	await h.say("Build it.", [call("look", "read", { path: "a.txt" })], [{ type: "text", text: "Done." }]);
	assert.match(h.state.contracts[0], /Stop after one coherent, reviewable piece of work/);
	assert.match(h.state.contracts[1], /Finish the task's work before stopping/);
});

/** A second approved plan, OTHER, beside flow: the same tasks under its own title, with its style chosen. */
function otherPlan(h: Awaited<ReturnType<typeof harness>>) {
	const { plan } = readPlan(h.plan), file = join(h.cwd, ".pi", "pi-pair", "specs", "other.state.json");
	writePlan(file, { ...plan, content: plan.content.replace("# Flow", "# Other") }, "new");
	writeWork(workFile(file), { ...emptyWork(), styleChosen: true });
}

test("returning to a plan says once what moved on since Pair last worked there, and the next request carries it once; nothing starts", async (t) => {
	const h = await harness(t);
	await h.say("Build it.", [call("make", "write", { path: "new.txt", content: "hello\n" })], [{ type: "text", text: "Paused." }]);
	await h.turn();
	assert.deepEqual(Object.keys(readWork(h.work).tracked), ["new.txt"]); // What the run changed, not everything it could read.
	h.write("new.txt", "the user's version\n");
	otherPlan(h);
	await h.settle("/pair other");
	await h.settle("/pair flow"); await h.turn();
	const calls = h.state.contracts.length;
	assert.equal(h.notices.filter((notice) => /^Since Pair last worked on flow: changed: new\.txt/.test(notice)).length, 1);
	await h.say("Carry on.");
	assert.equal(h.state.contracts.length, calls + 1); // Returning asked the model nothing.
	assert.match(h.state.contracts.at(-1)!, /Known since Pair last looked \(authorship unknown\):\nchanged: new\.txt/);
	await h.say("And again.");
	assert.doesNotMatch(h.state.contracts.at(-1)!, /Known since Pair last looked/);
	await h.settle("/pair other");
	await h.settle("/pair flow"); await h.turn();
	assert.equal(h.notices.filter((notice) => /^Since Pair last worked on flow/.test(notice)).length, 1); // Told already: not again.
});

test("a task handed back in an earlier session offers Check progress instead of a review it cannot show", async (t) => {
	const h = await harness(t);
	writeWork(h.work, { ...readWork(h.work), progress: { 1: { started: true, outcome: "ready" } } });
	h.state.choices = [HERE, /^1\. First/];
	await h.settle("/pair --control menu");
	const page = h.state.menus.at(-1)!;
	assert.match(page.title, /handed back in an earlier session[^\n]*Check progress/);
	assert.ok(page.options.includes("Check progress"));
	assert.equal(page.options.includes("Review changes"), false);
});

test("the session is named after a plan when work starts on it, never for planning; a Pair name follows the work, the user's own name stays", async (t) => {
	const planning = await harness(t, { view: "plan" });
	await planning.say("Tighten the plan.");
	assert.equal(planning.session.sessionManager.getSessionName(), undefined);

	const h = await harness(t);
	otherPlan(h);
	await h.say("Build it.");
	assert.equal(h.session.sessionManager.getSessionName(), "Flow");
	await h.settle("/pair other");
	assert.equal(h.session.sessionManager.getSessionName(), "Flow"); // Opening a plan is not working on it.
	await h.say("Work on the other one.");
	assert.equal(h.session.sessionManager.getSessionName(), "Other");
	h.session.setSessionName("My session");
	await h.settle("/pair flow");
	await h.say("Back to the first.");
	assert.equal(h.session.sessionManager.getSessionName(), "My session");
});

test("plans worked on in one session keep their own style and selected task: switching back restores them and starts nothing", async (t) => {
	const h = await harness(t);
	otherPlan(h);
	h.setSettings({ driver: "user" });
	h.state.choices = [HERE, /^2\. Second/, "Start task"];
	await h.settle("/pair --control menu");
	assert.match(h.state.contracts.at(-1)!, /^Pair request \d+: The user writes the code[\s\S]*Selected task 2: Second/);
	await h.settle("/pair other");
	await h.say("Work on it.");
	assert.match(h.state.contracts.at(-1)!, /^Pair request \d+: The model writes the code[\s\S]*Selected task 1: First/);
	const calls = h.state.contracts.length;
	await h.settle("/pair flow");
	assert.equal(h.state.contracts.length, calls);
	await h.say("Next step.");
	assert.match(h.state.contracts.at(-1)!, /^Pair request \d+: The user writes the code[\s\S]*Selected task 2: Second/);
});

test("a planning step that saves nothing leaves the composer for the reply; the reply that saves comes back to the page", async (t) => {
	const h = await harness(t, { view: "plan" });
	h.state.choices = [HERE, /^1\. First/, "Discuss task"];
	h.state.inputs = ["Use the linked issue."];
	await h.say("/pair --control menu", [call("look", "bash", { command: "echo issue text" })], [{ type: "text", text: "Please paste the issue." }]);
	await h.turn();
	assert.equal(h.result("look").isError, false); // The shell runs for planning, under the user's own permissions.
	assert.ok(h.state.tools[0].includes("bash"));
	assert.deepEqual(h.titles(), ["Pair › Options", "Pair › Plan — flow", "Pair › Plan — flow › Task 1"]); // Not reopened over the composer.
	assert.ok(h.notices.some((notice) => /^Nothing was saved to the plan: reply here/.test(notice)));
	const shown = h.titles().length;
	await h.say("Here it is: retry on failure.", [call("w", "pair_plan_write", { kind: "task", id: "1", sections: { Summary: "Retry on failure." } })]);
	await h.turn();
	assert.deepEqual(h.titles().slice(shown), ["Pair › Plan — flow › Task 1"]);
});

test("while a page of the plan is open the status strip leaves out what its breadcrumb says, and says it all again once the menus close", async (t) => {
	const h = await harness(t);
	const full = "Pair · flow · Work · Task 1 · model writes";
	h.state.choices = [HERE, /^1\. First/];
	await h.settle("/pair --control menu");
	const shown = h.statuses.slice(h.statuses.lastIndexOf(full, -2));
	assert.ok(shown.includes("Pair · model writes")); // On the plan's pages: the breadcrumb names the plan, and they list or are its tasks.
	assert.equal(h.statuses.at(-1), full); // Nothing on screen says it any more.
	await h.say("Build it.", [call("report", "pair_report", { status: "implemented", summary: "Done.", checks: "None run." })]);
	h.state.choices = ["Review changes"];
	await h.turn();
	assert.ok(h.statuses.includes("Pair · flow · Work · model writes")); // The hand-back page names the task only.
});

test("guidance asked for in the chat is shown in the editor when its request ends; a reply updates its note without moving focus", async (t) => {
	const h = await harness(t, { editor: true });
	h.setSettings({ driver: "user" });
	await h.say("Where do I start?", [call("n", "pair_note", { path: "a.txt", start_line: 1, note: "Start here." })]);
	await h.turn();
	assert.deepEqual(h.state.views.filter(([kind]) => kind === "notes_show").length, 1);
	const [note] = Object.values(readWork(h.work).notes);
	await h.say("Show me the note again.", [call("r", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "Begin here." })]);
	await h.turn();
	assert.equal(h.result("r").isError, false);
	assert.deepEqual(h.state.views.filter(([kind]) => kind === "notes_show").length, 2); // Revised from the chat: shown again.
	await h.say("Just explain it in words.");
	assert.deepEqual(h.state.views.filter(([kind]) => kind === "notes_show").length, 2); // No note, nothing to show.
	const prepared = await h.noteAction({ phase: "prepare", plan: "flow", note: note.id });
	h.state.script = [[call("reply", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "Begin at the top." })]];
	assert.deepEqual(await h.noteAction({ phase: "submit", plan: "flow", note: note.id, token: prepared.token, text: "Why here?",
		context: { path: "a.txt", start_line: 1, end_line: 1, text: "before", unsaved: false } }), { ok: true });
	await h.turn();
	assert.equal(h.result("reply").isError, false);
	assert.deepEqual(h.state.views.filter(([kind]) => kind === "notes_show").length, 2); // A reply changes the note in place.
});
