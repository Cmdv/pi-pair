/** Direct learning and saved readers keep task, lesson and step conversations separate. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { KEY, call, harness, until } from "./fixtures/shell.ts";
import { defaultProfile, defaultSettings } from "../src/core/work/profile.ts";
import { planPath } from "../src/core/learning/lesson.ts";
import { emptyWork, type Work } from "../src/core/work/work.ts";
import * as store from "../src/app/workspace.ts";
import { scope } from "./workspace-fixtures.ts";
import { savedLessons } from "./saved-lesson-fixtures.ts";

const said = (text: string) => ({ type: "text", text });
async function learningWork(t: Parameters<typeof harness>[0], standalone: boolean) {
	const h = await harness(t, { overview: true, seed: !standalone });
	const profile = { ...defaultProfile(), driver: standalone ? "model" as const : "user" as const, learning: { enabled: true, approach: "explain" as const } };
	if (standalone) {
		const work = await h.edit(async s => (await s.createWork({ title: "Header learning", intent: "Understand header fields without changing source", profile })).value);
		h.workId = work.id; h.record = () => store.workRecord(h.cwd, work.id); h.work = () => store.loadWork(h.cwd, work.id);
		await h.command(`/pair:start --session ${JSON.stringify({ id: work.id, ready: true })}`); h.key(KEY.esc);
	} else {
		await h.edit(s => s.updateWork({ workId: h.workId, revision: h.record().revision }, { profile })); await h.pick("1  First");
	}
	assert.doesNotMatch(h.text(), /Learning setup|Accept setup/); assert.equal(h.state.contracts.length, 0);
	return h;
}

for (const goal of [true, false]) test(`Learning off keeps a ${goal ? "goal" : "task"} Lesson and draft read-only`, async t => {
	const h = await learningWork(t, goal), workId = h.workId;
	if (!goal) await h.edit(s => s.setTaskFocus({ workId, revision: h.record().revision }, "2", "build"));
	await h.say("Show a field", [call("path", "pair_lesson", { action: "plan", evidence: [], basis: "Read a field", lessons: [{ title: "Read a field" }] })],
		[call("teach", "pair_lesson", { action: "teach", content: [{ kind: "read", title: "Byte length", body: "Lengths count bytes." }] })], []);
	assert.equal(h.result("teach")?.isError, false, JSON.stringify(h.result("path")));
	if (!goal) h.click("1  Read a field");
	assert.match(h.text(), /Lengths count bytes/);
	const before = structuredClone(h.record().contexts), requests = h.state.seen.length;
	h.state.editorText = "Why bytes?"; h.key("s"); h.click("[ On "); await h.pick("○ Off"); h.key(KEY.esc);
	assert.match(h.text(), /Read-only/); assert.match(h.nativeDock(), /Learning off/);
	assert.doesNotMatch(h.text(), /next lesson|return to task review|check my changes|manage lesson/i);
	h.key("n"); h.key("k"); await h.session.prompt("Why bytes?"); await h.turn();
	assert.equal(h.state.seen.length, requests); assert.equal(h.state.editorText, "Why bytes?");
	assert.match(h.text(), /Nothing was sent/); h.key(KEY.esc);
	await h.pick("Enable Work Learning", true);
	assert.match(h.text(), /Learning Work/); assert.match(h.text(), /Lengths count bytes/);
	assert.deepEqual(h.record().contexts, before); assert.equal(h.state.editorText, "Why bytes?");
	if (!goal) {
		h.state.editorText = ""; h.key("l"); h.click("2  Second"); assert.match(h.text(), /Build Work/);
		h.click("1  First"); assert.match(h.text(), /Learning Work/);
	}
});

test("Work settings immediately switch the task overview and never follow the owner onto a Plan", async t => {
	const h = await learningWork(t, false);
	h.key("s"); h.click("[ On "); await h.pick("○ Off"); h.key(KEY.esc);
	assert.match(h.text(), /Build Work/); assert.doesNotMatch(h.text(), /start learning/i); assert.match(h.text(), /task info/i);
	h.key("s"); h.click("[ Off "); await h.pick("○ On"); h.key(KEY.esc);
	assert.match(h.text(), /Learning Work/); assert.match(h.text(), /start learning/i);
	h.key("p"); h.key("s"); assert.match(h.text(), /No current Work/); assert.doesNotMatch(h.text(), /Edit goals|Code writer/);
});

// Preserved legacy multi-passage lessons still keep both conversation scopes through either entrance.
for (const goal of [true, false]) test(`${goal ? "standalone goal" : "mixed Plan"}: read a lesson, follow replies, and reopen with exactly one new member`, async (t) => {
	let h = await learningWork(t, goal);
	const { cwd, workId, planId } = h, record = () => store.workRecord(cwd, workId), path = () => record().contexts[record().selectedContextId].path!;
	const card = (title: string) => ({ title, body: `Example: ${title}.` });
	const lesson = (id: string, args: object) => call(id, "pair_lesson", args);
	const ok = (id: string) => assert.equal(h.result(id)?.isError, false, `${id}: ${JSON.stringify(h.result(id))}\n${h.text()}`);
	if (goal) {
		assert.equal(record().outline, undefined); assert.equal(Object.keys(record().contexts).length, 1); assert.deepEqual(h.snapshot().plans, {});
		assert.match(h.text(), /Goal chat/); assert.doesNotMatch(h.text(), /→ Task|Complete task/);
	} else {
		await h.edit(s => s.setTaskFocus({ workId, revision: record().revision }, "2", "build"));
		await h.pick("2  Second"); await h.pick("1  First"); assert.equal(h.state.contracts.length, 0);
	}
	const reason = "A length field tells me where the next header starts.";
	await h.say(reason, [said("We can test that prediction.")]);
	const root = record().history.find((entry) => entry.text === reason)!;
	assert.equal(root.step, undefined); assert.equal(root.lesson, undefined); assert.equal(root.card, undefined);
	const steps = [{ title: "Read lengths", expectation: "read" as const }, { title: "Apply lengths", expectation: "answer" as const }, ...goal ? [] : [{ title: "Compare headers", expectation: "read" as const }]];
	const before = store.loadWork(cwd, workId), legacy = planPath(before, before.selection, 0, "Apply the length prediction", [root.id], steps);
	await h.edit((storage) => storage.saveLocal(scope(storage, workId), store.localDelta(before, legacy)));
	h.state.script = [[lesson("first", { action: "teach", title: "Boundaries", body: "Lengths delimit fields." })], []];
	if (!goal) h.click("1  Read lengths"); h.click("Start lesson", true);
	await until(() => !!h.result("first") && !h.session.isStreaming); await h.turn(); ok("first");
	if (!goal) assert.match(h.text(), /Lessons[\s\S]*Read lengths/);
	assert.match(h.text(), /Lengths delimit fields/); assert.doesNotMatch(h.text(), /Cards \(|References/); assert.equal(path().position, 0);
	const prose = Array.from({ length: 45 }, (_, i) => `Passage line ${i + 1}.`).join("\n\n");
	h.state.script = [[lesson("plain", { action: "teach", title: "Widths", body: "Compare two lengths." })],
		[lesson("practice", { action: "teach", title: "Predict", body: prose, cards: [card("Original")] })],
		[call("sample", "read", { path: "a.txt" })], [call("reference", "pair_card", { path: "a.txt", start_line: 1, kind: "explain", text: "Header reference" })],
		[lesson("required", { action: "question", question: { text: "How wide is the field?", correct: 0, options: [{ text: "Two bytes", feedback: "The length is two." }, { text: "Three bytes", feedback: "Use the saved length." }] } })], []];
	h.key("n"); await h.turn();
	ok("plain"); ok("reference"); ok("required"); assert.equal(path().position, 1);
	const part = () => path().steps[1], [plain, practice] = part().lessons!, check = structuredClone(part().check), original = practice.cards[0], context = record().selectedContextId;
	assert.equal(record().cards[h.result("reference").details.card.id].step, part().id);
	if (!goal) {
		h.key(KEY.esc); h.click("3  Compare headers"); assert.match(h.text(), /Lessons[\s\S]*1\/3 done/); h.click("1  Read lengths");
		for (const enter of [() => h.click("1  Read lengths"), () => h.key(KEY.enter)]) { h.key(KEY.esc); enter(); assert.match(h.text(), /Boundaries/); assert.doesNotMatch(h.text(), /References/); }
		h.key(KEY.esc); h.click("2  Apply lengths"); assert.doesNotMatch(h.text(), /Step info/);
	}
	assert.match(h.text(), /Compare two lengths/); assert.doesNotMatch(h.text(), /→ Cards/);
	h.click("Widths"); h.key(KEY.left); assert.match(h.text(), /Lesson chat/); assert.match(h.nativeDock(), /Lesson 2/);
	h.key(KEY.right); assert.match(h.nativeDock(), /Step 1/);
	for (let i = 0; i < 4; i++) h.key(">");
	assert.match(h.text(), /Header reference/); assert.doesNotMatch(h.text(), /Choose answer/);
	await h.say("Reference subject", [said("REFERENCE_REPLY")]);
	const refReply = record().history.find((row) => row.text === "REFERENCE_REPLY")!;
	assert.deepEqual([refReply.contextId, refReply.step, refReply.workCard, refReply.lesson], [context, part().id, h.result("reference").details.card.id, undefined]);
	assert.match(h.text(), /REFERENCE_REPLY/); for (let i = 0; i < 4; i++) h.key("<"); assert.doesNotMatch(h.text(), /REFERENCE_REPLY/);
	await h.say("Plain subject", [said("PLAIN_REPLY")]); h.key(">"); assert.match(h.text(), /Passage line 1/); assert.doesNotMatch(h.text(), /PLAIN_REPLY/);
	const append = (id: string, title: string) => lesson(id, { action: "teach", cards: [card(title)] });
	const held = h.block("release", [said("LESSON_REPLY"), append("from-lesson", "Length X")]);
	h.state.script = [held.step, []]; const sent = h.session.prompt("Lesson subject"); await held.entered;
	h.key("<"); held.release(); await sent; await h.turn(); ok("from-lesson");
	assert.match(h.text(), /Compare two lengths/); assert.doesNotMatch(h.text(), /LESSON_REPLY/);
	h.key(">"); assert.match(h.text(), /LESSON_REPLY/); h.key(">"); assert.match(h.text(), /Example: Original/); assert.doesNotMatch(h.text(), /LESSON_REPLY/);
	const heldCard = h.block("release", [said("MEMBER_REPLY"), append("from-card", "Length Y")]);
	h.state.script = [heldCard.step, []]; const replying = h.session.prompt("Card subject"); await heldCard.entered;
	if (goal) h.key("h"); else { h.key("t"); h.click("2 Second"); assert.match(h.text(), /Interval/); h.key("p"); }
	heldCard.release(); await replying; await h.turn(); ok("from-card"); assert.doesNotMatch(h.text(), /MEMBER_REPLY/);
	const planBefore = goal ? undefined : structuredClone(h.plan()), requests = h.state.contracts.length;
	h.key("w"); if (!goal) { if (h.text().includes("manage lesson")) h.key("t"); h.click("1 First"); }
	assert.match(h.text(), /MEMBER_REPLY/); assert.doesNotMatch(h.text(), /LESSON_REPLY/);
	const [x, y] = part().lessons![1].arrived!;
	assert.deepEqual(part().lessons![1].cards, [...practice.cards, x, y]); assert.equal(part().lessons![1].cards.find((id) => id === y), y); assert.equal(part().cards!.find((item) => item.id === y)?.from, original);
	assert.deepEqual(part().lessons![0], plain); assert.equal(record().selectedContextId, context);
	for (const [text, thread] of [["PLAIN_REPLY", { lesson: plain.id }], ["LESSON_REPLY", { lesson: practice.id }], ["MEMBER_REPLY", { card: original }]] as const) {
		const row = record().history.find((entry) => entry.text === text)!; assert.deepEqual([row.contextId, row.step, row.lesson, row.card], [context, part().id, "lesson" in thread ? thread.lesson : undefined, "card" in thread ? thread.card : undefined]);
	}
	assert.equal(h.state.contracts.length, requests); if (!goal) assert.deepEqual(h.plan(), planBefore);
	assert.match(h.text(), /Length X/); assert.match(h.text(), /Length Y/);
	assert.ok(!store.readCards(cwd, workId).has(x) && !store.readCards(cwd, workId).has(y));
	h.click("Length Y"); assert.match(h.text(), /Example: Length Y/); await until(() => store.readCards(cwd, workId).has(y));
	const saved = structuredClone(path()), evidence = structuredClone(record().evidence), title = record().title;
	if (!goal) {
		await h.edit(s => s.setTaskFocus({ workId, revision: record().revision }, "1", "build"));
		h.key("t"); await h.pick("2 Second"); await h.pick("1 First"); await h.pick("Turn learning on for this task", true);
		assert.match(h.text(), /Example: Length Y/); assert.equal(h.state.contracts.length, requests); assert.deepEqual(path(), saved);
	}
	assert.ok(!store.readCards(cwd, workId).has(x)); assert.equal(saved.position, 1); assert.deepEqual(part().check, check); assert.deepEqual(h.errors, []);
	await h.close(); h = await harness(t, { reopen: { cwd, workId, planId } }); await h.pick(title);
	if (!goal) { h.click("1  First"); h.click("2  Apply lengths"); }
	assert.match(h.text(), /Compare two lengths/); h.click("Length X"); assert.match(h.text(), /Example: Length X/); await until(() => store.readCards(cwd, workId).has(x));
	assert.deepEqual(path(), saved); assert.deepEqual(record().evidence, evidence); assert.doesNotMatch(h.text(), /→ Cards|Lesson \d+\/\d+/);
	assert.equal(record().completedTasks, undefined); assert.equal(record().status, "open"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
	h.click("Header reference"); await h.say("Explain this saved reference again", [said("REOPENED_REFERENCE_REPLY")]);
	assert.match(h.text(), /Which Pi session/); await h.pick("Keep current session");
	await until(() => record().history.some((entry) => entry.text === "REOPENED_REFERENCE_REPLY")); await h.turn();
	const reopened = record().history.find((entry) => entry.text === "REOPENED_REFERENCE_REPLY")!;
	assert.deepEqual([reopened.contextId, reopened.step, reopened.workCard, reopened.lesson], [context, part().id, refReply.workCard, undefined]);
	assert.deepEqual(path(), saved); assert.deepEqual(h.errors, []);
});

test("a reopened native goal keeps its overview prompt separate and ends reading without finishing Work", async (t) => {
	let h = await learningWork(t, true);
	const { cwd, workId } = h, record = () => store.workRecord(cwd, workId), path = () => record().contexts[record().selectedContextId].lessonPath!;
	await h.say("Show me one field", [call("path", "pair_lesson", { action: "plan", evidence: [], basis: "Read a field", lessons: [{ title: "Read a field" }] })],
		[call("prose", "pair_lesson", { action: "teach", content: [{ kind: "read", title: "Byte length", body: "A length field counts bytes." }] })], []);
	assert.equal(h.result("path")?.isError, false); assert.equal(h.result("prose")?.isError, false);
	const before = structuredClone(path()); assert.equal(before.position, 0);
	await h.close(); h = await harness(t, { reopen: { cwd, workId } }); await h.pick(record().title);
	await h.pick("Goal chat", true); assert.match(h.text(), /Goal chat/); assert.deepEqual(path(), before); assert.equal(h.state.contracts.length, 0);
	await h.say("Keep this on the goal", [said("GOAL_REPLY")]); assert.match(h.text(), /Which Pi session/); await h.pick("Keep current session");
	await until(() => record().history.some((entry) => entry.text === "GOAL_REPLY")); await h.turn();
	const reply = record().history.find((row) => row.text === "GOAL_REPLY")!;
	assert.equal(reply.step, undefined); assert.equal(reply.lesson, undefined); assert.match(h.text(), /Goal chat/);
	h.click("1  Read a field"); assert.match(h.text(), /A length field counts bytes/); assert.doesNotMatch(h.text(), /GOAL_REPLY/); assert.deepEqual(path(), before);
	h.key("n"); await h.turn(); assert.match(h.text(), /Read-only/); assert.equal(path().position, 1);
	const finished = structuredClone(path()); h.key(KEY.esc); h.key("n");
	assert.deepEqual(path(), finished); assert.equal(record().status, "open"); assert.equal(record().outline, undefined); assert.equal(h.state.contracts.length, 1); assert.deepEqual(h.errors, []);
});

test("pause at Lesson 2 of 4, reopen the Plan's child on its saved task, and read the exercise without adopting it", async t => {
	let h = await harness(t, { selection: "2" });
	const { cwd, workId, planId } = h;
	await h.edit(async s => {
		const work = (await s.updateWork({ workId, revision: h.record().revision }, { profile: { ...defaultProfile(), driver: "user", learning: { enabled: true, approach: "explain" } } })).value;
		const saved = savedLessons(work), path = saved.lessonPath!;
		path.approach = "explain"; path.position = 1;
		path.lessons.unshift({ id: "first", title: "First reading", state: "taught", steps: [{ id: "first-text", kind: "read", title: "Setup", body: "Read the example." }] });
		path.lessons.push({ id: "last", title: "Final lesson", state: "untaught", steps: [] });
		await s.saveLocal(scope(s, workId), saved);
	});
	h.click("2  Second"); await h.pick("Open current exercise"); assert.match(h.text(), /Step 5 chat/);
	h.key(KEY.esc); await h.pick("Manage Work"); assert.match(h.text().replace(/[┆│\s]+/g, " "), /stays saved and open\. Home will show it as Paused/);
	h.key(KEY.enter); await h.turn(); assert.match(h.text(), /Delivery A[^\n]*Lesson 2 of 4[^\n]*Paused/);
	// Restart on Home to exclude any reader bookmark. The first undone task is 1, not the saved task 2.
	await h.close(); h = await harness(t, { reopen: { cwd, workId, planId } });
	const before = structuredClone(h.record()), branch = h.session.sessionManager.getBranch(), file = h.session.sessionFile;
	assert.match(h.text(), /→ select child Work/); h.key(KEY.right); assert.match(h.text(), /▌└ Delivery A/); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /1\/4 done/); assert.match(h.text(), /open current exercise/); h.key("o"); await h.turn();
	assert.match(h.text(), /Step 5 chat/); assert.match(h.text(), /Change the saved example/); assert.doesNotMatch(h.text(), /Which Pi session/);
	assert.equal(h.session.sessionFile, file); assert.deepEqual(h.session.sessionManager.getBranch(), branch);
	assert.deepEqual(h.record(), before, "no changes to selected context, attempts, evidence or participation");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("saved writing targets require code steps ending in code", () => {
	const work = { ...emptyWork({ ...defaultSettings(), driver: "user", learning: "explain" }), lesson: { goal: "Parse", depth: "lesson" as const },
		history: [{ id: "reason", time: 1, channel: "learn" as const, kind: "message" as const, who: "You" as const, text: "I'd split on colons.", task: "1" }],
		origin: { contextId: "c", record: { contexts: { c: { focus: "learn", targets: ["parse_header()"] } } } } } as unknown as Work;
	assert.throws(() => planPath(work, "1", 0, "Splits on colons", ["reason"], [{ title: "Why colons", expectation: "answer" }]), /end the path with a code step/);
	assert.doesNotThrow(() => planPath(work, "1", 0, "Splits on colons", ["reason"], [{ title: "Why colons", expectation: "answer" }, { title: "Write parse_header()", expectation: "code" }]));
	const model = { ...work, settings: { ...work.settings, driver: "model" } } as Work;
	assert.doesNotThrow(() => planPath(model, "1", 0, "Splits on colons", ["reason"], [{ title: "Explain it back", expectation: "answer" }]));
});
