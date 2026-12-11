/** Production Task overview: saved counts, passive navigation, real owner routes and shared layout. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { initTheme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import * as workspace from "../src/app/workspace.ts";
import { lessonOverview } from "../src/view/pages/learning/overview.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { savedLessons } from "./saved-lesson-fixtures.ts";
import { scope } from "./workspace-fixtures.ts";
import { learning, open, KEY, type Harness } from "./fixtures/learning.ts";
import { harness } from "./fixtures/shell.ts";

async function overview(t: Parameters<typeof learning>[0], outline = false, past = false) {
	const e = await learning(t, { outline }), { h } = e;
	await h.edit(async (store) => {
		const delta = savedLessons(e.record(), past), path = delta.lessonPath!;
		if (past) path.approach = "explain";
		if (past) path.lessons.push({ id: "reading", title: "A reading lesson", state: "taught", steps: [{ id: "reading-text", kind: "read", title: "Read a binding", body: "Names bind values." }] }, { id: "future", title: "An untaught topic", state: "untaught", steps: [] });
		await store.saveLocal(scope(store, e.id), delta);
		await store.markLessonRead(e.id, { workId: e.id, contextId: path.contextId, pathId: path.id, lesson: "mixed", step: "read" });
	});
	h.key("l"); h.draw();
	return e;
}
const pairText = (h: Harness, width = 130) => h.draw(width).map(stripTerminalSequences).join("\n");

for (const outline of [false, true]) test(`${outline ? "outline" : "Plan"} learning Task overview counts only saved content and opens without advancing`, async (t) => {
	const e = await overview(t, outline), { h } = e, before = structuredClone(e.record()), read = workspace.readCards(h.cwd, e.id);
	const data = lessonOverview(e.work(), e.task, read);
	assert.equal(data.totalSteps, 6); assert.equal(data.position, 0); assert.equal(data.rows.length, 2);
	assert.deepEqual(data.rows[0].kinds, { read: 1, code: 1, try: 2, question: 2 }); assert.equal(data.rows[0].remaining, 2); assert.equal(data.rows[0].fresh, 5);
	assert.equal(data.rows[1].steps, 0); assert.equal(data.rows[1].fresh, 0);
	assert.match(h.text(), /Lessons[\s\S]*0\/2 done · 6 steps/); assert.match(h.text(), /6 steps · 2 to do · 5 new/);
	assert.match(h.text(), /Not taught yet/); assert.match(h.text(), /Task chat/); assert.match(h.text(), outline ? /Explain and apply the binding/ : /First paragraph/);
	assert.doesNotMatch(h.text(), /PRIVATE_TRY_KEY|OTHER_FEEDBACK|Lesson discussion|Step discussion|Show me this lesson|Show me this task|Open lesson/);
	assert.deepEqual(data.resume, { label: "Open current exercise", lesson: "mixed", step: "try-2" });
	assert.match(h.text(), /Open current exercise/);
	h.key(KEY.right); h.key(KEY.down); assert.match(h.text(), /▌ ○ 2  Compare another case.*Later/);
	h.key(KEY.up); h.key(KEY.enter); assert.match(pairText(h).split("\n")[2], /^ Work → Task → Lesson\s*$/); h.key(KEY.esc);
	h.click("2  Compare another case");
	assert.match(h.text(), /▌ ○ 2  Compare another case.*Later/); assert.doesNotMatch(h.text(), /Finish the current lesson/);
	assert.match(pairText(h).split("\n")[2], /^ Work → Task\s*$/);
	h.key(KEY.enter); assert.match(pairText(h).split("\n")[2], /^ Work → Task\s*$/, "a future row highlights but never enters");
	h.click("1  Trace and apply"); assert.match(pairText(h).split("\n")[2], /^ Work → Task → Lesson\s*$/); assert.match(h.text(), /Step 1 chat/);
	assert.doesNotMatch(h.text(), /Task chat|PRIVATE_TRY_KEY|OTHER_FEEDBACK/);
	h.key(KEY.esc); assert.match(h.text(), /Task chat/); assert.match(h.text(), /0\/2 done · 6 steps/);
	// Keyboard Enter opens the highlighted current row, just like its click.
	h.key(KEY.enter); assert.match(pairText(h).split("\n")[2], /^ Work → Task → Lesson\s*$/); h.key(KEY.esc);
	assert.deepEqual(e.record(), before); assert.deepEqual(workspace.readCards(h.cwd, e.id), read); assert.equal(h.state.contracts.length, 0);
	const { cwd, planId } = h; await h.close(); const reopened = await harness(t, { reopen: { cwd, planId, workId: e.id } });
	await open(reopened, e.id); reopened.key("l");
	assert.match(reopened.text(), /Task chat/); assert.match(reopened.text(), /0\/2 done · 6 steps/); assert.match(reopened.text(), /6 steps · 2 to do · 5 new/);
	assert.doesNotMatch(reopened.text(), /Show me this lesson|Show me this task|Open lesson/);
	assert.deepEqual(workspace.workRecord(cwd, e.id), before); assert.equal(reopened.state.contracts.length, 0); assert.deepEqual(reopened.errors, []);
});

for (const outline of [false, true]) test(`${outline ? "outline" : "Plan"}: past/current Lessons browse independently of explicit task completion`, async (t) => {
	const e = await overview(t, outline, true), { h } = e;
	assert.match(h.text(), /1\/3 done · 7 steps/); assert.equal(lessonOverview(e.work(), e.task, workspace.readCards(h.cwd, e.id)).rows[0].remaining, 0);
	const path = structuredClone(e.work().lessonPath!);
	h.click("1  Trace and apply"); assert.match(h.text(), /6 steps · 0 to do/); h.key(KEY.esc);
	h.click("2  A reading lesson"); assert.match(h.text(), /1 step · 0 to do/); h.key(KEY.esc);
	h.click("3  An untaught topic"); assert.match(pairText(h).split("\n")[2], /^ Work → Task\s*$/);
	assert.deepEqual(e.work().lessonPath, path); assert.ok(!e.record().completedTasks?.length);
	// A real task request enables the existing explicit acceptance action; browsing does not.
	await h.say("Discuss this task without advancing lessons", [{ type: "text", text: "Task discussion only." }]);
	assert.match(h.text(), /Task discussion only/);
	const reply = e.record().history.find((row) => row.text === "Task discussion only.")!;
	assert.equal(reply.contextId, path.contextId); assert.equal(reply.lesson, undefined); assert.equal(reply.step, undefined);
	await h.pick("Manage task"); await h.pick("Mark task completed", true); await h.pick("Mark task completed", true);
	assert.ok(e.record().completedTasks?.includes(e.task!)); assert.equal(e.record().status, "open"); assert.deepEqual(e.work().lessonPath, path);
	assert.match(h.text(), /Done/); assert.deepEqual(h.errors, []);
});

test("the final Lesson returns to review; inspection and closing the syllabus do not accept or delegate", async t => {
	const e = await learning(t, { approach: "explain" }), { h } = e;
	await h.edit(async s => {
		const saved = savedLessons(e.record(), true), path = saved.lessonPath!;
		path.approach = "explain"; path.position = 3;
		path.lessons.unshift(...[1, 2, 3].map(n => ({ id: `lesson-${n}`, title: `Reading ${n}`, state: "taught" as const, steps: [{ id: `step-${n}`, kind: "read" as const, title: "Read", body: "A saved reading." }] })));
		await s.saveLocal(scope(s, e.id), saved);
	});
	h.key("l"); assert.match(h.text(), /3\/4 done/); await h.pick("Continue current lesson");
	assert.match(h.text(), /Return to task review/); const before = structuredClone(e.work().lessonPath!), evidence = structuredClone(e.record().evidence);
	h.key("n"); await h.turn(); assert.match(h.text(), /Task review · Lessons finished/); assert.match(h.text(), /4\/4 done/);
	assert.match(h.text(), /Review deliverable/); assert.doesNotMatch(h.text(), /Next lesson|Start lesson|Model implements task/);
	await h.pick("Manage task", true); assert.match(h.text(), /▏Review deliverable/); h.key(KEY.enter); assert.match(h.text(), /Compare the saved deliverable/);
	await h.pick("View recorded changes"); assert.match(h.text(), /No recorded changes/); h.key(KEY.esc);
	await h.pick("Review deliverable", true); assert.match(h.text(), /Compare the saved deliverable/); h.key(KEY.esc);
	assert.deepEqual(e.work().lessonPath, { ...before, position: 4, revision: before.revision + 1 });
	assert.deepEqual(e.record().evidence, evidence); assert.ok(!e.record().completedTasks?.length); assert.equal(e.record().status, "open"); assert.ok(!h.plan().closed);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("a goal-led native Work enters its Lesson directly, with no invented Task page or task rail", async (t) => {
	const h = await harness(t, { seed: false });
	const work = (await h.edit((store) => store.createWork({ title: "A learning goal", intent: "Understand bindings", profile: { ...defaultProfile(), learning: { enabled: true, approach: "explain" } } }))).value;
	await h.edit(async (store) => {
		await store.saveLocal(scope(store, work.id), savedLessons(store.inspect()!.works[work.id]));
	});
	await open(h, work.id); h.key("l");
	assert.match(pairText(h).split("\n")[2], /^ Work → Lesson\s*$/); assert.match(h.text(), /6 steps · 2 to do/);
	assert.doesNotMatch(h.text(), /Task chat|Complete task|Learning setup|0\/2 done|Tasks/);
	const before = structuredClone(workspace.workRecord(h.cwd, work.id)); h.key(KEY.esc); h.key("l"); h.draw();
	assert.deepEqual(workspace.workRecord(h.cwd, work.id), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
	const { cwd } = h; await h.close(); const reopened = await harness(t, { reopen: { cwd, workId: work.id } });
	await reopened.pick("A learning goal");
	assert.match(pairText(reopened).split("\n")[2], /^ Work → Lesson\s*$/); assert.match(reopened.text(), /6 steps · 2 to do/);
	assert.doesNotMatch(reopened.text(), /Task chat|Complete task|Learning setup|Tasks|Pair error/);
	assert.deepEqual(workspace.workRecord(cwd, work.id), before); assert.equal(reopened.state.contracts.length, 0); assert.deepEqual(reopened.errors, []);
});

for (const appearance of ["dark", "light"] as const) test(`Task overview uses production lanes and focus at 100×30 and 120×40 (${appearance})`, async (t) => {
	initTheme(appearance); t.after(() => initTheme("dark"));
	const e = await overview(t), { h } = e; h.key(KEY.right); assert.equal(h.theme.appearance, appearance);
	for (const [width, height] of [[100, 30], [120, 40]]) {
		h.resize(height); const lines = h.draw(width), text = lines.map(stripTerminalSequences).join("\n");
		assert.ok(lines.length <= height); assert.ok(lines.every((line) => visibleWidth(line) <= width), `${width}×${height}`);
		assert.match(text, /Tasks/); assert.match(text, /Lessons.*0\/2 done · 6 steps/); assert.match(text, /Task chat/);
		assert.match(text, /2 to do/); assert.match(text, /5 new/); assert.match(text, /1 read · 1 code/); assert.match(text, /2 exercise · 2 question/);
		assert.match(text, /Not taught yet/); assert.match(text, /Manage task/); assert.match(text, /Manage Work/);
		assert.doesNotMatch(text, /Show me this lesson|Show me this task|Open lesson/);
		// The three lanes share a heading row; the selected Lesson block has the same focus fill in both themes.
		const heads = lines.map(stripTerminalSequences).find((line) => line.includes("Task chat"))!;
		assert.match(heads, /Tasks[\s\S]*First[\s\S]*Task chat/);
		assert.ok(lines.some((line) => stripTerminalSequences(line).includes("▌ ◆ 1  Trace and apply") && /\x1b\[48;/.test(line)));
	}
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
