import assert from "node:assert/strict";
import { test } from "node:test";
import { backgroundAnsi, foregroundAnsi, rgbColor } from "@earendil-works/pi-tui";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { findTask, writeTask } from "../src/core/plan.ts";
import * as store from "../src/core/store.ts";
import { painter, SPIN } from "../src/view/paint.ts";

const said = (text: string) => ({ type: "text", text });

test("Pair stays hidden on startup and resume until /pair, without taking Pi's keys or ordinary write tools", async (t) => {
	const h = await harness(t, { pairOn: false });
	assert.equal(h.shown(), false); assert.equal(h.key(KEY.toggle), false); assert.equal(h.key(KEY.focus), false);
	assert.equal(h.state.tools.length, 0);
	await h.say("Normal Pi", [call("plain", "write", { path: "a.txt", content: "ordinary Pi" })]);
	assert.equal(h.result("plain").isError, false); assert.equal(h.state.contracts.length, 0);
	await h.command("/pair"); assert.equal(h.shown(), true);
	await h.say("Keep Pair open", [said("A Pair reply")]);
	await h.runtime.switchSession(h.session.sessionFile!);
	assert.equal(h.shown(), false, "even a session saved with Pair open starts hidden");
	assert.equal(h.key(KEY.toggle), false);
	h.state.editorText = "an unsent draft";
	await h.command("/pair"); assert.equal(h.shown(), true); assert.equal(h.state.editorText, "an unsent draft");
	h.key(KEY.toggle); assert.equal(h.shown(), false); h.key(KEY.toggle); assert.equal(h.shown(), true);
	assert.deepEqual(h.errors, []);
});

test("task-list actions align across both groups and wrapped rows have room between buttons", async (t) => {
	const h = await harness(t, { place: "plan" });
	for (const width of [64, 80, 130]) {
		const lines = h.text(width).split("\n");
		const at = (label: string) => { const y = lines.findIndex((line) => line.includes(label)); assert.ok(y >= 0); return { x: lines[y].indexOf(label), y }; };
		const add = at("Add task"), work = at("Work on this plan"), close = at("Close plan"), remove = at("Delete plan"), file = at("Show plan file");
		assert.equal(add.x, close.x); assert.equal(work.x, remove.x);
		const step = work.x - add.x;
		assert.ok([add, work, close, remove, file].every(({ x }) => step ? (x - add.x) % step === 0 : x === add.x));
		if (file.y !== close.y) assert.ok(file.y - remove.y >= 2, "a wrapped button must not touch the row above it");
	}
});

test("controlled action/command errors are modal, consume keys, and preserve an underlying New plan draft", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.pick("Show plan file");
	const lines = h.text().split("\n");
	assert.ok(lines.slice(2, -1).some((line) => line.includes("does not support open")));
	assert.match(h.text(), /Pair error/); h.key("h"); assert.match(h.text(), /Pair error/);
	h.key(KEY.esc); assert.doesNotMatch(h.text(), /Pair error/);
	h.key("h"); h.click("New plan"); for (const ch of "My draft") h.key(ch);
	h.key(KEY.tab); for (const ch of "Keep the goal too") h.key(ch);
	await h.command("/pair missing-plan"); assert.match(h.text(), /Pair error/);
	const errorLines = h.text().split("\n"), y = errorLines.findIndex((line) => line.includes("Close")), x = errorLines[y].indexOf("Close");
	h.key(KEY.enter); h.mouse({ type: "click", button: "left", x, y }); // A second click before redraw must not hit the form underneath.
	assert.match(h.text(), /My draft/); assert.match(h.text(), /Keep the goal too/); assert.match(h.text(), /Create plan/);
	assert.equal(store.entries(h.cwd).length, 1);
	assert.deepEqual(h.errors, []);
});

test("a connection error over Other preserves both the question and the unsent answer", async (t) => {
	const h = await harness(t, { editor: true, place: "plan", approved: [] });
	const plan = h.plan(); store.savePlan(h.cwd, "plan:flow", writeTask(plan, "1", { questions: [{ q: "A new decision?", options: ["Yes", "No"] }] }), plan.revision);
	h.click("1  First"); h.key("1"); h.click("Other…"); h.state.editorText = "my unsent answer";
	h.disconnect(); await until(() => h.text().includes("Pair error"), "disconnect modal");
	assert.equal(h.state.editorText, "my unsent answer"); h.key(KEY.esc);
	assert.match(h.text(), /Ctrl\+\/ back to Pair/);
	await h.session.prompt("my custom answer");
	assert.match(h.text(), /my custom answer/); assert.match(h.text(), /Send answers/);
	assert.deepEqual(h.errors, []);
});

test("approved is green, For the model is collapsed, and Tab—not Enter—expands research and implementation", async (t) => {
	const h = await harness(t, { place: "plan" });
	assert.ok(h.draw().join("\n").includes(h.theme.fg("success", "◆ approved · ready to work")));
	h.click("1  First"); assert.match(h.text(), /For the model/); assert.doesNotMatch(h.text(), /Brief 1/);
	h.key(KEY.enter); assert.doesNotMatch(h.text(), /Brief 1/);
	h.key(KEY.tab); assert.match(h.text(), /Brief 1/);
	h.key(KEY.tab); assert.doesNotMatch(h.text(), /Brief 1/);
});

test("approval animates in For the model even before delivery, explains the wait, and replaces the loader with the collapsed brief", async (t) => {
	let entered!: () => void, release!: () => void;
	const waiting = new Promise<void>((resolve) => { entered = resolve; }), gate = new Promise<void>((resolve) => { release = resolve; });
	const h = await harness(t, { place: "plan", approved: [], extensions: [(pi) => { pi.on("before_agent_start", async () => { entered(); await gate; }); }] });
	h.click("1  First"); h.state.script = [[call("brief", "pair_plan_write", { kind: "task", id: "1", brief: "A newly built brief." })]];
	h.click("Approve");
	try {
		await waiting;
		const before = h.text(), renders = h.state.renders;
		assert.match(before, /For the model.*building/); assert.match(before.split("\n").map((line) => line.split("│")[0]).join(" ").replace(/\s+/g, " "), /answers, research and conversation/);
		assert.ok([...SPIN].every((ch) => !h.text().split("\n").slice(0, 2).join("").includes(ch)), "no redundant header spinner");
		await new Promise((resolve) => setTimeout(resolve, 160));
		assert.ok(h.state.renders > renders, "pending delivery requests animated redraws"); assert.notEqual(h.text(), before);
	} finally { release(); await h.turn(); }
	assert.equal(h.result("brief").isError, false);
	assert.doesNotMatch(h.text(), /building|A newly built brief/); assert.match(h.text(), /For the model/);
	assert.deepEqual(h.errors, []);
});

test("draft research reaches implementation after resume, while approval still writes only the brief", async (t) => {
	const h = await harness(t, { place: "plan", approved: ["2"] }); h.click("1  First");
	const research = "src/flow.ts already handles retries; investigation found the shared adapter reusable.";
	await h.say("Keep this finding", [call("research", "pair_plan_write", { kind: "task", id: "1", research })]);
	assert.equal(findTask(h.plan(), "1")!.research, research);
	h.state.script = [[call("forbidden", "pair_plan_write", { kind: "task", id: "1", research: "Replaced", brief: "Brief" })], [call("approved", "pair_plan_write", { kind: "task", id: "1", brief: "Use the existing adapter; check the flow." })]];
	await h.pick("Approve");
	assert.equal(h.result("forbidden").isError, true); assert.equal(h.result("approved").isError, false);
	assert.equal(findTask(h.plan(), "1")!.research, research);
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair"); h.key("w");
	await h.say("Implement this task", [said("I have the previous findings.")]);
	assert.ok(h.state.contracts.at(-1)!.includes(research)); assert.ok(h.state.tools.at(-1)!.includes("write"));
	assert.deepEqual(h.errors, []);
});

test("interim text does not mark a place unread; queued tasks show on the list and only finished replies get orange badges", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	const first = h.block("release", [said("I will inspect first."), call("inspect", "read", { path: "a.txt" })]);
	const finish = h.block("release", [said("The first task reply is finished.")]);
	const queued = h.block("release", [said("The second task reply is finished.")]);
	h.state.script = [first.step, finish.step, queued.step];
	const running = h.session.prompt("Discuss the first task");
	const notice = () => h.draw()[0].includes(painter(h.theme, true).notice(" Plan "));
	try {
		await first.entered; h.key("w"); first.release(); await finish.entered;
		assert.match(h.text(), /working/); assert.equal(notice(), false, "interim assistant text isn't a completed reply");
		h.key("p"); h.click("2  Second"); await h.session.prompt("Queue this task", { streamingBehavior: "steer" });
		h.key("p"); const lines = h.text().split("\n"), second = lines.findIndex((line) => line.includes("2  Second"));
		assert.ok(lines.slice(second, second + 3).some((line) => line.includes("⏳ 1 queued")));
		finish.release(); await queued.entered;
		h.key("w"); assert.equal(notice(), true); assert.doesNotMatch(h.draw()[0], /\x1b\[4m/);
		h.key("p"); h.click("1  First"); h.key("w"); assert.equal(notice(), false, "visiting the completed reply clears it; the other task is still working");
	} finally { first.release(); finish.release(); queued.release(); await running; await h.turn(); }
	assert.equal(notice(), true, "the second task gets its badge only when it too finishes");
	assert.deepEqual(h.errors, []);
});

test("header gradients preserve badge backgrounds and never mistake RGB channels for SGR resets", async (t) => {
	const h = await harness(t), p = painter(h.theme, true);
	const badge = p.notice(" Plan ");
	assert.ok(p.band(`before ${badge} after`, 32, "customMessageBg", "selectedBg").includes(badge));
	const child = backgroundAnsi(rgbColor(232, 151, 64), "truecolor") + foregroundAnsi(rgbColor(49, 49, 49), "truecolor") + "child" + "\x1b[39;49m";
	assert.ok(p.band(child, 12, "customMessageBg", "selectedBg").includes(child));
});

test("incomplete answers report a modal error without discarding the question or its choices", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const plan = h.plan(); store.savePlan(h.cwd, "plan:flow", writeTask(plan, "1", { questions: [{ q: "A decision?", options: ["Yes", "No"] }] }), plan.revision);
	h.click("1  First"); h.key("1"); h.key(KEY.right); h.click("Send answers");
	assert.match(h.text(), /Pair error/); h.key(KEY.esc); h.key(KEY.left);
	assert.match(h.text(), /A decision/); h.click("Yes");
	assert.match(h.text(), /→ Yes/); assert.deepEqual(h.errors, []);
});

test("stopping a request is not a new completed reply notification", async (t) => {
	const h = await harness(t), block = h.block("abort");
	h.state.script = [block.step]; const running = h.session.prompt("A request I will stop");
	await block.entered; h.key("h"); await h.session.abort(); await running; await h.turn();
	assert.equal(h.draw()[0].includes(painter(h.theme, true).notice(" Work ")), false);
	assert.deepEqual(h.errors, []);
});
