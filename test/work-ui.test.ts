/** Handbacks, native follow-ups and explicit Work-local acceptance. */
import { seedOutline } from "./workspace-fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { defaultProfile } from "../src/core/work/profile.ts";
import { SPIN } from "../src/view/theme/paint.ts";
import { reviewActions } from "./fixtures/ui-completion.ts";
import { call, harness, KEY, textOf, until } from "./fixtures/shell.ts";

for (const driver of ["model", "user"] as const) test(`${driver} footer uses the saved Work profile and opening stays passive`, async (t) => {
	const h = await harness(t); await h.setSettings({ driver });
	assert.match(h.text(80).split("\n").find(line => line.includes("Build Work")) ?? "", driver === "user" ? /Build Work · User writes/ : /Build Work · Model writes/);
	assert.match(h.text(), /begin task/); assert.doesNotMatch(h.text(), /Write first prompt|Talk about this task here|collect on the right/); assert.equal(h.state.contracts.length, 0);
	assert.ok(Object.values(h.record().contexts).every((context) => !context.participates));
	await h.say("Discuss this task without implementation");
	assert.match(h.state.contracts.at(-1)!, new RegExp(`Driving: ${driver === "model" ? "Model drives" : "You drive"}`));
	assert.doesNotMatch(h.text(), /\bContinue\b|\bMore\b|Mark blocker resolved/);
	assert.equal(/mark task completed/.test(h.text()), driver === "user");
	for (const width of [38, 42, 64, 80, 130]) for (const rows of [12, 30]) {
		h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	}
	assert.deepEqual(h.errors, []);
});

test("the Work task rail keeps the running status on its owner while browsing another task", async t => {
	const h = await harness(t), gate = h.block("release");
	h.state.script = [gate.step];
	const running = h.session.prompt("Keep working on the first task");
	const rail = (width: number) => h.draw(width).map(stripTerminalSequences).filter(line => line.includes("┆")).map(line => line.split("┆")[0]).join("\n");
	const glyph = (width: number) => {
		const text = rail(width), marks = text.match(new RegExp(`[${SPIN}]`, "gu")) ?? [];
		assert.equal(marks.length, 1, text);
		assert.match(text, new RegExp(`[${SPIN}]\\s*1`), "the running glyph belongs to task 1");
		return marks[0];
	};
	try {
		await gate.entered;
		const saved = h.snapshot(), requests = h.state.contracts.length;
		glyph(130);
		h.click("2 Second");
		for (const width of [130, 80]) glyph(width);
		assert.match(rail(130), /2 Second[^\n]*\n[^\n]*Not started/);
		assert.deepEqual(h.snapshot(), saved, "rendering and browsing do not change task progress or the request owner");
		assert.equal(h.state.contracts.length, requests); assert.equal(h.session.isIdle, false);
	} finally { gate.release(); await running; await h.turn(); }
	assert.doesNotMatch(rail(130), new RegExp(`[${SPIN}]`), "settlement clears the running indicator");
	assert.deepEqual(h.errors, []);
});

test("linked Plan browsing is passive and cancelling its first interaction sends no request", async (t) => {
	const h = await harness(t), before = structuredClone(h.plan()), history = h.work().history;
	const conversation = h.session.sessionFile;
	h.key("p"); assert.match(h.text(), /Flow  Plan/); assert.match(h.text(), /manage plan/);
	assert.equal(h.session.sessionFile, conversation); assert.match(h.text(), /new task/); assert.match(h.text(), /Send to Plan/);
	h.click(`1  ${before.tasks[0].name}`); assert.match(h.text(), /Questions[─ ]+1 of 1 answered/);
	assert.doesNotMatch(h.text(), /Send to Task|Approve task|Answer questions/);
	const delivered = h.state.contracts.length;
	await h.say("A normal Chat question", [{ type: "text", text: "A normal Chat answer" }]);
	assert.match(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, delivered);
	await h.pick("Cancel"); assert.equal(h.state.editorText, "A normal Chat question");
	assert.equal(h.state.seen.length, 0);
	assert.deepEqual(h.plan(), before); assert.deepEqual(h.work().history, history); assert.deepEqual(h.errors, []);
});

test("acceptance waits while a request runs; the handback points to its Interval and never accepts itself", async (t) => {
	const h = await harness(t, { editor: true }), gate = h.block("release", [call("write", "write", { path: "a.txt", content: "finished change\n" })]);
	h.state.script = [[call("read", "read", { path: "a.txt" })], gate.step, [call("ready", "pair_report", { status: "implemented", summary: "Finished the change.", checks: "No checks needed", commitMessage: "feat: finish the change", changes: [{ path: "a.txt", why: "The requested change" }] })]];
	const running = h.session.prompt("Make a change");
	try {
		await gate.entered; assert.match(h.text(), /1 First/); assert.match(h.text(), /manage work/); assert.doesNotMatch(h.text(), /mark task completed/);
		const requests = h.state.contracts.length; h.key("a"); h.key("c"); h.key("n");
		assert.ok(!h.record().completedTasks?.includes("1")); assert.equal(h.state.contracts.length, requests, "busy shortcuts cannot complete or continue the task");
	}
	finally { gate.release(); await running; await h.turn(); }
	assert.match(h.text(), /mark task completed/); assert.doesNotMatch(h.text(), /review changes|view changes|see changes/i);
	assert.match(h.text(), /Review[\s\S]*Changed files → Interval[\s\S]*Checks[\s\S]*Commit message/);
	assert.match(h.text(), /I’ve finished the work on this task\./);
	assert.doesNotMatch(h.text(), /╌╌ Next/);
	assert.match(textOf(h.result("ready")), /^Commit message:\n/);
	assert.doesNotMatch(h.text(), /Task implementation|Awaiting your acceptance|Check progress/);
	const side = h.draw().map((line) => stripTerminalSequences(line).split("┆").at(-1)).join("\n");
	assert.match(side, /1\/1  <  >[\s\S]*Changed files\s*\n ~ a\.txt\s+\+1 −1/, "file rows keep their status and recorded line delta");
	assert.equal(h.state.views.filter(([method]) => method === "diff").length, 0, "passive presentation opens no editor preview");
	assert.ok(!h.record().completedTasks?.includes("1")); assert.equal(h.record().status, "open"); assert.deepEqual(h.errors, []);
});

const said = (text: string) => ({ type: "text", text });
const note = (id: string, title: string, kind = "explain") => [call(id, "pair_card", { path: "a.txt", start_line: 1, text: `# ${title}\nAbout the ${title.toLowerCase()}.`, kind })];
const handback = (id: string, summary: string) => [call(id, "pair_report", { status: "implemented", summary, checks: "No checks needed", commitMessage: `feat: ${summary.toLowerCase()}`, changes: [{ path: "a.txt", why: summary }] })];
type Harness = Awaited<ReturnType<typeof harness>>;
/** Each lane's text: the right panel after the last divider, the centre before it. */
const lanes = (h: Harness) => {
	const rows = h.draw().map(stripTerminalSequences);
	return { side: rows.map((line) => line.includes("┆") ? line.split("┆").at(-1)!.trimEnd() : "").join("\n"), centre: rows.map((line) => { const parts = line.split("┆"); return (parts.at(-2) ?? "").trimEnd(); }).join("\n") };
};
/** Click the Interval's < or > arrow. */
function page(h: Harness, arrow: "<" | ">") {
	const rows = h.draw().map(stripTerminalSequences), y = rows.findIndex((line) => /\d+\/\d+  <  >/.test(line));
	const x = rows[y].lastIndexOf("┆") + 1 + rows[y].split("┆").at(-1)!.indexOf(`  ${arrow}`) + 2;
	h.mouse({ type: "click", button: "left", x, y });
}

for (const driver of ["model", "user"] as const) for (const kind of ["goal", "task"] as const) {
	test(`${kind}-led Build, ${driver === "model" ? "Model drives" : "You drive"}: an older interval opens its recorded diff and exact card, and one Back returns to the row that opened it`, async (t) => {
		// The model-driven run shows diffs in a connected editor; the other has none, so they show in Pair.
		const editor = driver === "model", review = reviewActions(t), h = await harness(t, { editor, ...(kind === "goal" ? { seed: false } : {}) });
		let workId = h.workId;
		if (kind === "goal") {
			workId = (await h.edit((s) => s.createWork({ title: "Solo build", profile: defaultProfile() }))).value.id;
			await h.command(`/pair:start --session ${JSON.stringify({ id: workId })}`); h.key(KEY.focus); h.key("w");
		}
		const record = () => h.snapshot().works[workId], plan = kind === "task" ? structuredClone(h.plan()) : undefined;
		// The model makes the changes and cards; with You drive the same Work is then reviewed by you.
		await h.say("First change", [call("r1", "read", { path: "a.txt" })], [call("w1", "write", { path: "a.txt", content: "first\n" })], note("c1", "Older note"), note("c2", "Newer note", "guidance"), handback("rep1", "First change."));
		await h.say("Second change", [call("r2", "read", { path: "a.txt" })], [call("w2", "write", { path: "a.txt", content: "second\n" })], note("c3", "Latest note"), handback("rep2", "Second change."));
		if (driver === "user") await h.edit((s) => s.updateWork({ workId, revision: record().revision }, { profile: { ...record().profile, driver } }));
		const id = (call: string): string => h.result(call).details.card.id, older = id("c1"), newer = id("c2"), latest = id("c3");
		const requests = h.state.contracts.length, diffs = () => h.state.views.filter(([method]) => method === "diff");
		// The latest interval shows first: its files, then the cards it made.
		let { side, centre } = lanes(h);
		assert.match(side, /Interval [─━]+\]\n 2\/2  <  >/); assert.match(side, /Changed files\n ~ a\.txt\s+\+1 −1[\s\S]*Cards \(1\)\n Latest note/);
		assert.doesNotMatch(side, /Older note|Newer note/, "an interval lists only its own cards");
		assert.match(centre, /(?:Work chat|First) [─━]+ Ready for review/); assert.doesNotMatch(centre, /╌╌ Activity|Changes ready for your review/);
		// < pages to the older interval, which lists both its cards, newest first.
		await h.changes(); h.key("<"); await h.turn(); ({ side } = lanes(h));
		assert.match(side, / 1\/2  <  >/); assert.match(side, /Cards \(2\)\n Newer note[^\n]*\n Older note/); assert.doesNotMatch(side, /Latest note/);
		assert.match(side, /▌~ a\.txt/, "the keys land on the interval's first file"); assert.equal(diffs().length, 0, "moving to a file opens nothing");
		// A click on the file opens the diff recorded for this interval; Esc returns to that file.
		const preview = async (gesture: () => void, expected: string) => {
			if (editor) await review("diff", gesture);
			else { gesture(); await until(() => lanes(h).side.includes(expected), "local diff contents"); }
		};
		const close = async () => {
			if (editor) await review("diff_close", () => h.key(KEY.esc));
			else h.key(KEY.esc);
		};
		await preview(() => h.click("~ a.txt"), "first");
		if (editor) { const [, args] = diffs().at(-1)!; assert.equal(args.files[0].before, "before\n"); assert.equal(args.files[0].after, "first\n"); }
		else { ({ side } = lanes(h)); assert.match(side, /first/); assert.doesNotMatch(side, /second/, "the Pair view shows this interval's recorded diff"); }
		await close(); ({ side } = lanes(h));
		if (editor) assert.equal(h.state.views.at(-1)![0], "diff_close");
		assert.match(side, / 1\/2  <  >/); assert.match(side, /▌~ a\.txt[^\n]*✓/);
		// Enter opens the same recorded diff from the keyboard.
		await preview(() => h.key(KEY.enter), "first");
		if (editor) assert.equal(diffs().at(-1)![1].files[0].after, "first\n"); else assert.match(lanes(h).side, /first/);
		await close(); assert.match(lanes(h).side, /▌~ a\.txt[^\n]*✓/);
		// A click on a card's title opens that card, not the first or newest.
		h.click("Older note"); await h.turn(); ({ side, centre } = lanes(h));
		assert.match(stripTerminalSequences(h.draw()[2]), kind === "task" ? /Work → Task → Cards/ : /^ Work → Cards\s*$/);
		assert.match(centre, /Cards [─━]+  <  >/); assert.match(centre, /1 Newer note[\s\S]*2 Older note/); assert.match(centre, /About the older note\./);
		assert.match(side, /Work card 2 chat/); assert.match(h.text(), /Send to Work card 2 · Older note/);
		// ↑ chooses the card above; its chat is its own.
		h.key(KEY.up); ({ side, centre } = lanes(h)); assert.match(centre, /About the newer note\./); assert.match(side, /Work card 1 chat/);
		h.key(KEY.right); await h.say("What does the newer note ask?", [said("It asks for the newer line.")]);
		const thread = record().history.filter((entry) => entry.workCard === newer).map((entry) => entry.text);
		assert.ok(thread.includes("What does the newer note ask?") && thread.includes("It asks for the newer line."), JSON.stringify(thread));
		assert.ok(record().history.every((entry) => entry.workCard !== older || !entry.text?.includes("newer line")), "the reply belongs to the card addressed");
		assert.match(lanes(h).side, /It asks for the newer line\./);
		// Another tab and back returns to the same card; one Back from its chat returns to the row that opened the reader.
		h.key(kind === "task" ? "p" : "h"); h.key("w"); assert.match(lanes(h).side, /Work card 1 chat/);
		h.key(KEY.esc); await h.turn(); ({ side, centre } = lanes(h));
		assert.match(side, / 1\/2  <  >/); assert.match(side, /▌Older note/, "Back lands on the row that opened the reader, not the last card read");
		assert.doesNotMatch(centre, /It asks for the newer line/, "a card's chat stays out of the Work chat");
		// With the Interval folded, See cards opens the chosen interval's cards, and Back returns to the folded page.
		const folded = () => { const view = h.draw().map(stripTerminalSequences).join("\n"); return /┆\]/.test(view) && !/Interval \]| \d\/2  <  >|No changed files/.test(view); };
		h.key("]"); assert.ok(folded(), h.text()); assert.match(stripTerminalSequences(h.draw().at(-1)!), /see cards/);
		h.key("o"); await h.turn(); ({ side, centre } = lanes(h)); assert.match(centre, /About the newer note\./); assert.match(side, /Work card 1 chat/, "the reader's chat keeps its own fold");
		h.key(KEY.esc); await h.turn(); assert.ok(folded(), "Back returns to the folded page");
		h.key("]"); ({ side } = lanes(h)); assert.match(side, / 1\/2  <  >/, "opening the Interval again keeps the chosen interval");
		// Pointer paging, without wrapping.
		page(h, ">"); await h.turn(); assert.match(lanes(h).side, / 2\/2  <  >[\s\S]*Latest note/); page(h, ">"); await h.turn(); assert.match(lanes(h).side, / 2\/2/);
		page(h, "<"); await h.turn(); assert.match(lanes(h).side, / 1\/2[\s\S]*Older note/);
		// Browsing sent nothing, finished nothing and completed no guidance.
		assert.equal(h.state.contracts.length, requests + 1, "only the typed question was sent");
		assert.ok(!record().cards[newer].done, "reading a guidance card does not complete it");
		assert.equal(record().status, "open"); assert.equal(record().completedTasks, undefined); if (plan) assert.deepEqual(h.plan(), plan);
		void latest;
		// Reopening later is a read: the same files and recorded bytes, whatever the file holds now.
		h.write("a.txt", "my later edits\n");
		await h.runtime.switchSession(h.session.sessionFile!);
		if (kind === "goal") await h.command(`/pair:start --session ${JSON.stringify({ id: workId })}`); else await h.command("/pair:start");
		h.key(KEY.focus); h.key("w"); if (kind === "task") await h.pick("1  First");
		await h.changes(); h.key("<"); await preview(() => h.key(KEY.enter), "first");
		if (editor) { const [, args] = diffs().at(-1)!; assert.equal(args.files[0].before, "before\n"); assert.equal(args.files[0].after, "first\n"); assert.equal(args.files[0].changedSince, true); }
		else { ({ side } = lanes(h)); assert.match(side, /first/); assert.doesNotMatch(side, /my later edits/); }
		await close(); h.key(">"); await preview(() => h.key(KEY.enter), "second");
		if (editor) { const [, args] = diffs().at(-1)!; assert.equal(args.files[0].before, "first\n"); assert.equal(args.files[0].after, "second\n"); }
		else { const diff = lanes(h).side; assert.match(diff, /- first/); assert.match(diff, /\+ second/); assert.doesNotMatch(diff, /- before|my later edits/); }
		await close(); assert.equal(h.read("a.txt"), "my later edits\n"); assert.equal(h.state.contracts.length, requests + 1, "reopening never starts a request");
		assert.deepEqual(h.errors, []);
	});
}

test("Back from a card restores the chat's reading position, and an older interval stays chosen when a new one arrives", async (t) => {
	const h = await harness(t);
	await h.say("Long history", [said(Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n\n"))]);
	await h.say("First change", [call("r1", "read", { path: "a.txt" })], [call("w1", "write", { path: "a.txt", content: "first\n" })], note("c1", "Older note"), handback("rep1", "First change."));
	await h.say("Second change", [call("r2", "read", { path: "a.txt" })], [call("w2", "write", { path: "a.txt", content: "second\n" })], note("c2", "Latest note"), handback("rep2", "Second change."));
	const row = () => lanes(h).centre.split("\n").findIndex((line) => line.includes("Handed back"));
	await h.changes(); h.key("<"); await h.turn(); const latest = row();
	h.mouse({ type: "wheel", x: 50, y: 14, wheelDelta: -12 }); const reading = row();
	assert.notEqual(reading, latest, "the chat was scrolled back");
	h.click("Older note"); await h.turn(); assert.match(lanes(h).side, /Work card 1 chat/);
	h.key(KEY.right); h.key(KEY.esc); await h.turn();
	assert.equal(row(), reading, "Back returns to the same place in the chat"); assert.match(lanes(h).side, / 1\/2  <  >[\s\S]*▌Older note/);
	// A new interval arrives while the older one is chosen: the choice stays, with one more page to reach.
	h.key(KEY.esc); const requests = h.state.contracts.length;
	await h.say("Third change", [call("r3", "read", { path: "a.txt" })], [call("w3", "write", { path: "a.txt", content: "third\n" })], handback("rep3", "Third change."));
	assert.match(lanes(h).side, / 1\/3  <  >[\s\S]*Older note/, "an explicit older choice survives the refresh");
	assert.ok(h.state.contracts.length > requests); assert.deepEqual(h.errors, []);
});

test("an Interval keeps its review marks and an empty blocker's interval, and stays readable at every size", async (t) => {
	const review = reviewActions(t), h = await harness(t, { editor: true });
	await h.say("Make a change", [call("read", "read", { path: "a.txt" })], [call("write", "write", { path: "a.txt", content: "finished change\n" })], handback("ready", "Finished the change."));
	const requests = h.state.contracts.length, side = () => lanes(h).side;
	await h.changes(); assert.match(side(), /1\/1  <  >[\s\S]*▌~ a\.txt\s+\+1 −1/);
	assert.doesNotMatch(side(), /Note reviewed|View here|a\.txt[^\n]*✓/);
	await review("diff", () => h.key(KEY.enter)); assert.equal(h.state.views.filter(([method]) => method === "diff").at(-1)![1].focus, undefined, "showing a diff keeps focus in Pair for r / Enter");
	const previewEvents = () => h.state.views.filter(([method]) => method === "diff" || method === "diff_close").length, opened = previewEvents();
	h.key(KEY.enter); await h.turn(); assert.equal(previewEvents(), opened, "Enter on the open diff neither closes nor reopens it");
	assert.match(side(), /~ a\.txt\s+\+1 −1 ✓/, "displaying the diff marks it without another action"); await review("diff_close", () => h.key(KEY.esc));
	assert.ok(!h.record().completedTasks?.includes("1"), "a review mark is not acceptance");
	// A blocked handback with no changes still closes an interval of its own, and says it is empty.
	await h.say("Continue but hit a blocker", [call("blocked", "pair_report", { status: "blocked", summary: "Need a decision", checks: "Waiting for a decision" })]);
	// The keys were in the panel, so it stays on what you were reading until you page to the new interval.
	assert.match(side(), / 1\/2  <  >/); h.key(">"); await h.turn();
	assert.match(side(), / 2\/2  <  >[\s\S]*No file changes were recorded\s+for\s+this\s+handback\.[\s\S]*Cards \(0\)\s*\n No cards here\./);
	h.key("<"); await h.turn(); assert.match(side(), / 1\/2[\s\S]*~ a\.txt\s+\+1 −1 ✓/, "earlier marks survive paging");
	h.key("<"); assert.match(side(), / 1\/2/, "the oldest interval does not wrap");
	for (const width of [38, 80, 130]) for (const rows of [12, 30]) {
		h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	}
	h.resize(48);
	assert.equal(h.state.contracts.length, requests + 1, "only the follow-up was sent");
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

test("read-only findings have no handback; follow-ups and acceptance stay explicit", async (t) => {
	const h = await harness(t), findings = "No issues found in a.txt: its saved text matches the expected starting value.";
	await h.say("Review this task", [call("ready", "pair_report", { status: "reviewed", findings })]);
	assert.equal(h.result("ready").isError, false);
	const answer = h.work().history!.at(-2)!, handback = h.work().history!.at(-1)!;
	assert.equal(answer.text, findings); assert.equal(answer.report, undefined);
	assert.deepEqual(handback.report, { status: "reviewed", summary: "Findings delivered.", changes: [] });
	assert.equal(textOf(h.result("ready")), findings, "the tool result contains the actual answer, not a stock handback");
	assert.match(h.text(), /No issues found in a\.txt/);
	assert.doesNotMatch(h.text(), /Handed back|Findings delivered|Commit message|Changed files → Interval|No checks were reported/);
	for (const question of ["Is the task complete?", "What did you review?"]) {
		await h.say(question, [{ type: "text", text: "The findings are ready for review." }]);
		assert.equal(h.work().progress["1"].outcome, undefined); assert.match(h.text(), /mark task completed/); assert.ok(!h.record().completedTasks?.includes("1"));
	}
	assert.deepEqual(h.snapshot().reviews?.[h.workId] ?? [], [], "a read-only handback creates no empty code-review interval");
	const requests = h.state.contracts.length; await h.say("Follow up on the review findings"); assert.equal(h.state.contracts.length, requests + 1, "a native follow-up needs no review gate");
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	assert.match(h.text(), /Interval/); assert.doesNotMatch(h.text(), /check progress|review changes|view changes/i);
	assert.deepEqual(h.work().history?.filter((entry) => entry.id === answer.id || entry.id === handback.id), [answer, handback]);
	assert.match(h.text(), /No issues found in a\.txt/);
	assert.doesNotMatch(h.text(), /Handed back|Findings delivered|Commit message|Changed files → Interval|No checks were reported/);
	const nextSteps = ["If the expected text changes, compare the saved file again."];
	await h.say("Explain the review's next step", [call("review-next", "pair_report", { status: "reviewed", findings: "The saved text is still correct.", nextSteps })]);
	const chatText = () => h.draw().map((line) => stripTerminalSequences(line).split("┆")[1] ?? "").join(" ").replace(/\s+/g, " ");
	assert.match(chatText(), /The saved text is still correct\./);
	assert.ok(chatText().includes(nextSteps[0]), "specific guidance remains visible as an ordinary reply");
	assert.doesNotMatch(h.text(), /Handed back|Findings delivered/);
	const known = h.state.contracts.length; await h.say("Follow up after reloading"); assert.equal(h.state.contracts.length, known + 1, "saved read-only reports do not gate follow-ups");
	assert.ok(!chatText().includes(nextSteps[0]), "the next prompt supersedes read-only guidance too");
	await h.pick("Mark task completed", true); assert.ok(h.record().completedTasks?.includes("1")); assert.ok(!h.record().completedTasks?.includes("2"));
	assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false); assert.deepEqual(h.errors, []);
});

test("two Works complete independently; revised Plan definitions do not undo completion and a finished Plan permits Reopen task", async (t) => {
	const h = await harness(t), sibling = (await h.edit((s) => s.createWork({ title: "Independent B", plan: { planId: h.planId, revision: h.plan().revision } }))).value;
	const plan = structuredClone(h.plan()), other = structuredClone(h.snapshot().works[sibling.id]);
	await h.say("Deliver task one", [call("local-ready", "pair_report", { status: "reviewed", findings: "Task one has no unresolved project decisions." })]);
	await h.pick("Mark task completed", true);
	assert.deepEqual(h.record().completedTasks, ["1"]); assert.deepEqual(h.plan(), plan); assert.deepEqual(h.snapshot().works[sibling.id], other);
	const taskList = () => h.draw().map((line) => stripTerminalSequences(line).split("┆")[0].trimEnd()).join("\n");
	assert.match(taskList(), /▌✓ 1 First\n▌  Done/);
	await h.edit((s) => s.editPlan({ planId: h.planId, revision: h.plan().revision }, { tasks: h.plan().tasks.map((task) => task.id === "1" ? { ...task, text: "Revised definition" } : task) }));
	assert.deepEqual(h.record().completedTasks, ["1"]); assert.match(taskList(), /▌✓ 1 First\n▌  Done/);
	await h.command(`/pair:start --session ${JSON.stringify({ id: sibling.id })}`); h.key("w");
	assert.doesNotMatch(taskList(), /Done/, "the sibling's own tasks stay open"); await h.pick("1  First"); assert.match(h.text(180), /Accept its outline and brief/);
	await h.command(`/pair:start --session ${JSON.stringify({ id: h.workId })}`); h.key("w"); await h.pick("1  First");
	await h.edit((s) => s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true)); const closed = structuredClone(h.plan());
	assert.match(h.text(), /reopen task/); await h.pick("Reopen task", true);
	assert.equal(h.record().completedTasks, undefined); assert.deepEqual(h.plan(), closed); assert.deepEqual(h.snapshot().works[sibling.id], other);
	assert.deepEqual(h.errors, []);
});

for (const kind of ["outlined", "linked"] as const) test(`${kind} Work offers page-bar Finish only after its last task and Reopen keeps completion`, async (t) => {
	const h = await harness(t);
	const id = kind === "linked" ? h.workId : await h.edit(async (s) => {
		const profile = h.record().profile, work = (await s.createWork({ title: "Outlined delivery", profile: { ...profile, learning: { ...profile.learning, enabled: true } } })).value;
		await seedOutline(s, work.id, ["One", "Two"].map((name, i) => ({ id: String(i + 1), name, text: `Deliver ${name}` })));
		await s.updateWork({ workId: work.id, revision: s.inspect()!.works[work.id].revision }, { profile }); return work.id;
	});
	if (kind === "outlined") { await h.command(`/pair:start --session ${JSON.stringify({ id })}`); h.key("w"); }
	const record = () => h.snapshot().works[id], footer = () => stripTerminalSequences(h.draw().at(-1)!);
	for (const [i, name] of (kind === "linked" ? ["First", "Second"] : ["One", "Two"]).entries()) {
		if (i || kind === "outlined") await h.pick(`${i + 1}  ${name}`);
		assert.doesNotMatch(footer(), /finish work/);
		await h.say(`Deliver ${name}`, [call(`handback-${i}`, "pair_report", { status: "reviewed", findings: `${name} is ready: its outline specifies the expected result.` })]);
		assert.doesNotMatch(h.text(), /╌╌ Next/); assert.match(footer(), /mark task completed/);
		await h.say("Please explain the change", [{ type: "text", text: "A follow-up does not accept the task." }]);
		assert.match(footer(), /mark task completed/); h.key("c"); await h.turn();
		assert.equal(record().status, "open"); assert.deepEqual(record().completedTasks, Array.from({ length: i + 1 }, (_, index) => String(index + 1)));
		assert.equal(/finish work/.test(footer()), i === 1);
		if (i === 1) assert.match(h.draw().map((line) => stripTerminalSequences(line).split("┆")[1] ?? "").join(" ").replace(/\s+/g, " "), /Choose Finish Work/);
	}
	const turns = h.state.contracts.length; h.key("f"); await h.turn();
	assert.equal(record().status, "finished"); assert.doesNotMatch(h.text(), /Finish anyway|Finish the work from Manage Work/);
	if (kind === "linked") { assert.match(h.text(), /Finish anything else/); h.key(KEY.esc); }
	h.key("m"); assert.match(h.text(), /▏reopen\s+delete…/); h.key(KEY.enter); await h.turn();
	assert.equal(record().status, "open"); assert.deepEqual(record().completedTasks, ["1", "2"]);
	assert.match(footer(), /finish work/); assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.errors, []);
});

test("code handbacks require commit text and read-only handbacks require findings instead", async (t) => {
	const h = await harness(t);
	for (const [id, params, error] of [
		["missing", { status: "implemented" }, /requires a nonblank commitMessage/],
		["blank", { status: "implemented", commitMessage: "   " }, /requires a nonblank commitMessage/],
		["blocked-commit", { status: "blocked", commitMessage: "fix: not complete" }, /incomplete report cannot include/],
		["no-changes", { status: "implemented", commitMessage: "chore: review only" }, /read-only work use reviewed with findings/],
		["no-findings", { status: "reviewed" }, /actual findings/],
		["review-commit", { status: "reviewed", findings: "The config is missing.", commitMessage: "chore: review only" }, /not implementation fields/],
	] as const) {
		await h.say("Report this request", [call(id, "pair_report", { ...params, summary: "Not saved", checks: "No checks run" })]);
		assert.equal(h.result(id).isError, true); assert.match(JSON.stringify(h.result(id).content), error);
		assert.ok(h.work().history!.every((entry) => !entry.report)); assert.doesNotMatch(h.text(), /mark task completed/);
	}
	for (const [i, nextSteps] of [[], ["   "], ["one", "two", "three", "four"], ["x".repeat(301)]].entries()) {
		await h.say("Reject malformed guidance", [call(`invalid-next-${i}`, "pair_report", { status: "blocked", summary: "Not saved", checks: "No checks run", nextSteps })]);
		assert.equal(h.result(`invalid-next-${i}`).isError, true); assert.ok(h.work().history!.every((entry) => !entry.report));
	}
	const nextSteps = ["Check the local editor connection.", "If unavailable, reconnect it."];
	await h.say("Report a block", [call("incomplete", "pair_report", { status: "blocked", summary: "Editor connection unavailable", checks: "No checks run", nextSteps })]);
	assert.match(h.text(), /I couldn’t finish this task\./); assert.doesNotMatch(h.text(), /mark task completed|Commit message|╌╌ Next/);
	assert.equal(textOf(h.result("incomplete")), "Work is blocked.");
	assert.deepEqual(h.work().history!.find((entry) => entry.report)?.report?.nextSteps, nextSteps);
	const chatText = () => h.draw().map((line) => { const parts = stripTerminalSequences(line).split("┆"); return parts.length > 1 ? parts[1] : parts[0]; }).join(" ").replace(/\s+/g, " ");
	for (const line of nextSteps) assert.ok(chatText().includes(line), h.text());
	assert.ok(h.work().history!.every((entry) => entry.who !== "You" || !nextSteps.some((line) => entry.text?.includes(line))), "guidance is a system note, not a user bubble");
	await h.say("Finish after the decision", [call("complete", "pair_report", { status: "implemented", summary: "Finished", checks: "No checks needed", commitMessage: "  fix: finish the task\n\nKeep explicit acceptance.\n", changes: [{ path: "a.txt", why: "The completed change" }] })]);
	assert.equal(h.result("complete").isError, false); assert.equal(h.result("complete").details.report.commitMessage, "fix: finish the task\n\nKeep explicit acceptance.");
	assert.match(textOf(h.result("complete")), /^Commit message:\nfix: finish the task/);
	assert.match(h.text(), /I’ve finished the work on this task\./);
	assert.match(h.text(), /mark task completed/); assert.ok(!h.record().completedTasks?.includes("1"));
	for (const line of nextSteps) assert.ok(!chatText().includes(line), "the next prompt supersedes blocked suggestions too");
	assert.deepEqual(h.errors, []);
});
