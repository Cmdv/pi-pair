/** Production Lesson reader: real shell, source bridge, owners and independent viewports. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { initTheme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { call, learning, KEY, until } from "./fixtures/learning.ts";
import { savedLessons } from "./saved-lesson-fixtures.ts";
import { scope } from "./workspace-fixtures.ts";
import { shellAction } from "./fixtures/ui-completion.ts";
async function reader(t: TestContext, editor = false, past = false) {
	const e = await learning(t, { editor }), { h } = e;
	h.write("a.txt", "SOURCE_BYTES_NOT_A_LESSON_PREVIEW\n");
	await h.edit(async (store) => {
		const delta = savedLessons(e.record(), past), path = delta.lessonPath!;
		path.approach = "explain";
		const code = path.lessons[0].steps.find((s) => s.kind === "code")!; if (code.kind === "code") code.at = { path: "a.txt", start_line: 1, end_line: 1 };
		const read = path.lessons[0].steps[0]; if (read.kind === "read") read.body = Array.from({ length: 100 }, (_, i) => `Paragraph ${i}: a name binds a value; reading is not progress.`).join("\n\n");
		for (let i = 0; i < 14; i++) path.lessons[0].steps.push({ id: `extra-${i}`, title: `Extra reading ${i}`, kind: "read", body: `Extra body ${i}.` });
		if (past) path.lessons.push({ id: "now", title: "Current reading", state: "taught", steps: [{ id: "now-text", title: "Current text", kind: "read", body: "The next saved lesson." }] }, { id: "later", title: "Future topic", state: "untaught", steps: [] });
		await store.saveLocal(scope(store, e.id), delta);
	});
	h.key("l"); h.click("1  Trace and apply"); return e;
}
const plain = (h: Awaited<ReturnType<typeof reader>>["h"], width = 130) => h.draw(width).map(stripTerminalSequences);

test("arrows, Tab, click and paging keep Step selection and text scroll independent, including reopen", async (t) => {
	const e = await reader(t), { h } = e, before = structuredClone(e.record());
	assert.match(h.text(), /20 steps · 2 to do/); assert.match(h.text(), /Paragraph 0/); assert.match(h.text(), /↓ more/);
	h.key("\x1b[6~"); const paged = h.text(); assert.doesNotMatch(paged, /Paragraph 0:/); assert.match(paged, /↑ more/);
	// Re-entering the same Lesson and Step retains its own saved reading position.
	h.key(KEY.esc); h.key(KEY.enter); assert.doesNotMatch(h.text(), /Paragraph 0:/);
	h.mouse({ type: "wheel", x: 40, y: 8, wheelDelta: 8 });
	assert.doesNotMatch(h.text(), /Paragraph 0:/, "scrolling the Step list never moves its reading pane");
	assert.match(h.text(), /Step 1 chat/, "list scrolling alone does not select a different Step");
	h.key(">"); assert.match(h.text(), /Code/); assert.match(h.text(), /Find the binding/);
	h.key("<"); assert.doesNotMatch(h.text(), /Paragraph 0:/);
	h.key(KEY.right); assert.match(h.text(), /Read/); h.key(KEY.left);
	h.key(KEY.down); assert.match(h.text(), /Code/); h.key(KEY.up);
	h.key(KEY.left); assert.match(h.text(), /Lesson chat/); assert.match(h.nativeDock(), /Lesson 1/);
	h.key(KEY.right); assert.match(h.text(), /Step 1 chat/); assert.match(h.nativeDock(), /Step 1/);
	h.key(KEY.tab); h.draw(); h.key("\x1b[6~"); assert.doesNotMatch(h.text(), /Paragraph 0:/);
	// The Step list has its own viewport; selecting a later Step cannot scroll its reading text off screen.
	for (let i = 0; i < 15; i++) h.key(">");
	assert.match(h.text(), /Extra body 9/); assert.match(h.text(), /↑ more/);
	h.key(KEY.esc); h.key(KEY.enter); assert.match(h.text(), /Extra body 9/);
	h.key("c"); h.key("r"); assert.doesNotMatch(plain(h).slice(0, 4).join("\n"), /Cards|References|Steps/);
	h.key("l"); h.draw(); h.key(KEY.left); h.key(KEY.right);
	const centre = () => plain(h).map(row => row.split("┆")[1] ?? "").join("\n");
	assert.match(centre(), / First ─/); assert.match(centre(), / Lessons ━/, "native Lessons, not the short task intro, has focus");
	h.key(KEY.right); assert.doesNotMatch(centre(), /━/, "task chat quiets both centre subsections");
	h.key(KEY.left); assert.match(centre(), / Lessons ━/); assert.doesNotMatch(centre(), / First ━/);
	h.key(KEY.left); assert.doesNotMatch(centre(), /━/, "the Tasks rail quiets both centre subsections");
	assert.deepEqual(e.record(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("selecting Code previews a real range, Enter opens it, and prose never becomes an inline source preview", async (t) => {
	const e = await reader(t, true), { h } = e, before = structuredClone(e.record());
	assert.equal(h.state.views.filter((v: any) => v[0] === "show").length, 0);
	await shellAction(t, "showRange", () => h.click("Find the binding"));
	const show = h.state.views.find((v: any) => v[0] === "show") as any;
	assert.deepEqual(show[1].ranges, [{ path: "a.txt", start_line: 1, end_line: 1 }]);
	assert.doesNotMatch(h.text(), /SOURCE_BYTES_NOT_A_LESSON_PREVIEW|PRIVATE_TRY_KEY|OTHER_FEEDBACK/);
	const opened = () => h.state.views.filter((v: any) => v[0] === "open_location").length;
	assert.equal(opened(), 0); await shellAction(t, "editAt", () => h.key(KEY.enter)); assert.equal(opened(), 1);
	await shellAction(t, "clearHighlight", () => h.key("<")); assert.equal((h.state.views.at(-1) as any)[0], "clear");
	assert.deepEqual(e.record(), before); assert.deepEqual(h.errors, []);
});

test("Code selection and Enter explain missing editor support without fabricating a preview", async (t) => {
	const e = await reader(t), { h } = e, before = structuredClone(e.record());
	h.key(">"); await until(() => /No supporting editor|Connect.*editor/.test(h.text()), "preview refusal");
	assert.equal(h.state.views.length, 0); h.key(KEY.enter); await until(() => /Pair error[\s\S]*editor/i.test(h.text()), "open refusal");
	assert.match(h.text(), /Pair error[\s\S]*editor/i, "opening without an editor is explicitly refused");
	assert.deepEqual(e.record(), before);
});

test("paused Lessons stay browsable from Build without Question, Exercise or advance actions", async t => {
	const e = await reader(t), { h } = e, before = structuredClone(e.record().contexts);
	h.key("s"); h.click("[ On "); await h.pick("○ Off"); h.key(KEY.esc);
	for (let i = 0; i < 4; i++) h.key(">");
	assert.match(h.text(), /Step 5 chat/);
	assert.doesNotMatch(h.text(), /check my changes|attach output|approve step|next lesson/i);
	h.key("k"); h.key(">"); assert.match(h.text(), /This saved Question is read-only/);
	h.key(KEY.enter); h.key("n"); await h.pick("Back to Build", true);
	assert.doesNotMatch(h.text(), /check my changes/i); await h.pick("Read Lessons", true);
	assert.match(h.text(), /Read-only/); assert.deepEqual(e.record().contexts, before); assert.equal(h.state.seen.length, 0);
});

test("past Questions and Tries remain read-only and future Lessons cannot be entered", async (t) => {
	const e = await reader(t, false, true), { h } = e, before = structuredClone(e.record());
	h.key(">"); h.key(">"); assert.match(h.text(), /Exercise/); assert.doesNotMatch(h.text(), /check my changes/i);
	h.key(">"); assert.match(h.text(), /Question/); assert.match(h.text(), /Not correct\./); assert.doesNotMatch(h.text(), /Choose answer/);
	h.key(KEY.enter); assert.deepEqual(e.record(), before); assert.equal(h.state.contracts.length, 0);
	h.key(KEY.left); h.click("3 Future topic"); assert.match(h.text(), /Later lesson/); h.key(KEY.esc);
	assert.match(h.text(), /Question/); assert.deepEqual(e.record(), before);
	h.key(KEY.esc); assert.match(h.text(), /Task chat/); assert.deepEqual(h.errors, []);
});

test("explicit Next opens the new Lesson at its first saved Step without completing the task", async (t) => {
	const e = await reader(t, false, true), { h } = e;
	h.key(">"); h.key(KEY.esc); h.click("2  Current reading");
	assert.match(h.text(), /The next saved lesson/);
	h.state.script = [[call("next-steps", "pair_lesson", { action: "teach", content: [
		{ title: "First saved Step", kind: "read", body: "OPENED_AT_STEP_ZERO" },
		{ title: "Second saved Step", kind: "read", body: "NOT_THE_SELECTED_BODY" },
	] })], []];
	await h.settledRequest("prepare the next Lesson", () => h.key("n"));
	assert.equal(e.work().lessonPath!.position, 2); assert.equal(h.result("next-steps")?.isError, false);
	assert.match(h.text(), /OPENED_AT_STEP_ZERO/); assert.doesNotMatch(h.text(), /NOT_THE_SELECTED_BODY/);
	assert.ok(!e.record().completedTasks?.length); assert.equal(e.record().status, "open"); assert.match(h.state.contracts.at(-1)!, /Future topic/); assert.deepEqual(h.errors, []);
});

for (const appearance of ["dark", "light"] as const) test(`Idle Lesson panes, folds and focus fit 100×30 and 120×40 (${appearance})`, async (t) => {
	initTheme(appearance); t.after(() => initTheme("dark")); const e = await reader(t), { h } = e;
	assert.equal(h.theme.appearance, appearance);
	for (const [width, height] of [[100, 30], [120, 40]]) {
		const dockRows = h.nativeDock(width).split("\n").length; h.resize(height - dockRows);
		const lines = h.draw(width), text = lines.map(stripTerminalSequences).join("\n"), complete = h.text(width).split("\n");
		assert.ok(complete.length <= height, "the native prompt and Pair share the terminal height"); assert.ok(complete.every((line) => visibleWidth(line) <= width));
		assert.match(text, /Lessons/); assert.match(text, /20 steps/); assert.match(text, /Step 1 chat/); assert.match(text, /Read/);
		assert.doesNotMatch(text, /╌╌ Activity/, "an idle reader has no live activity panel"); assert.match(text, /next lesson/); assert.doesNotMatch(text, /Cards \(|References/);
		assert.match(h.nativeDock(width), /Write.*Step 1|Write.*Send/i, "the real prompt stays below the reader");
		assert.match(text, /20 steps[^\n]*━/, "the focused Step list has a heavy heading rule");
		assert.match(text, /Exercise · (?:done ✓|to do)/, "compact rows show kind and check state");
		assert.match(text, /new/, "unseen Steps have a new marker");
		assert.ok(lines.some((line) => stripTerminalSequences(line).includes("▌1 ▤") && /\x1b\[48;/.test(line)), "selected Step has filled focus and gutter");
		h.key(KEY.right); const reading = plain(h, width).join("\n");
		assert.match(reading, /▤ Read[^\n]*━/, "the reading pane owns the focus rule");
		assert.match(reading, /▌1 ▤/, "the chosen row retains a muted gutter away from list focus");
		h.key(KEY.left);
		h.key("["); h.key("]"); const folded = plain(h, width).join("\n");
		assert.match(folded, /20 steps/); assert.match(folded, /Paragraph 0/);
		h.key("["); h.key("]");
		h.key("i"); await new Promise((resolve) => setTimeout(resolve, 130));
		h.resize(height - h.nativeDock(width).split("\n").length);
		const composing = h.text(width).split("\n");
		assert.ok(composing.length <= height && composing.every((line) => visibleWidth(line) <= width), "expanded native prompt cannot overlap the reader or footer");
		assert.match(composing.join("\n"), /next lesson[\s\S]*Back.*Step 1/, "the footer and real prompt retain their own rows");
		h.key(KEY.esc); await new Promise((resolve) => setTimeout(resolve, 130));
	}
	assert.deepEqual(h.errors, []);
});
