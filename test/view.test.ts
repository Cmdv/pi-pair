/** Headless render-and-key paths, using the real view and Pi lifecycle rather than the replaced menu model. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import * as store from "../src/core/runtime-store.ts";
import { findTask, writeTask } from "../src/core/plan.ts";

test("the native prompt owns focus and destination cues, not the Pair footer", async (t) => {
	const h = await harness(t, { seed: false }); h.key("c");
	for (const [key, cue] of [["i", "Esc Back"], [KEY.esc, "i Write"]]) {
		h.key(key);
		for (const width of [38, 42, 64, 80, 129, 130]) {
			assert.ok(h.text(width).includes(`${cue} · Send to Chat`), "native prompt keeps its focus cue and destination");
			assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
			assert.ok(!h.draw(width).join("\n").includes(cue), "Pair does not duplicate prompt hints");
		}
	}
	h.key("h"); h.key("f"); assert.match(h.text(), /to filter/);
	h.key(KEY.esc); h.key("k"); assert.match(h.text(), /Everywhere/);
	assert.deepEqual(h.errors, []);
});

test("launch starts in Pair; native Chat preserves routing, prompt focus and native scrolling", async (t) => {
	const h = await harness(t, { pairOn: false, startPair: true, editor: true, seed: false });
	await until(() => h.state.focus.at(-1) === true, "startup navigation");
	assert.match(h.text(), /i Write/);
	h.key("i"); assert.match(h.text(), /Esc Back/);
	await until(() => h.state.focus.at(-1) === false, "explicit composer focus");
	assert.equal(h.key("a"), false);
	const blocked = h.block("release"); h.state.script = [blocked.step];
	const running = h.session.prompt("Open Chat from Home");
	try {
		await blocked.entered;
		assert.match(h.text(), /\[Chat\]/); assert.match(h.text(), /Esc Back/);
		await h.session.prompt("Queued follow-up");
		assert.equal(h.state.focus.at(-1), false);
	} finally { blocked.release(); await running; await h.turn(); }
	await h.say("Markdown", [{ type: "text", text: "**Bold answer**\n\n```ts\nconst answer = 42;\n```" }]);
	assert.match(h.text(), /Bold answer/); assert.doesNotMatch(h.text(), /\*\*Bold answer\*\*/);
	await h.say("Read a missing file", [call("missing", "read", { path: "missing.txt" })]);
	assert.match(h.text(), /missing\.txt/); assert.equal(h.result("missing").isError, true);
	assert.doesNotMatch(h.text(), /⇥ expand|⇥ collapse/);
	await h.say("Long reply", [{ type: "text", text: Array.from({ length: 70 }, (_, i) => `Reply line ${i}`).join("\n\n") }]);
	const header = h.draw().slice(0, 3); h.key(KEY.focus);
	assert.deepEqual(h.draw().slice(0, 3), header, "only the prompt fades, never Pair");
	assert.equal(h.mouse({ type: "wheel", x: 5, y: 8, wheelDelta: -6 }), undefined, "Pi owns the native body wheel");
	const bottom = h.text(); h.screen.getPrimaryScrollView().scrollBy(-10);
	assert.notEqual(h.text(), bottom); h.screen.getPrimaryScrollView().scrollToEnd(); assert.match(h.text(), /Reply line 69/);
	assert.deepEqual(h.errors, []);
});

test("Chat's c key takes priority over actions; Close plan has a shortcut inside More", async (t) => {
	const h = await harness(t, { place: "plan" });
	h.key("c"); assert.match(h.text(), /\[Chat\]/); assert.notEqual(h.plan().closed, true);
	h.key("p"); h.key("m"); assert.match(h.text(), /Plan actions/); h.key("e"); await h.turn(); await h.pick("Close Plan", true); assert.equal(h.plan().closed, true);
});

test("native tool content has no duplicate Pair expansion controls or body mouse capture", async (t) => {
	const h = await harness(t, { seed: false });
	await h.say("Read the file", [call("clickable", "read", { path: "a.txt" })]);
	assert.match(h.text(), /before/); assert.doesNotMatch(h.text(), /⇥ expand|⇥ collapse/);
	h.key("i"); const y = h.text().split("\n").findIndex((line) => line.includes("a.txt")); assert.ok(y >= 3);
	assert.equal(h.mouse({ type: "click", button: "left", x: 120, y }), undefined);
	assert.equal(h.key(KEY.tab), false, "completion belongs to the native prompt");
	assert.equal(h.key("a"), false, "body clicks do not silently give Pair navigation focus");
	h.key(KEY.esc); assert.equal(h.key("\x0f"), false, "native tool expansion shortcut passes through");
	assert.deepEqual(h.errors, []);
});

test("multiline tool summaries cannot spill into the footer or prompt while scrolling", async (t) => {
	const h = await harness(t, { seed: false });
	await h.say("Run a multiline command", [call("multiline", "bash", { command: "printf\t'first line\\nsecond line\\n'\nprintf 'done\\n'\nfalse" })]);
	assert.equal(h.result("multiline").isError, true);
	const validRows = () => {
		const rows = h.draw();
		assert.ok(rows.every((line) => !/[\t\r\n]/.test(line)), "every returned row is exactly one physical terminal row");
		assert.ok(rows.every((line) => visibleWidth(line) <= 130));
		assert.match(h.text(), /Send to Chat/);
	};
	validRows(); h.key("i"); validRows(); h.key(KEY.focus); validRows();
	h.key(KEY.tab); validRows();
	h.resize(14); h.draw(); h.mouse({ type: "wheel", x: 5, y: 6, wheelDelta: -4 }); validRows();
	h.mouse({ type: "wheel", x: 5, y: 6, wheelDelta: 20 }); validRows();
	assert.deepEqual(h.errors, []);
});

test("i opens the prompt, Esc returns with its draft, and hidden Pair leaves both cancellation keys alone", async (t) => {
	const h = await harness(t, { seed: false });
	h.state.editorText = "my unsent draft";
	assert.equal(h.key("\x1f"), false); // Pi's Ctrl+-/undo is never taken as Ctrl+/.
	h.key("/"); assert.doesNotMatch(h.text(), /Esc Back/, "slash does not open the prompt");
	assert.equal(h.key("i"), true);
	assert.match(h.text(), /Esc Back/); assert.equal(h.state.editorText, "my unsent draft");
	assert.equal(h.key(KEY.esc), true);
	assert.match(h.text(), /i Write/);
	h.key("k"); assert.match(h.text(), /Everywhere/); h.key(KEY.esc);
	assert.equal(h.key(KEY.esc), true, "Esc on Home stays in Pair");
	assert.equal(h.key(KEY.esc), true, "a second Esc cannot reach Pi's abort or session tree");
	h.key(KEY.focus); assert.doesNotMatch(h.text(), /Esc Back/, "Shift+Esc remains an alias");
	h.key("i"); h.key(KEY.toggle);
	assert.equal(h.shown(), false);
	for (const key of [KEY.esc, "\x03", KEY.focus, "h"]) assert.equal(h.key(key), false);
	h.key(KEY.toggle); assert.equal(h.shown(), true); assert.match(h.text(), /i Write/);
	assert.equal(h.state.editorText, "my unsent draft");
	assert.deepEqual(h.errors, []);
});

test("focus reports follow composing, filters, modals and hidden Chat; sending never changes focus", async (t) => {
	const h = await harness(t, { editor: true, place: "plan" });
	const navigation = async (value: boolean) => until(() => h.state.focus.at(-1) === value, `navigation ${value}`);
	await navigation(true);
	h.state.editorText = "retained draft";
	h.key("i"); await navigation(false);
	for (const escape of [KEY.esc, "\x1b[27u", KEY.focus, "\x1b[27;2;27~", "\x1b[27;2:1u"]) {
		assert.equal(h.key(escape), true); await navigation(true);
		assert.equal(h.state.editorText, "retained draft");
		h.key("i"); await navigation(false);
	}
	h.key(KEY.focus); await navigation(true);
	h.key("b"); h.key("f"); await navigation(false); h.key("i");
	assert.doesNotMatch(h.text(), /Esc Back/, "i remains literal filter input");
	h.key(KEY.esc); await navigation(true);
	h.key("k"); await navigation(false); h.key(KEY.esc); await navigation(true);
	h.key(KEY.toggle); await navigation(false); h.key(KEY.toggle); await navigation(true);
	h.key(KEY.focus); await navigation(true);
	const blocked = h.block("release");
	h.key("i"); h.state.script = [blocked.step];
	const running = h.session.prompt("Discuss the plan");
	try {
		await blocked.entered; await navigation(false);
		assert.match(h.text(), /Esc Back/, "sending stays in the composer");
		await h.session.prompt("Queue another message"); await navigation(false);
		assert.match(h.text(), /Esc Back/, "queueing also stays in the composer");
		h.key(KEY.focus); await navigation(true);
		assert.equal(h.key(KEY.esc), true, "a running model does not receive Escape from Pair navigation");
		assert.equal(h.key(KEY.esc), true, "Escape stays in Pair even after reaching the list");
		h.key("i"); await navigation(false);
		assert.equal(h.key(KEY.esc), true, "Escape in the prompt returns to Pair, not Pi's abort");
		await navigation(true); assert.equal(h.session.isIdle, false, "Escape never stops the model");
		h.key("i"); await navigation(false);
	} finally { blocked.release(); await running; await h.turn(); }
	await navigation(false);
	assert.match(h.text(), /Esc Back/, "finishing does not steal composer focus either");
	assert.deepEqual(h.errors, []);
});

test("the overlay follows Pi's chat rows and empty spacer, survives narrow/short resizes, and leaves status rows visible", async (t) => {
	const h = await harness(t);
	for (const place of ["h", "p", "w", "l", "c", "o"]) {
		h.key(place);
		for (const width of [42, 64, 80, 100, 130]) for (const rows of [8, 16, 30, 48]) {
			h.resize(rows); const lines = h.draw(width);
			assert.ok(lines.length >= rows && lines.length <= rows + 1, `native blank dock spacer: ${place} ${width}×${rows} gave ${lines.length}`);
			assert.ok(lines.every((line) => visibleWidth(line) <= width));
		}
	}
	h.resize(20, [...Array(23).fill(" "), "a status message"]);
	assert.equal(h.draw().length, 23, "Pair takes only the blank rows before the dock's status");
	h.resize(8); assert.match(h.text(), /Pi needs the room/);
});

test("a fresh project's New plan form makes real indexed tasks; filters belong to their lists and Escape clears them", async (t) => {
	const h = await harness(t, { seed: false });
	assert.match(h.text(), /Nothing here yet/); assert.equal(store.entries(h.cwd).length, 0);
	h.click("New plan");
	for (const ch of "New design") h.key(ch);
	h.key(KEY.tab);
	for (const ch of "Build it from the prototype.") h.key(ch);
	h.key(KEY.enter); await h.turn();
	assert.equal(h.state.contracts.length, 0); assert.equal(store.entries(h.cwd).length, 1);
	assert.match(store.entries(h.cwd)[0].id, /^[a-f0-9-]{36}$/);
	await h.say("Outline the first task", [call("tasks", "pair_plan_write", { kind: "tasks", names: ["Real task"] })], [call("text", "pair_plan_write", { kind: "task", id: "1", text: "Use the actual data.", questions: [{ q: "Keep a question?", options: ["Yes", "No"] }] })]);
	assert.equal(h.result("tasks").isError, false); assert.equal(h.result("text").isError, false);
	assert.match(h.text(), /Real task/);
	h.click("1  Real task"); assert.match(h.text(), /Use the actual data/); assert.match(h.text(), /Keep a question/);
	h.key(KEY.esc); h.key(KEY.esc); h.key("f");
	for (const ch of "missing") h.key(ch);
	assert.match(h.text(), /No matches/);
	h.key(KEY.esc); assert.match(h.text(), /New design/);
	h.key("h"); assert.doesNotMatch(h.text(), /filter: missing/);
	assert.deepEqual(h.errors, []);
});

test("foreign extension dialogs receive keys and restore the view's focus without replacing or losing the draft", async (t) => {
	const h = await harness(t, { editor: true, extensions: [(pi) => pi.registerCommand("foreign", { description: "A dialog", handler: async (_args, ctx) => { await ctx.ui.custom(() => ({ invalidate() {}, render: () => ["Other extension"] })); } })] });
	h.state.editorText = "retained";
	const dialog = h.session.prompt("/foreign");
	await until(() => h.state.focus.at(-1) === false, "dialog disables Emacs leader");
	for (const key of ["h", KEY.focus, KEY.esc, "\x03"]) assert.equal(h.key(key), false);
	h.finishDialog(); await dialog; await h.turn();
	await until(() => h.state.focus.at(-1) === true, "dialog restores Emacs leader");
	assert.doesNotMatch(h.text(), /Esc Back/);
	assert.equal(h.key("h"), true); assert.equal(h.state.editorText, "retained");
});

test("profile options are explicitly scoped, preserve the native draft and never send a request", async (t) => {
	const h = await harness(t); h.state.editorText = "keep these words"; const original = structuredClone(h.record());
	h.key("o"); assert.match(h.text(), /Choose scope/); assert.doesNotMatch(h.text(), /Create tests/); h.key(KEY.esc);
	assert.equal(h.state.editorText, "keep these words"); assert.deepEqual(h.record(), original); assert.equal(h.state.contracts.length, 0);
	h.key("o"); await h.pick("This Work"); h.key("2"); await h.pick("Before implementation (TDD)");
	assert.equal(h.record().profile.create, "tdd"); assert.equal(h.record().profile.run, "handback"); assert.match(h.text(), /Fixed by TDD/);
	await h.pick("Only when asked", true); assert.equal(h.record().profile.run, "handback"); await h.pick("With changes");
	assert.equal(h.record().profile.run, "handback"); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "keep these words");
	h.key(KEY.esc); await h.say("An explicit conceptual request"); assert.equal(h.state.contracts.length, 1); assert.deepEqual(h.errors, []);
});

test("review modals use the open editor diff without duplicating code or generic navigation tips, and retain a terminal fallback", async (t) => {
	for (const failed of [false, true]) await t.test(failed ? "failed preview" : "editor preview", async (t) => {
		const h = await harness(t, { editor: true });
		await h.say("Replace it", [call("review-read", "read", { path: "a.txt" })], [call("review-write", "write", { path: "a.txt", content: "UNIQUE_REVIEW_AFTER\n" })]);
		if (failed) h.state.bridgeGate = async (method) => { if (method === "diff") throw new Error("Preview unavailable"); };
		await h.pick("View changes"); const text = h.text();
		assert.match(text, /Review changes/); assert.match(text, /a.txt/); assert.match(text, /Continue/); assert.match(text, /Close/);
		assert.doesNotMatch(text, /↑↓ choose|←→ page|Enter opens|Esc closes/);
		if (failed) {
			assert.match(text, /before/); assert.match(text, /UNIQUE_REVIEW_AFTER/);
			assert.ok(h.notices.some((notice) => notice.includes("review the proposed diff in Pi instead")));
		} else {
			assert.match(text, /Review the diff in your editor/); assert.doesNotMatch(text, /before|UNIQUE_REVIEW_AFTER/);
			h.key(KEY.right); assert.equal(h.text(), text, "a compact review needs no horizontal paging");
		}
		h.key(KEY.esc); await h.turn();
		assert.equal(h.state.views.some(([method]) => method === "diff_close"), !failed); assert.deepEqual(h.errors, []);
	});
});

test("terminal reviews and Keys open at the top, page with arrows, and do not snap back during wheel scrolling", async (t) => {
	const h = await harness(t);
	h.write("a.txt", Array.from({ length: 80 }, (_, i) => `BEFORE ${i}`).join("\n"));
	await h.say("Replace the file", [call("read", "read", { path: "a.txt" })], [call("write", "write", { path: "a.txt", content: Array.from({ length: 80 }, (_, i) => `AFTER ${i}`).join("\n") })]);
	h.resize(16); await h.pick("View changes");
	assert.match(h.text(), /Review changes/); assert.match(h.text(), /BEFORE 0/);
	h.key(KEY.right); const page = h.text(); assert.match(page, /BEFORE/); assert.doesNotMatch(page, /Review changes/);
	h.mouse({ type: "wheel", x: 60, y: 7, wheelDelta: -4 }); const scrolled = h.text();
	assert.notEqual(scrolled, page); assert.equal(h.text(), scrolled, "repainting does not jump to the bottom button");
	h.key(KEY.down); assert.match(h.text(), /Continue/);
	h.mouse({ type: "click", button: "left", x: 1, y: 3 });
	assert.match(h.text(), /Continue/, "a click outside the modal cannot navigate the page beneath");
	h.key(KEY.esc); await h.turn(); assert.equal(h.state.views.some(([method]) => method === "diff_close"), false);
	h.key("k"); assert.match(h.text(), /Here/); h.key(KEY.right); h.key(KEY.right); assert.match(h.text(), /Close/);
	h.key(KEY.left); assert.doesNotMatch(h.text(), /Close/);
	assert.deepEqual(h.errors, []);
});

test("inline closed rows keep their collection filter and wheel does not wrap", async (t) => {
	const h = await harness(t, { seed: false });
	await h.edit(async (storage) => { for (let i = 0; i < 40; i++) { const work = (await storage.createWork({ title: `Extra ${String(i).padStart(2, "0")}` })).value; await storage.updateWork({ workId: work.id, revision: work.revision }, { status: "closed" }); } });
	h.resize(18); h.key("w"); assert.match(h.text(), /Closed\s+40/);
	h.key(KEY.down); h.key(KEY.down); assert.match(h.text(), /Extra 01/, "keyboard follows document rows before the fixed footer");
	h.mouse({ type: "wheel", x: 60, y: 7, wheelDelta: 1000 }); const bottom = h.text(); assert.match(bottom, /Extra 39/, "wheel reaches the final inline row");
	h.mouse({ type: "wheel", x: 60, y: 7, wheelDelta: 1000 }); assert.equal(h.text(), bottom);
	h.key("f"); for (const ch of "extra 17 work") h.key(ch); h.key(KEY.enter);
	assert.match(h.text(), /Extra 17/); assert.match(h.text(), /1 of 40/);
	h.key(KEY.esc); h.mouse({ type: "wheel", x: 60, y: 7, wheelDelta: -1000 }); assert.match(h.text(), /Closed\s+40/); h.key("h");
	assert.match(h.text(), /Library/); assert.deepEqual(h.errors, []);
});

test("a different subject uses a fresh session; returning restores local dialogue without native-session authority", async (t) => {
	const h = await harness(t); await h.say("Keep the original conversation"); const first = h.session.sessionFile!, saved = structuredClone(h.record());
	const other = await store.createPlan(h.cwd, "Other", "Only the other plan.");
	h.key("h"); h.click("Other"); assert.equal(h.session.sessionFile, first, "previewing does not adopt the Plan"); h.click("Edit plan");
	await until(() => h.session.sessionFile !== first && h.shown(), "new subject session"); await h.turn();
	h.key(KEY.focus); h.key("p"); assert.match(h.text(), /Only the other plan/); await h.say("Discuss the other plan");
	await h.command(`/pair:start --session ${JSON.stringify({ id: h.workId })}`); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	assert.notEqual(h.session.sessionFile, first); assert.equal(h.session.messages.length, 0); assert.match(h.text(), /Keep the original conversation/);
	assert.deepEqual(h.record(), saved); assert.equal(h.snapshot().plans[other.id].title, "Other"); assert.deepEqual(h.errors, []);
});

test("a new work opens its own session ready for the first prompt, without sending its name", async (t) => {
	const h = await harness(t); await h.say("Previous subject"); const first = h.session.sessionFile, calls = h.state.contracts.length;
	h.key("h"); h.click("New work"); for (const ch of "Work title") h.key(ch);
	h.click("Without a plan"); h.click("Continue to profile"); h.click("Create Work");
	await until(() => h.session.sessionFile !== first && h.text().includes("Write your first prompt"), "new work ready"); await h.turn();
	const entry = store.entries(h.cwd).find((item) => !item.onPlan)!;
	assert.equal(entry.title, "Work title"); assert.equal(entry.kind, "work");
	assert.equal(h.state.contracts.length, calls); assert.equal(h.session.messages.filter((message) => message.role === "user").length, 0);
	await h.say("My actual first request\nKeep this second line too.");
	assert.equal(h.state.contracts.length, calls + 1); assert.match(h.text(), /Keep this second line too/);
	assert.deepEqual(h.errors, []);
});

test("failed question saves leave answers open and a useful error, with no unhandled asynchronous rejection", async (t) => {
	const h = await harness(t, { editor: true, place: "plan", approved: [] });
	const plan = h.plan(); await store.savePlan(h.cwd, h.planId, writeTask(plan, "1", { questions: [...plan.tasks[0].questions, { q: "Another decision?", options: ["Yes", "No"] }] }), plan.revision);
	h.click("1  First"); h.key("1"); h.click("Yes");
	h.state.dirty = true; await h.pick("Send answers");
	assert.equal(findTask(h.plan(), "1")!.questions.find((q) => q.q === "Another decision?")!.answer, undefined);
	assert.match(h.text(), /unsaved/); assert.deepEqual(h.errors, []);
});

test("model and saved text cannot put terminal controls into pages, labels or question modals", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const escape = "\x1b]52;c;Y2xpcGJvYXJk\x07", plan = h.plan();
	await store.savePlan(h.cwd, h.planId, writeTask(plan, "1", { name: `Name${escape}`, text: `Paragraph${escape}`, questions: [...plan.tasks[0].questions, { q: `Question${escape}`, options: [`Choice${escape}`, "Other choice"] }] }), plan.revision);
	h.draw(); h.click("1  Name");
	assert.ok(!h.draw().join("\n").includes("]52;"));
	h.key("1"); assert.ok(!h.draw().join("\n").includes("]52;"));
	assert.match(h.text(), /Choice/); assert.deepEqual(h.errors, []);
});
