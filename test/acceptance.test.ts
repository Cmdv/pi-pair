import assert from "node:assert/strict";
import { test } from "node:test";
import { backgroundAnsi, foregroundAnsi, rgbColor } from "@earendil-works/pi-tui";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { addTasks, approveTask, findTask, writeTask } from "../src/core/plan.ts";
import * as store from "../src/core/store.ts";
import { painter, SPIN } from "../src/view/paint.ts";

const said = (text: string) => ({ type: "text", text });

test("Pair stays hidden on startup and resume until /pair:start, without taking Pi's keys or ordinary write tools", async (t) => {
	const h = await harness(t, { pairOn: false });
	assert.equal(h.shown(), false); assert.equal(h.key(KEY.toggle), false); assert.equal(h.key(KEY.focus), false);
	assert.equal(h.state.tools.length, 0);
	await h.say("Normal Pi", [call("plain", "write", { path: "a.txt", content: "ordinary Pi" })]);
	assert.equal(h.result("plain").isError, false); assert.equal(h.state.contracts.length, 0);
	await h.command("/pair:start"); assert.equal(h.shown(), true);
	await h.say("Keep Pair open", [said("A Pair reply")]);
	await h.runtime.switchSession(h.session.sessionFile!);
	assert.equal(h.shown(), false, "even a session saved with Pair open starts hidden");
	assert.equal(h.key(KEY.toggle), false);
	h.state.editorText = "an unsent draft";
	await h.command("/pair:start"); assert.equal(h.shown(), true); assert.equal(h.state.editorText, "an unsent draft");
	h.key(KEY.toggle); assert.equal(h.shown(), false); h.key(KEY.toggle); assert.equal(h.shown(), true);
	assert.deepEqual(h.errors, []);
});

test("--pair opens the TUI without sending a prompt, but leaves RPC unchanged", async (t) => {
	for (const mode of ["tui", "rpc"] as const) await t.test(mode, async (t) => {
		const h = await harness(t, { pairOn: false, startPair: true, mode });
		assert.equal(h.shown(), mode === "tui");
		assert.equal(h.state.tools.length, 0);
		assert.equal(h.session.messages.filter((message) => message.role === "user").length, 0);
		if (mode === "tui") {
			assert.match(h.text(), /i Write/, "editor launches start in Pair navigation");
			assert.equal(h.key("i"), true, "composing is explicit");
			assert.equal(h.key("a"), false, "letters belong to Pi's prompt after opening it");
			h.key(KEY.toggle); assert.equal(h.shown(), false);
		}
		assert.deepEqual(h.errors, []);
	});
});

test("short plan actions flow side by side and wrap onto the next line without gaps", async (t) => {
	const h = await harness(t, { place: "plan" });
	for (const width of [42, 64, 80, 130, 200]) {
		const lines = h.text(width).split("\n"), labels = ["Add task", "Start work", "Close", "Delete", "Show file"];
		const positions = labels.map((label) => { const y = lines.findIndex((line) => line.includes(label)); assert.ok(y >= 0); return { x: lines[y].indexOf(label), y }; });
		for (let i = 1; i < positions.length; i++) {
			const before = positions[i - 1], now = positions[i];
			if (now.y === before.y) assert.equal(now.x, before.x + labels[i - 1].length + 3);
			else { assert.equal(now.y, before.y + 1); assert.equal(now.x, positions[0].x); }
		}
	}
	h.click("Show file"); await h.turn(); assert.match(h.text(), /Pair error/); h.key(KEY.esc);
	h.key("e"); await h.turn(); assert.equal(h.plan().closed, true);
	h.key("r"); await h.turn(); assert.equal(h.plan().closed, undefined);
	h.key("s"); await h.turn(); assert.match(h.text(), /0% complete/); assert.equal(h.state.contracts.length, 0);
	await h.pick("1  First"); assert.equal(h.state.contracts.length, 1); assert.ok(h.state.tools.at(-1)!.includes("write"));
	assert.deepEqual(h.errors, []);
});

test("controlled action/command errors are modal, consume keys, and preserve an underlying New plan draft", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.pick("Show file");
	const lines = h.text().split("\n");
	assert.ok(lines.slice(3, -1).some((line) => line.includes("does not support open")));
	assert.match(h.text(), /Pair error/); h.key("h"); assert.match(h.text(), /Pair error/);
	h.key(KEY.esc); assert.doesNotMatch(h.text(), /Pair error/);
	h.key("h"); h.click("New plan"); for (const ch of "My draft") h.key(ch);
	h.key(KEY.tab); for (const ch of "Keep the goal too") h.key(ch);
	await h.command("/pair:start missing-plan"); assert.match(h.text(), /Pair error/);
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
	assert.match(h.text(), /Esc Back/);
	await h.session.prompt("my custom answer");
	assert.match(h.text(), /my custom answer/); assert.match(h.text(), /Send answers/);
	assert.deepEqual(h.errors, []);
});

test("approved is green, and research and implementation brief expand independently with Tab or a click—not Enter", async (t) => {
	const h = await harness(t, { place: "plan" }), research = "Reuse the saved adapter finding.";
	const plan = h.plan(); store.savePlan(h.cwd, "plan:flow", approveTask(writeTask(plan, "1", { research }), "1"), plan.revision);
	const before = h.plan();
	assert.ok(h.draw().join("\n").includes(h.theme.fg("success", "◆ approved · ready to work")));
	h.click("1  First"); assert.match(h.text(), /Research.*saved/); assert.match(h.text(), /Implementation brief.*saved/);
	assert.doesNotMatch(h.text(), /For the model|Reuse the saved adapter finding|Brief 1/);
	h.key(KEY.enter); assert.doesNotMatch(h.text(), /Reuse the saved adapter finding/);
	h.key(KEY.tab); assert.match(h.text(), /Reuse the saved adapter finding/); assert.doesNotMatch(h.text(), /Brief 1/);
	h.key(KEY.tab); h.key(KEY.down); h.key(KEY.enter); assert.doesNotMatch(h.text(), /Brief 1/);
	h.key(KEY.tab); assert.match(h.text(), /Brief 1/); assert.doesNotMatch(h.text(), /Reuse the saved adapter finding/);
	h.click("Research"); assert.match(h.text(), /Reuse the saved adapter finding/); assert.match(h.text(), /Brief 1/);
	h.click("Implementation brief"); assert.match(h.text(), /Reuse the saved adapter finding/); assert.doesNotMatch(h.text(), /Brief 1/);
	assert.deepEqual(h.plan(), before); assert.deepEqual(h.errors, []);
});

test("research-only drafts show a pending brief, and missing research is explicit", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }), research = "An investigation already completed.";
	let plan = h.plan(); store.savePlan(h.cwd, "plan:flow", writeTask(plan, "1", { research, brief: "" }), plan.revision);
	h.click("1  First"); assert.match(h.text(), /Research.*saved/); assert.match(h.text(), /Implementation brief.*pending approval/);
	h.click("Research"); assert.match(h.text(), /An investigation already completed/);
	assert.equal(h.state.contracts.length, 0, "reading research does not request a brief");
	h.click("Next task"); assert.match(h.text(), /Research.*none saved/); assert.match(h.text(), /Implementation brief.*saved/);
	plan = h.plan(); store.savePlan(h.cwd, "plan:flow", writeTask(plan, "2", { brief: "" }), plan.revision);
	assert.match(h.text(), /Research.*none saved/); assert.match(h.text(), /Implementation brief.*pending approval/);
	assert.doesNotMatch(h.text(), /For the model/); assert.deepEqual(h.errors, []);
});

test("approval animates only the implementation brief while saved research remains readable", async (t) => {
	let entered!: () => void, release!: () => void;
	const waiting = new Promise<void>((resolve) => { entered = resolve; }), gate = new Promise<void>((resolve) => { release = resolve; });
	const h = await harness(t, { place: "plan", approved: [], extensions: [(pi) => { pi.on("before_agent_start", async () => { entered(); await gate; }); }] });
	const research = "Reuse this saved finding without investigating again.", plan = h.plan();
	store.savePlan(h.cwd, "plan:flow", writeTask(plan, "1", { research, brief: "" }), plan.revision);
	h.click("1  First"); h.click("Research"); h.state.script = [[call("brief", "pair_plan_write", { kind: "task", id: "1", brief: "A newly built brief." })]];
	h.click("Approve");
	try {
		await waiting;
		const before = h.text(), renders = h.state.renders;
		assert.match(before, /Research.*saved/); assert.match(before, /Reuse this saved finding without investigating again/);
		assert.match(before, /Implementation brief.*building/); assert.match(before.split("\n").map((line) => line.split("│")[0]).join(" ").replace(/\s+/g, " "), /answers, saved research and conversation/);
		h.click("Research"); assert.doesNotMatch(h.text(), /Reuse this saved finding without investigating again/);
		h.click("Research"); assert.match(h.text(), /Reuse this saved finding without investigating again/);
		assert.ok([...SPIN].every((ch) => !h.text().split("\n").slice(0, 3).join("").includes(ch)), "no redundant header spinner");
		await new Promise((resolve) => setTimeout(resolve, 160));
		assert.ok(h.state.renders > renders, "pending delivery requests animated redraws"); assert.notEqual(h.text(), before);
	} finally { release(); await h.turn(); }
	assert.equal(h.result("brief").isError, false);
	assert.doesNotMatch(h.text(), /building|A newly built brief/); assert.match(h.text(), /Implementation brief.*saved/);
	assert.match(h.text(), /Reuse this saved finding without investigating again/);
	h.click("Implementation brief"); assert.match(h.text(), /A newly built brief/);
	assert.equal(findTask(h.plan(), "1")!.research, research);
	assert.deepEqual(h.errors, []);
});

test("queued approval keeps saved details readable and its brief status belongs only to the queued task", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	let plan = writeTask(h.plan(), "1", { research: "First task findings." });
	plan = writeTask(plan, "2", { research: "Second task findings." });
	store.savePlan(h.cwd, "plan:flow", plan, plan.revision);
	h.click("1  First");
	const discussing = h.block("release", [said("Discussion finished.")]);
	const building = h.block("release", [call("queued-brief", "pair_plan_write", { kind: "task", id: "2", brief: "The queued implementation brief." })]);
	h.state.script = [discussing.step, building.step];
	const running = h.session.prompt("Discuss the first task");
	try {
		await discussing.entered; h.click("Next task"); h.click("Research"); h.click("Approve");
		assert.match(h.text(), /Implementation brief.*queued/); assert.doesNotMatch(h.text(), /Implementation brief.*building/);
		assert.match(h.text(), /Second task findings/);
		h.click("Implementation brief"); assert.match(h.text(), /Brief 2/);
		h.click("Next task"); assert.match(h.text(), /Implementation brief.*saved/); assert.doesNotMatch(h.text(), /Implementation brief.*queued|Second task findings|Brief 2/);
		h.click("Research"); assert.match(h.text(), /First task findings/);
		h.click("Next task"); assert.match(h.text(), /Second task findings/); assert.match(h.text(), /Brief 2/);
		discussing.release(); await building.entered;
		assert.match(h.text(), /Implementation brief.*building/); assert.match(h.text(), /Second task findings/);
	} finally { discussing.release(); building.release(); await running; await h.turn(); }
	assert.equal(h.result("queued-brief").isError, false);
	assert.equal(findTask(h.plan(), "2")!.research, "Second task findings.");
	assert.match(h.text(), /Implementation brief.*saved/); assert.doesNotMatch(h.text(), /Implementation brief.*building|Implementation brief.*queued/);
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
	h.key(KEY.esc); await h.pick("Start work");
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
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
		h.key("p"); h.key("b"); h.click("2  Second"); await h.session.prompt("Queue this task", { streamingBehavior: "steer" });
		h.key("b"); const lines = h.text().split("\n"), second = lines.findIndex((line) => line.includes("2  Second"));
		assert.ok(lines.slice(second, second + 3).some((line) => line.includes("⏳ 1 queued")));
		finish.release(); await queued.entered;
		h.key("w"); assert.equal(notice(), true); assert.doesNotMatch(h.draw()[0], /\x1b\[4m/);
		h.key("p"); h.click("1  First"); h.key("w"); assert.equal(notice(), false, "visiting the completed reply clears it; the other task is still working");
	} finally { first.release(); finish.release(); queued.release(); await running; await h.turn(); }
	assert.equal(notice(), true, "the second task gets its badge only when it too finishes");
	h.key("p"); h.key(KEY.esc);
	assert.ok(h.draw().join("\n").includes(painter(h.theme, true).fg("notice", "● new reply")), "task cards use orange too");
	assert.doesNotMatch(h.text().split("\n").at(-1)!, /The model replied/);
	assert.deepEqual(h.errors, []);
});

test("header gradients preserve badge backgrounds and never mistake RGB channels for SGR resets", async (t) => {
	const h = await harness(t), p = painter(h.theme, true);
	const badge = p.notice(" Plan "), mode = h.theme.getColorMode();
	assert.ok(badge.includes(foregroundAnsi(rgbColor(255, 255, 255), mode) + "P" + foregroundAnsi(rgbColor(24, 24, 24), mode)));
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

test("ordinary questions on an approved task say working, not building, and replies add no footer news", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	const block = h.block("release", [said("An answer to the new question.")]);
	h.state.script = [block.step]; const running = h.session.prompt("Another question about this approved task");
	try {
		await block.entered; assert.match(h.text(), /working/); assert.doesNotMatch(h.text(), /building brief|Implementation brief.*building/);
		h.key("w");
	} finally { block.release(); await running; await h.turn(); }
	assert.doesNotMatch(h.text().split("\n").at(-1)!, /The model replied|An answer|Task 1/);
	assert.deepEqual(h.errors, []);
});

test("a narrow plan heading wraps the approval count and meter below it on the left", async (t) => {
	const h = await harness(t, { place: "plan" });
	for (const width of [42, 64, 80, 130]) {
		const lines = h.text(width).split("\n"), heading = lines.findIndex((line) => line.includes("Plans ›")), meter = lines.findIndex((line) => /[█░]{10}/.test(line));
		const w = width - 3, lw = w - Math.min(Math.max(26, Math.floor(w * 0.36)), w - 18) - 2;
		assert.ok(meter >= heading); assert.match(lines.slice(heading, meter + 1).map((line) => line.slice(0, lw + 2)).join(" ").replace(/\s+/g, " "), /2 of 2 approved/);
		if (width <= 64) { assert.ok(meter > heading); assert.equal(lines[heading + 1].indexOf("2 of 2"), 2); if (meter > heading + 1) assert.equal(lines[meter].search(/[█░]{10}/), 2); }
		assert.match(h.text(width), /Conversation/); assert.doesNotMatch(h.text(width), /Conversation · about the plan/);
	}
});

test("switching header sections restores the task, scroll and selected note; Esc still returns to the parent", async (t) => {
	const h = await harness(t, { editor: true }); h.write("a.txt", "first\nsecond\n");
	await h.say("Leave two notes", [call("note-1", "pair_note", { path: "a.txt", start_line: 1, note: "First note", kind: "guidance" }), call("note-2", "pair_note", { path: "a.txt", start_line: 2, note: "Second note", kind: "guidance" })]);
	let plan = h.plan(); plan = addTasks(plan, ["Third", "Fourth"]); plan = writeTask(plan, "4", { text: Array.from({ length: 24 }, (_, i) => `Task four paragraph ${i}.`).join("\n\n") });
	store.savePlan(h.cwd, "plan:flow", plan, plan.revision);
	h.key("p"); h.click("4  Fourth"); h.resize(20); h.draw(); h.mouse({ type: "wheel", x: 5, y: 8, wheelDelta: 5 });
	// Native scrollbars hide on navigation; compare the restored reading position, not their transient visibility.
	const taskText = () => h.text().replace(/[┃│]/g, " "), taskPage = taskText();
	h.key("w"); h.key("n"); h.key(KEY.down); h.draw();
	await until(() => h.state.views.some(([method, args]) => method === "show" && args.ranges[0].start_line === 2), "second note selected");
	const header = h.text().split("\n")[0]; h.mouse({ type: "click", button: "left", x: header.indexOf("Plan"), y: 0 });
	assert.equal(taskText(), taskPage, "header clicks return to task four at the same reading position");
	h.key("w"); h.draw(); await until(() => h.state.views.at(-1)?.[0] === "show" && h.state.views.at(-1)?.[1].ranges[0].start_line === 2, "return to second note");
	h.key(KEY.esc); assert.equal(taskText(), taskPage, "Notes returns to its captured originating page");
	h.key(KEY.esc); assert.match(h.text(), /Tasks.*Enter opens a task/);
	h.key("w"); assert.match(h.text(), /Open notes/); h.key("p"); assert.match(h.text(), /Tasks.*Enter opens a task/);
	assert.deepEqual(h.errors, []);
});

test("closing and reopening Options preserves Talk's manual scroll and the Options cursor", async (t) => {
	const h = await harness(t); h.resize(20);
	await h.say("A long reply", [said(Array.from({ length: 45 }, (_, i) => `Reply line ${i}`).join("\n"))]);
	h.key("c"); h.draw(); h.mouse({ type: "wheel", x: 5, y: 8, wheelDelta: -6 }); const talk = h.text();
	h.key("o"); h.key(KEY.right); const options = h.text();
	h.key(KEY.esc); assert.equal(h.text(), talk); h.key("o"); assert.equal(h.text(), options);
	assert.deepEqual(h.errors, []);
});

test("stopping a request is not a new completed reply notification", async (t) => {
	const h = await harness(t), block = h.block("abort");
	h.state.script = [block.step]; const running = h.session.prompt("A request I will stop");
	await block.entered; h.key("h"); await h.session.abort(); await running; await h.turn();
	assert.equal(h.draw()[0].includes(painter(h.theme, true).notice(" Work ")), false);
	assert.deepEqual(h.errors, []);
});
