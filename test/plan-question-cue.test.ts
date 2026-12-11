/** Plan text, inline questions, saved submission state and explicit acceptance. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { approved, findTask, writeTask } from "../src/core/plans/plan.ts";
import { planToken } from "./workspace-fixtures.ts";
import { savePlan } from "./fixtures/records.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const visible = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");
/** Let queued work run without waiting for Pi to go idle (h.turn and h.pick do), which a held request never does. */
const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

const heading = (focused: boolean, n: string) => new RegExp(`${focused ? "━━" : "──"} Questions ${focused ? "━" : "─"}+ ${n} answered`);

test("? focuses the default Plan task's questions, which stay open after Submit and Accept, without adopting it", async (t) => {
	const h = await harness(t, { place: "plan" });
	assert.match(h.text(), heading(false, "1 of 1")); assert.match(h.text(), /All submitted\. Change an answer to submit it again\./);
	assert.match(h.text(), /✓ Which source\?/, "a submitted answer stays in the index");
	const before = structuredClone(h.snapshot()), requests = h.state.contracts.length;
	h.key("?"); assert.match(h.text(), heading(true, "1 of 1")); assert.match(h.text(), /▌✓ Which source\?/); assert.match(h.text(), /All submitted\./);
	assert.match(h.text(), /Plan chat/); assert.match(h.text(), /Tasks/);
	h.key("?"); assert.match(h.text(), heading(true, "1 of 1"), "? focuses; it never folds the questions");
	h.click("Questions"); assert.match(h.text(), heading(true, "1 of 1")); assert.match(h.text(), /Plan chat/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.errors, []);
});

test("inline Other answer releases Emacs navigation while typing and restores it on cancel or save", async (t) => {
	const h = await harness(t, { place: "plan", editor: true, approved: [] });
	const navigation = (value: boolean) => until(() => h.state.focus.at(-1) === value, `navigation ${value}`);
	await navigation(true);
	h.click("Other…"); await navigation(false);
	h.key("words with spaces"); h.key(KEY.esc); await navigation(true);
	h.click("Other…"); await navigation(false);
	h.key("answer with spaces"); h.key(KEY.enter);
	await navigation(true);
	await until(() => h.plan().tasks[0].questions[0].answer === "answer with spaces", "saved Other answer");
	assert.deepEqual(h.errors, []);
});

test("a custom Plan answer survives switching options and leaving the task until submitted", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	h.click("1  First"); h.click("Other…"); h.key("My custom answer"); h.key(KEY.enter);
	await until(() => h.plan().tasks[0].questions[0].answer === "My custom answer", "custom saved"); await h.turn();
	h.click("○ saved"); await until(() => h.plan().tasks[0].questions[0].answer === "saved", "option saved"); await h.turn();
	h.click("2  Second"); h.click("Other…"); h.key("A different task draft"); h.key(KEY.enter);
	await until(() => h.plan().tasks[1].questions[0].answer === "A different task draft", "other task custom saved"); await h.turn();
	h.click("○ saved"); await until(() => h.plan().tasks[1].questions[0].answer === "saved", "other task option saved"); await h.turn();
	h.click("1  First"); h.click("Other…");
	assert.match(h.text(), /My custom answer/, "the earlier custom text is restored in the editor");
	assert.doesNotMatch(h.text(), /A different task draft/, "identical question ids in other tasks have separate drafts");
	h.key(KEY.esc); assert.equal(h.plan().tasks[0].questions[0].answer, "saved", "opening and cancelling does not change the chosen answer");
	h.click("Other…"); h.key(KEY.enter);
	await until(() => h.plan().tasks[0].questions[0].answer === "My custom answer", "restored custom saved");
	assert.deepEqual(h.errors, []);
});

test("saved questions follow the scrolling task text and answer in place without folding panels", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", {
		text: Array.from({ length: 70 }, (_, i) => `Task paragraph ${i}.`).join("\n\n"),
		questions: [{ q: "What output?", options: ["A", "B"] }, { q: "Where next?", options: ["Here", "There"] }],
	}));
	h.click("1  First"); h.key("]");
	assert.match(h.text(), /Task paragraph 0/); assert.doesNotMatch(h.text(), /What output\?/, "questions scroll after the task text rather than pinning ahead of it");
	for (const width of [38, 42, 64, 80, 130]) for (const height of [12, 16, 30]) {
		h.resize(height); const lines = h.draw(width);
		assert.ok(lines.length <= height && lines.every((line) => visibleWidth(line) <= width), `${width}×${height}`);
	}
	h.resize(30); h.draw(130);
	const reveal = () => { for (let i = 0; i < 240 && !h.text().includes("── Questions ─"); i++) h.mouse({ type: "wheel", x: 50, y: 7, wheelDelta: 1 }); };
	reveal(); assert.match(h.text(), heading(false, "1 of 3"));
	assert.doesNotMatch(h.text(), /Hide answers|Show answers/, "saved questions have no fold");
	h.click("Questions"); assert.match(h.text(), /What output\?/); assert.match(h.text(), heading(true, "1 of 3"));
	assert.doesNotMatch(h.text(), /Question 1 of|Cancel/, "saved answers are not a modal");
	h.key(KEY.right); h.key(KEY.enter); await until(() => h.plan().tasks[0].questions[1].answer === "A", "first saved answer"); await h.turn();
	assert.match(h.text(), /Where next\?/); assert.equal(h.plan().tasks[0].questions[1].answer, "A");
	h.key(KEY.right); h.key(KEY.enter); await until(() => h.plan().tasks[0].questions[2].answer === "Here", "second saved answer"); await h.turn();
	assert.match(h.text(), /submit answers/); assert.match(h.text(), /● 2 answers not submitted yet/);
	assert.match(h.text(), /┆\]/); assert.doesNotMatch(h.text(), /Plan chat/, "the folded chat stays folded");
	assert.deepEqual(h.errors, []);
});

test("saving the final inline answer keeps focus on Submit answers until it is ready", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", { questions: [{ q: "One?", options: ["One A", "One B"] }, { q: "Last?", options: ["Last A", "Last B"] }] }));
	h.click("1  First"); h.key("?"); h.click("One A");
	await until(() => h.plan().tasks[0].questions[1].answer === "One A", "first answer"); await h.turn();
	assert.match(h.text(), /Last\?/);
	h.click("Other…"); h.key("Final answer"); h.key(KEY.enter);
	assert.match(h.text(), /Saving this answer to the Plan/, "a redraw occurs while the save is still pending");
	h.key(KEY.enter); assert.equal(h.state.contracts.length, 0, "Submit stays unavailable during the save");
	await until(() => h.plan().tasks[0].questions[2].answer === "Final answer", "last answer"); await h.turn();
	assert.match(h.text(), /▏submit answers/, "focus is on Submit after the final save");
	h.state.script = [[]]; h.key(KEY.enter);
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming, "answers submitted");
	assert.match(h.state.contracts[0], /Final answer/);
	assert.deepEqual(h.errors, []);
});

test("the first unsent answer keeps Submit focused across its save", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", { questions: [{ q: "Last?", options: ["Last A", "Last B"] }] }));
	h.click("1  First"); h.key("?"); h.click("Last A");
	assert.match(h.text(), /Saving this answer to the Plan/);
	assert.match(h.text(), /submit answers/, "the pending first answer retains its destination");
	await until(() => h.plan().tasks[0].questions[1].answer === "Last A", "last answer"); await h.turn();
	assert.match(h.text(), /▏submit answers/);
	assert.deepEqual(h.errors, []);
});

for (const status of ["answered", "unanswered"] as const) test(`Down from the last ${status} Plan question stays in the centre panel`, async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => {
		const next = status === "unanswered" ? writeTask(plan, "1", { questions: [{ q: "A new question?", options: ["Yes", "No"] }] }) : plan;
		return { ...next, tasks: [...next.tasks, ...Array.from({ length: 10 }, (_, i) => ({ ...structuredClone(next.tasks[1]), id: String(i + 3), name: `Extra task ${i + 3}` }))] };
	});
	h.click("1  First"); h.key("?"); assert.match(h.text(), heading(true, status === "answered" ? "1 of 1" : "1 of 2"));
	h.key(KEY.down);
	assert.match(h.text(), /▏show brief/, "Down moves to the next centre control, not a task in the list");
	h.key(KEY.up); assert.match(h.text(), heading(true, status === "answered" ? "1 of 1" : "1 of 2"), "Up returns to Questions");
	assert.deepEqual(h.errors, []);
});

test("Down from the last choice leaves Questions for the centre, not the task rail", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => ({ ...plan, tasks: [...plan.tasks, ...Array.from({ length: 10 }, (_, i) => ({ ...structuredClone(plan.tasks[1]), id: String(i + 3), name: `Extra task ${i + 3}` }))] }));
	h.click("1  First"); h.key("?"); h.key(KEY.right); h.key(KEY.down);
	assert.match(h.text(), /▏○ other…/);
	h.key(KEY.down); assert.match(h.text(), /▏show brief/);
	assert.deepEqual(h.errors, []);
});

test("Down goes through an available Submit before leaving the last question, without entering the task rail", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => ({ ...plan, tasks: [...plan.tasks, ...Array.from({ length: 10 }, (_, i) => ({ ...structuredClone(plan.tasks[1]), id: String(i + 3), name: `Extra task ${i + 3}` }))] }));
	h.click("1  First"); h.click("Other…"); h.key("A changed answer"); h.key(KEY.enter);
	await until(() => h.plan().tasks[0].questions[0].answer === "A changed answer", "answer saved"); await h.turn();
	assert.match(h.text(), /▏submit answers/);
	h.key("?"); h.key(KEY.down); assert.match(h.text(), /▏submit answers/, "Down reaches Submit first");
	h.key(KEY.down); assert.match(h.text(), /▏show brief/, "Down from Submit goes to the next centre control");
	h.key(KEY.up); assert.match(h.text(), /▏submit answers/, "Up returns to Submit");
	assert.deepEqual(h.errors, []);
});

test("leaving a scrolled question uses centre controls at compact sizes", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => {
		const next = writeTask(plan, "1", { questions: [{ q: "A long question?", options: ["Answer one", "Answer two"], context: "Background words ".repeat(40) }] });
		return { ...next, tasks: [...next.tasks, ...Array.from({ length: 10 }, (_, i) => ({ ...structuredClone(next.tasks[1]), id: String(i + 3), name: `Extra task ${i + 3}` }))] };
	});
	h.click("1  First"); h.resize(24); h.text(100); h.key("?"); h.text(100);
	h.key(KEY.down); assert.match(h.text(100), /▏show brief/, "the target stays in the centre after scrolling");
	h.key(KEY.up); assert.match(h.text(100), /▏○ other…/, "Up returns to the last question choice");
	assert.deepEqual(h.errors, []);
});

test("long inline questions wrap and remain readable by scrolling at compact widths", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const question = "How should the very long metadata description and every subsequent item be shown when the task is reviewed?";
	await savePlan(h, (plan) => writeTask(plan, "1", { text: "Keep the task text readable.", questions: [{ q: question, options: ["Brief", "Full"] }] }));
	h.click("1  First"); h.resize(16);
	const lines = h.draw(38), text = visible(lines);
	assert.match(text, /Keep the task text/); assert.match(text, /readable/); assert.doesNotMatch(text, /╌╌ Activity/, "idle Activity takes no rows from the question");
	for (let i = 0; i < 12 && !visible(h.draw(38)).includes("Questions"); i++) h.mouse({ type: "wheel", x: 20, y: 6, wheelDelta: 1 });
	assert.match(visible(h.draw(38)), /Questions[─ ]+1 of 2 answered/);
	h.key("?");
	for (let i = 0; i < 12 && !visible(h.draw(38)).includes("How should"); i++) h.mouse({ type: "wheel", x: 20, y: 6, wheelDelta: -1 });
	assert.match(visible(h.draw(38)), /How should/, "scrolling reveals the beginning of a wrapped question above its selected list row");
	h.resize(40); h.key("?");
	// Read the wrapped question between the index and the centre lane's scrollbar, not the scrollbar glyphs.
	const detail = h.draw(130).map(stripTerminalSequences).map((line) => line.split("┆")[1]?.split(/[│┃]/)[1]?.trim()).filter(Boolean).join(" ");
	assert.ok(detail.includes(question), "the full question is readable in the centre");
	h.key(KEY.esc); assert.equal(h.plan().tasks[0].questions[1].answer, undefined);
});

test("a live task question waits behind Settings; Cancel skips it without recording an answer", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	h.state.script = [[call("live", "pair_ask", { questions: [{ label: "Scope", question: "Which scope should this task cover?", options: ["Small", "Large"] }] })]];
	h.key("s"); const running = h.session.prompt("Ask about the task scope");
	try {
		await until(() => h.nativeDock().includes("? questions"), "live task question");
		assert.match(h.text(), /Everywhere/); assert.equal(h.result("live"), undefined);
		h.key(KEY.esc); // Closing Settings reveals the pending ask; it isn't a decision.
		assert.match(h.text(), /Which scope should this task cover\?/); assert.match(h.text(), /0 of 1 answered/);
		h.click("Cancel", true); await running; await h.turn(); assert.deepEqual(h.result("live").details.answers, [null]);
		assert.equal(h.result("live")?.isError, false);
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("the live list advances to the next unanswered question; Esc discards even local picks", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	h.state.script = [[call("multi", "pair_ask", { questions: [
		{ label: "Scope", question: "Which scope should we use?", options: ["Scoped", "Broad"] },
		{ label: "Owner", question: "Who owns this task?", options: ["Team", "Individual"] },
	] })]];
	const running = h.session.prompt("Ask two task questions");
	try {
		await until(() => h.nativeDock().includes("? questions"), "live task questions");
		h.key(KEY.right); h.key(KEY.enter); assert.match(h.text(), /1 of 2 answered/); assert.match(h.text(), /Who owns this task\?/);
		assert.match(h.text(), /▏○ Team/); h.key(KEY.left); h.key(KEY.up); assert.match(h.text(), /● Scoped/); h.key(KEY.esc); await running; await h.turn();
		assert.deepEqual(h.result("multi").details.answers, [null, null]);
		assert.equal(h.result("multi")?.isError, false);
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("a fully answered task keeps its answers in view without a false pending cue", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	assert.match(h.text(), heading(false, "1 of 1")); assert.match(h.text(), /All submitted\. Change an answer/);
	assert.doesNotMatch(h.text(), /submit answers|not submitted yet/);
	h.key("?"); assert.match(h.text(), /All submitted\. Change an answer/); assert.match(h.text(), /● saved/, "the saved choice stays chosen");
	assert.deepEqual(h.errors, []);
});

test("a busy saved draft keeps the existing question pane and fixed Activity panel",  async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", { questions: [{ q: "Which source should we use?", options: ["Local", "Remote"] }] }));
	h.click("1  First");
	const block = h.block("release"); h.state.script = [block.step]; const running = h.session.prompt("Continue drafting the task");
	try {
		await block.entered;
		assert.match(h.text(), /Questions[─ ]+1 of 2 answered/); assert.match(h.text(), /Which source should we use\?/); assert.match(h.text(), /╌╌ Activity ╌+[\s\S]*steps? so far/);
		assert.match(h.text(), /other…/);
		block.release(); await running; await h.turn();
		assert.match(h.text(), /other…/);
	} finally { block.release(); await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("an accepted answer stays editable, submits once and requires a fresh Accept even after the model refines its brief", async (t) => {
	const h = await harness(t, { place: "plan" }), sibling = structuredClone(h.plan().tasks[1]);
	h.click("1  First"); assert.equal(approved(h.plan().tasks[0]), true);
	h.click("Other…"); h.key("A changed decision"); h.key(KEY.enter);
	await until(() => h.plan().tasks[0].questions[0].answer === "A changed decision", "accepted answer edited");
	assert.deepEqual(h.plan().tasks[0].pendingAnswers, { Q1: "saved" }); assert.equal(approved(h.plan().tasks[0]), false);
	h.key(KEY.esc); assert.match(h.text(), /1 answer not submitted yet/); h.key("a"); await h.turn();
	assert.equal(approved(h.plan().tasks[0]), false); assert.equal(h.state.contracts.length, 0);
	h.state.script = [[call("refine-answer", "pair_plan_write", { kind: "task", id: "1", brief: "Review the changed decision before implementing." })]];
	h.key("?"); await h.pick("Submit answers", true);
	await until(() => !!h.result("refine-answer") && !h.session.isStreaming, "answer continuation"); await h.turn();
	assert.equal(new Set(h.state.contracts.map((text) => text.match(/^Pair request \d+/)?.[0])).size, 1, "tool follow-ups belong to one submitted request");
	assert.equal(h.result("refine-answer")?.isError, false, "the acknowledgement advances only this request's metadata revision");
	assert.match(h.state.contracts[0], /Changed 1 answer[\s\S]*A changed decision \(was: saved\)/);
	assert.equal(h.plan().tasks[0].pendingAnswers, undefined); assert.equal(approved(h.plan().tasks[0]), false);
	h.key("a"); await h.turn(); assert.equal(approved(h.plan().tasks[0]), true);
	assert.deepEqual(h.plan().tasks[1], sibling); assert.deepEqual(h.errors, []);
});

test("unsubmitted answers and their original baseline survive a native session restart and a cancelled submission", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	h.click("Other…"); h.key("Kept across restart"); h.key(KEY.enter);
	await until(() => !!h.plan().tasks[0].pendingAnswers, "saved pending answer"); h.key(KEY.esc);
	const native = h.session; await h.runtime.newSession(); assert.notEqual(h.session, native);
	await h.command(`/pair:start ${h.planId}`); await h.pick("1  First");
	assert.match(h.text(), /1 answer not submitted yet/); assert.equal(h.state.contracts.length, 0);
	h.state.editorText = "Separate native draft"; // A real session choice to cancel.
	h.key("?"); assert.match(h.text(), /Kept across restart/); assert.match(h.text(), /not submitted/);
	await h.pick("Submit answers", true); assert.match(h.text(), /Which Pi session/);
	await h.pick("Cancel"); assert.deepEqual(h.plan().tasks[0].pendingAnswers, { Q1: "saved" });
	assert.equal(approved(h.plan().tasks[0]), false); assert.equal(h.state.contracts.length, 0);
	h.state.script = [[]]; await h.pick("Submit answers", true); await h.pick("Keep current session");
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming, "restarted answer continuation"); await h.turn();
	assert.match(h.state.contracts[0], /Changed 1 answer[\s\S]*Kept across restart \(was: saved\)/);
	assert.equal(h.plan().tasks[0].pendingAnswers, undefined); assert.equal(approved(h.plan().tasks[0]), false);
	assert.deepEqual(h.errors, []);
});

for (const entry of ["Plan", "linked Work"] as const) test(`from the ${entry}, an edited accepted answer survives a cold restart against what Pi last received, then is delivered once and accepted again`, async (t) => {
	// The Plan straight from Home, or p from the Work, which opens its linked Plan: both lead to the same task review.
	const review = async (x: Awaited<ReturnType<typeof harness>>) => {
		x.key("h"); if (entry === "Plan") await x.pick("Flow"); else { await x.pick("Delivery A"); assert.match(x.text(), /Delivery A/); x.key("p"); await x.turn(); }
		await x.pick("1  First"); assert.match(x.text(), /Plan → Task/);
	};
	const h = await harness(t), sibling = structuredClone(h.plan().tasks[1]), work = structuredClone(h.record());
	await review(h); assert.equal(approved(h.plan().tasks[0]), true); assert.match(h.text(), /✓ Accepted/);
	h.click("Other…"); h.key("A changed decision"); h.key(KEY.enter);
	await until(() => h.plan().tasks[0].questions[0].answer === "A changed decision", "accepted answer edited"); h.key(KEY.esc);
	assert.deepEqual(h.plan().tasks[0].pendingAnswers, { Q1: "saved" }); assert.equal(approved(h.plan().tasks[0]), false);
	await h.close();
	const x = await harness(t, { reopen: { cwd: h.cwd, planId: h.planId, workId: h.workId } }); await review(x);
	assert.match(x.text(), /● 1 not submitted/); assert.match(x.text(), /1 answer not submitted yet/);
	x.state.editorText = "Separate native draft";
	x.key("?"); assert.match(x.text(), /A changed decision/); assert.match(x.text(), /Last submitted: “saved”/, "the pick sits beside the answer Pi has");
	await x.pick("Submit answers", true); assert.match(x.text(), /Which Pi session/);
	await x.pick("Cancel"); assert.deepEqual(x.plan().tasks[0].pendingAnswers, { Q1: "saved" }); assert.equal(x.state.contracts.length, 0, "a cancelled chooser sends nothing");
	x.state.script = [[]]; await x.pick("Submit answers", true); await x.pick("Keep current session");
	await until(() => x.state.contracts.length === 1 && !x.session.isStreaming, "one delivery"); await x.turn();
	assert.match(x.state.contracts[0], /Changed 1 answer[\s\S]*A changed decision \(was: saved\)/);
	assert.equal(x.plan().tasks[0].pendingAnswers, undefined); assert.equal(approved(x.plan().tasks[0]), false, "delivery never accepts");
	assert.doesNotMatch(x.text(), /Last submitted|not submitted yet/); assert.match(x.text(), /◆ Ready to accept/);
	x.key("a"); await x.turn(); assert.equal(approved(x.plan().tasks[0]), true); assert.match(x.text(), /✓ Accepted/);
	assert.equal(x.state.contracts.length, 1, "Accept sends nothing");
	assert.deepEqual(x.plan().tasks[1], sibling); assert.deepEqual(x.record(), work, "the linked Work keeps its own state");
	assert.deepEqual([...h.errors, ...x.errors], []);
});

test("while Pi is busy a new Submit is unavailable: clicks and keys send and queue nothing, and picks still save", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	h.click("Other…"); h.key("Wait for idle"); h.key(KEY.enter);
	await until(() => !!h.plan().tasks[0].pendingAnswers, "pending pick saved"); h.draw();
	const block = h.block("release"); h.state.script = [block.step, []];
	const running = h.session.prompt("An earlier Plan request");
	try {
		await block.entered; assert.match(h.text(), /Submit once Pi is idle/);
		h.click("Submit answers", true); await pause();
		h.key("?"); h.key(KEY.down); assert.doesNotMatch(h.text(), /▏submit answers/, "the keys pass over an unavailable Submit"); assert.match(h.text(), /▏show brief/);
		h.key(KEY.esc); await pause();
		assert.doesNotMatch(h.nativeDock(), /queued/); assert.equal(h.state.contracts.length, 1, "no answer request was sent or queued");
		assert.deepEqual(h.plan().tasks[0].pendingAnswers, { Q1: "saved" });
		block.release(); await running; await h.turn();
		assert.equal(h.state.contracts.length, 1, "nothing was waiting to follow the earlier request");
		assert.doesNotMatch(h.text(), /Submit once Pi is idle/);
		await h.pick("Submit answers", true); await until(() => h.state.contracts.length === 2 && !h.session.isStreaming, "idle submission delivered"); await h.turn();
		assert.equal(h.plan().tasks[0].pendingAnswers, undefined); assert.match(h.state.contracts[1], /Wait for idle \(was: saved\)/);
	} finally { block.release(); await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("a delivered Submit acknowledges only what it carried; a pick changed while the model works stays pending against it", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", { questions: [{ title: "Direction", q: "Which way first?", options: ["Left", "Right"] }] }));
	h.click("1  First"); h.key("?"); h.key(KEY.right); h.key(KEY.enter);
	await until(() => findTask(h.plan(), "1")!.questions[1]?.answer === "Left", "first pick saved"); await h.turn();
	const block = h.block("release"); h.state.script = [block.step, []];
	h.click("Submit answers", true);
	try {
		await block.entered; assert.equal(findTask(h.plan(), "1")!.pendingAnswers, undefined, "delivery acknowledged Left");
		// The task's own request is running, so this pane is read-only; the newer pick arrives through the user's answer path.
		await h.edit((s) => s.answerPlanQuestions(planToken(s.inspect()!.plans[h.planId]), "1", { Q2: "Right" }));
		assert.deepEqual(findTask(h.plan(), "1")!.pendingAnswers, { Q2: "Left" }, "pending against the value actually delivered");
		assert.match(h.text(), /Submit once Pi is idle/); assert.equal(h.state.contracts.length, 1);
		block.release(); await h.turn(); await until(() => !h.session.isStreaming, "first submission settles"); await h.turn();
		assert.deepEqual(findTask(h.plan(), "1")!.pendingAnswers, { Q2: "Left" }); assert.equal(approved(findTask(h.plan(), "1")!), false);
		await h.pick("Submit answers", true); await until(() => h.state.contracts.length === 2 && !h.session.isStreaming, "second submission"); await h.turn();
		assert.match(h.state.contracts[1], /Changed 1 answer[\s\S]*Right \(was: Left\)/); assert.equal(findTask(h.plan(), "1")!.pendingAnswers, undefined);
	} finally { block.release(); await h.session.abort(); await h.turn(); }
	assert.deepEqual(h.errors, []);
});

test("only the user's answer path can change a recorded answer; definition edits (and so model writes) still cannot", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const recorded = () => findTask(h.plan(), "1")!.questions.find((q) => q.answer !== undefined)!, id = recorded().id;
	await assert.rejects(h.edit(async (s) => {
		const plan = s.inspect()!.plans[h.planId];
		await s.editPlan(planToken(plan), { tasks: plan.tasks.map((task) => task.id !== "1" ? task : { ...task, questions: task.questions.map((q) => q.id === id ? { ...q, answer: "changed" } : q) }) });
	}), /Recorded user answers cannot be overwritten/);
	await h.edit(async (s) => { await s.answerPlanQuestions(planToken(s.inspect()!.plans[h.planId]), "1", { [id]: "changed" }); });
	assert.equal(recorded().answer, "changed");
	await assert.rejects(h.edit(async (s) => { await s.answerPlanQuestions(planToken(s.inspect()!.plans[h.planId]), "1", { [id]: " " }); }), /blank/);
});
