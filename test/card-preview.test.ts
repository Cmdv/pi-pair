/** Learning Steps and Build cards preview real source, including while passively browsing. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { learning, prepare, open, KEY, type Harness } from "./fixtures/learning.ts";
import { call, harness } from "./fixtures/shell.ts";
import { shellAction } from "./fixtures/ui-completion.ts";
import * as store from "../src/app/workspace.ts";
import { defaultProfile } from "../src/core/work/profile.ts";

async function browseFromOtherWork(h: Harness) {
	const other = await store.createWork(h.cwd, "Other", { intent: "Something else", profile: defaultProfile() });
	await open(h, other.id); h.key("h"); h.click("Delivery A");
}

async function selectLessonCode(t: TestContext, browse = false) {
	const e = await learning(t, { approach: "checked", editor: true }); await prepare(e, "code");
	const { h } = e;
	if (browse) await browseFromOtherWork(h);
	e.go("Open step"); await shellAction(t, "showRange", () => h.key(">"));
	return h;
}

async function selectBuildCard(t: TestContext, browse = false) {
	const h = await harness(t, { editor: true });
	await h.say("Explain this", [call("read-card", "read", { path: "a.txt" })], [call("card", "pair_card", { path: "a.txt", start_line: 1, text: "About line one.", kind: "explain" })]);
	if (browse) { await browseFromOtherWork(h); h.click("1  First"); }
	await shellAction(t, "showRange", () => h.click("1 card"));
	return h;
}

const range = { path: "a.txt", start_line: 1, end_line: 1 };
async function leavePreview(t: TestContext, h: Harness, leave: () => void) {
	assert.deepEqual(h.state.views.at(-1), ["show", { ranges: [range] }]);
	await shellAction(t, "clearHighlight", leave);
	assert.deepEqual(h.state.views.at(-1), ["clear", { all: true }]);
	assert.deepEqual(h.errors, []);
}

test("a Lesson Step's source is previewed while browsing a Work Pi is not working on", async (t) => {
	const h = await selectLessonCode(t, true);
	assert.deepEqual(h.state.views.filter(([method]) => method === "show"), [["show", { ranges: [range] }]]);
	assert.deepEqual(h.errors, []);
});

test("a Build card's source is previewed while browsing a Work Pi is not working on", async (t) => {
	const h = await selectBuildCard(t, true);
	assert.deepEqual(h.state.views.at(-1), ["show", { ranges: [range] }]);
	assert.deepEqual(h.errors, []);
});

test("leaving the Lesson reader closes the preview", async (t) => {
	const h = await selectLessonCode(t);
	await leavePreview(t, h, () => h.key(KEY.esc));
	assert.match(h.text(), /Lessons/, "back on the Task overview");
});

test("leaving a Build Cards screen closes the preview", async (t) => {
	const h = await selectBuildCard(t);
	await leavePreview(t, h, () => h.key(KEY.esc));
});

for (const [name, keys] of [["Esc", [KEY.esc]], ["Home", ["h"]], ["Esc twice", [KEY.esc, KEY.esc]], ["Left", [KEY.left]]] as const) test(`browsed Work: leaving the selected Step by ${name} closes the preview`, async (t) => {
	const h = await selectLessonCode(t, true);
	await leavePreview(t, h, () => keys.forEach(key => h.key(key)));
});

for (const [name, key] of [["Esc", KEY.esc], ["Home", "h"], ["Left", KEY.left]] as const) test(`browsed Build Work: leaving Cards by ${name} closes the preview`, async (t) => {
	const h = await selectBuildCard(t, true);
	await leavePreview(t, h, () => h.key(key));
});

test("multi-Step Lesson: Esc from the second Step closes the preview", async (t) => {
	const e = await learning(t, { approach: "explain", editor: true }); await prepare(e, "read");
	const { teachStep } = await import("../src/core/learning/lesson.ts");
	await e.save((w) => teachStep(w, e.task, e.path()!.revision, e.step().id, [{ title: "One", body: "a", at: range }, { title: "Two", body: "b", at: range }]) as typeof w);
	const { h } = e;
	e.go("Open step"); await shellAction(t, "showRange", () => h.key(">"));
	await leavePreview(t, h, () => h.key(KEY.esc));
});
