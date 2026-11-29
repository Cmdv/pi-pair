/** Learning Steps and Build cards preview real source, including while passively browsing. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { learning, prepare, open, KEY } from "./fixtures/learning.ts";
import { call, harness } from "./fixtures/shell.ts";
import * as store from "../src/app/workspace.ts";
import { defaultProfile } from "../src/core/work/profile.ts";

const settle = async (h: { turn(): Promise<unknown> }) => { await h.turn(); await new Promise((resolve) => setTimeout(resolve, 50)); };
const shows = (h: { state: { views: unknown[] } }) => h.state.views.filter((view: any) => view[0] === "show").length;

test("a Lesson Step's source is previewed while browsing a Work Pi is not working on", async (t) => {
	const e = await learning(t, { approach: "checked", editor: true }); await prepare(e, "code");
	const h = e.h, other = await store.createWork(h.cwd, "Other", { intent: "Something else", profile: defaultProfile() });
	await open(h, other.id); await settle(h); h.key("h"); await settle(h);
	h.click("Delivery A"); await settle(h); h.key("s"); await settle(h); h.key(">"); await settle(h);
	assert.equal(shows(h), 1, "selecting the Code Step shows its file");
	assert.deepEqual((h.state.views.find((view: any) => view[0] === "show") as any)[1].ranges, [{ path: "a.txt", start_line: 1, end_line: 1 }]);
	assert.deepEqual(h.errors, []);
});

test("a Build card's source is previewed while browsing a Work Pi is not working on", async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Explain this", [call("read-card", "read", { path: "a.txt" })], [call("card", "pair_card", { path: "a.txt", start_line: 1, text: "About line one.", kind: "explain" })]);
	const other = await store.createWork(h.cwd, "Other", { intent: "Something else", profile: defaultProfile() });
	await open(h, other.id); await settle(h); h.key("h"); await settle(h);
	const before = shows(h);
	h.click("Delivery A"); await settle(h); h.click("1  First"); await settle(h); h.click("1 card"); await settle(h);
	assert.ok(shows(h) > before, h.text());
	assert.deepEqual(h.errors, []);
});

test("leaving the Lesson reader closes the preview", async (t) => {
	const e = await learning(t, { approach: "checked", editor: true }); await prepare(e, "code");
	const h = e.h; h.key("s"); await settle(h); h.key(">"); await settle(h);
	const last = () => (h.state.views.at(-1) as any)?.[0];
	assert.equal(last(), "show");
	h.key(KEY.esc); await settle(h);
	assert.match(h.text(), /Lessons/, "back on the Task overview");
	assert.equal(last(), "clear", JSON.stringify(h.state.views));
	assert.deepEqual(h.errors, []);
});

test("leaving a Build Cards screen closes the preview", async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Explain this", [call("read-card", "read", { path: "a.txt" })], [call("card", "pair_card", { path: "a.txt", start_line: 1, text: "About line one.", kind: "explain" })]);
	h.click("1 card"); await settle(h);
	assert.equal((h.state.views.at(-1) as any)?.[0], "show");
	h.key(KEY.esc); await settle(h);
	assert.equal((h.state.views.at(-1) as any)?.[0], "clear", JSON.stringify(h.state.views));
	assert.deepEqual(h.errors, []);
});

for (const [name, leave] of [["Esc", (h: any) => h.key(KEY.esc)], ["Home", (h: any) => h.key("h")], ["Esc twice", (h: any) => { h.key(KEY.esc); h.key(KEY.esc); }], ["Left", (h: any) => h.key(KEY.left)]] as const) test(`browsed Work: leaving the selected Step by ${name} closes the preview`, async (t) => {
	const e = await learning(t, { approach: "checked", editor: true }); await prepare(e, "code");
	const h = e.h, other = await store.createWork(h.cwd, "Other", { intent: "Something else", profile: defaultProfile() });
	await open(h, other.id); await settle(h); h.key("h"); await settle(h);
	h.click("Delivery A"); await settle(h); h.key("s"); await settle(h); h.key(">"); await settle(h);
	assert.equal((h.state.views.at(-1) as any)?.[0], "show");
	leave(h); await settle(h);
	assert.equal((h.state.views.at(-1) as any)?.[0], "clear", `${name}: ${JSON.stringify(h.state.views)}\n${h.text().split("\n").slice(0, 8).join("\n")}`);
});

for (const [name, leave] of [["Esc", (h: any) => h.key(KEY.esc)], ["Home", (h: any) => h.key("h")], ["Left", (h: any) => h.key(KEY.left)]] as const) test(`browsed Build Work: leaving Cards by ${name} closes the preview`, async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Explain this", [call("read-card", "read", { path: "a.txt" })], [call("card", "pair_card", { path: "a.txt", start_line: 1, text: "About line one.", kind: "explain" })]);
	const other = await store.createWork(h.cwd, "Other", { intent: "Something else", profile: defaultProfile() });
	await open(h, other.id); await settle(h); h.key("h"); await settle(h);
	h.click("Delivery A"); await settle(h); h.click("1  First"); await settle(h); h.click("1 card"); await settle(h);
	assert.equal((h.state.views.at(-1) as any)?.[0], "show");
	leave(h); await settle(h);
	assert.equal((h.state.views.at(-1) as any)?.[0], "clear", `${name}: ${JSON.stringify(h.state.views)}\n${h.text().split("\n").slice(0, 10).join("\n")}`);
});

test("multi-Step Lesson: Esc from the second Step closes the preview", async (t) => {
	const e = await learning(t, { approach: "explain", editor: true }); await prepare(e, "read");
	const { teachStep } = await import("../src/core/learning/lesson.ts");
	const at = { path: "a.txt", start_line: 1, end_line: 1 };
	await e.save((w) => teachStep(w, e.task, e.path()!.revision, e.step().id, [{ title: "One", body: "a", at }, { title: "Two", body: "b", at }]) as any);
	const h = e.h; h.key("s"); await settle(h); h.key(">"); await settle(h);
	assert.equal((h.state.views.at(-1) as any)?.[0], "show");
	h.key(KEY.esc); await settle(h);
	assert.equal((h.state.views.at(-1) as any)?.[0], "clear");
	assert.deepEqual(h.errors, []);
});
