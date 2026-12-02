/** Questions, interruptions and native prompt input stay with their owning Work task. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { approveTask, writeTask } from "../src/core/plans/plan.ts";
import { savePlan } from "./fixtures/records.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const question = [call("question", "pair_ask", { questions: [{ label: "Direction", question: "Which task direction?", options: ["Left", "Right"] }] })];

test("model questions leave a draft alone, open on request, and auto-open for an empty composer", async (t) => {
	const h = await harness(t); h.key("i"); h.state.editorText = "keep this unsent draft";
	h.state.script = [question]; const running = h.session.prompt("Ask about this task");
	try {
		await until(() => h.nativeDock().includes("? questions"));
		assert.doesNotMatch(h.text(), /Pair question/);
		assert.match(h.text(), /New question — Work ›/);
		h.mouse({ type: "click", button: "left", x: h.text().split("\n")[2].indexOf("New question"), y: 2 });
		assert.match(h.text(), /Pair question[\s\S]*Which task direction\?/);
		assert.equal(h.state.editorText, "keep this unsent draft");
		h.key(KEY.right); h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter);
		await running; await h.turn();
		assert.match(JSON.stringify(h.result("question")), /Right/);
		assert.equal(h.state.editorText, "keep this unsent draft");
		assert.equal(h.work().history!.filter((item) => item.kind === "question").length, 1);
	} finally { await h.session.abort(); await running; }
	// Goal-led Work uses the same dialog without a Plan or a Tasks rail.
	const goal = (await h.edit(s => s.createWork({ title: "Solo questions" }))).value;
	await h.command(`/pair:start --session ${JSON.stringify({ id: goal.id })}`); h.key(KEY.focus); h.key("w");
	// An explanation in this turn no longer suppresses the automatic question dialog.
	h.state.editorText = ""; h.key("i");
	const pendingQuestion = "What should follow the explanation?";
	const explanation = ["Read this explanation before deciding.", ...Array.from({ length: 80 }, (_, i) => `Background row ${String(i + 1).padStart(2, "0")} before choosing.`)].join("\n");
	await h.say("Earlier context", [{ type: "text", text: explanation }]);
	h.key(KEY.focus); h.draw();
	h.mouse({ type: "wheel", x: 10, y: 12, wheelDelta: -999 }); h.draw(); h.click("Earlier context");
	h.mouse({ type: "wheel", x: 10, y: 12, wheelDelta: 999 }); h.draw();
	h.state.script = [[{ type: "text", text: explanation }, call("explained-question", "pair_ask", { questions: [{ label: "Followup", question: pendingQuestion, options: ["Review", "Continue"] }] })]];
	const explained = h.session.prompt("Explain, then ask");
	try {
		await until(() => h.nativeDock().includes("? questions"));
		assert.match(h.text(), /Pair question/);
		assert.equal(h.draw().join("\n").split("Pair question").length - 1, 1, "the dialog title is not repeated inside it");
		assert.equal(h.draw().join("\n").split(pendingQuestion).length - 1, 1, "the automatic dialog hides its pending chat copy");
		// At 130 columns the centred 76-column dialog leaves these chat cells uncovered.
		const background = () => h.draw().slice(7, -2).map(line => stripTerminalSequences(line).slice(0, 24));
		const before = background(); assert.match(before.join("\n"), /Background row/);
		for (const key of [KEY.down, KEY.up, KEY.tab, "\x1b[Z"]) {
			h.key(key); assert.deepEqual(background(), before, "answer focus does not reveal a background chat message");
		}
		h.key(KEY.enter); assert.deepEqual(background(), before, "saving an answer leaves the background in place");
		h.key(KEY.enter); await explained; await h.turn();
	} finally { await h.session.abort(); await explained; }
	// A new question-first turn can auto-open despite the previous turn's explanation.
	h.state.script = [[call("fresh-question", "pair_ask", { questions: [{ label: "Fresh", question: "Which direction now?", options: ["Left", "Right"] }] })]]; const again = h.session.prompt("A new question first");
	try {
		await until(() => h.nativeDock().includes("? questions")); assert.match(h.text(), /Pair question/);
		h.key(KEY.right); h.key(KEY.enter); h.key(KEY.enter); await again; await h.turn();
	} finally { await h.session.abort(); await again; }
	assert.deepEqual(h.errors, []);
});

test("automatic questions wait for an existing modal instead of replacing it", async (t) => {
	const h = await harness(t); h.key(KEY.focus); h.key("s"); assert.match(h.text(), /Everywhere/);
	h.state.script = [question]; const running = h.session.prompt("Ask while I browse settings");
	try {
		await until(() => h.nativeDock().includes("? questions"));
		assert.match(h.text(), /Everywhere/); assert.doesNotMatch(h.text(), /Pair question/);
		h.key(KEY.esc); assert.match(h.text(), /Pair question[\s\S]*Which task direction\?/);
		h.key(KEY.right); h.key(KEY.enter); h.key(KEY.enter); await running; await h.turn();
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("Work and Learning task prompts name their destination and save input/replies in that task", async (t) => {
	const h = await harness(t);
	await savePlan(h, (plan) => writeTask(plan, "1", { name: "Build 東京 flows" }));
	await savePlan(h, (plan) => approveTask(plan, "1"));
	assert.match(h.nativeDock(), /Send to Build 東京/); assert.doesNotMatch(h.nativeDock(), /flows/);
	const reply = h.block("release", [{ type: "text", text: "Its Work reply" }]), pending = h.say("A Work task message", reply.step);
	try { await reply.entered; assert.match(h.nativeDock(), /Queue to Build 東京/); assert.doesNotMatch(h.nativeDock(), /flows/); }
	finally { reply.release(); await pending; }
	await h.setSettings({ learning: "lesson" }); h.click("1  Build 東京");
	assert.match(h.nativeDock(), /Send to Build 東京/); assert.doesNotMatch(h.nativeDock(), /flows|Send to Pi/);
	h.key("i"); await h.say("A Learning task message", [{ type: "text", text: "Its Learning reply" }]);
	assert.match(h.text(), /A Work task message[\s\S]*Its Work reply[\s\S]*A Learning task message[\s\S]*Its Learning reply/);
	for (const [text, channel] of [["A Work task message", "work"], ["Its Work reply", "work"], ["A Learning task message", "learn"], ["Its Learning reply", "learn"]]) {
		const entry = h.work().history!.find((entry) => entry.text === text)!;
		assert.equal(entry.task, "1"); assert.equal(entry.channel, channel);
	}
	h.key(KEY.esc); h.key(KEY.esc); h.key("w"); await h.pick("2  Second");
	assert.match(h.nativeDock(), /Send to Second/, h.text()); assert.doesNotMatch(h.text(), /A Learning task message|Its Learning reply/);
	await h.say("Only task two", [{ type: "text", text: "Second task reply" }]);
	assert.equal(h.work().history!.find((entry) => entry.text === "Only task two")!.task, "2");
	assert.equal(h.plan().tasks[0].name, "Build 東京 flows", "the dock never renames the saved task");
	assert.deepEqual(h.errors, []);
});

test("an unanswered permission prompt leaves a neutral question in its Work task; an ordinary failed command does not", async (t) => {
	const h = await harness(t, { permissionConfig: { permission: { "*": "allow", bash: "ask" }, askEdits: "rules", showDiffs: false, promptTimeoutMs: 300 } });
	await h.say("Inspect this task", [call("unanswered", "bash", { command: "printf hello" })], []);
	assert.equal(h.result("unanswered").isError, true);
	for (const width of [38, 130]) { const text = h.text(width).split("\n").map((row) => row.includes("┆") ? row.split("┆")[1] : row).join(" ").replace(/▐/g, "").replace(/\s+/g, " "); assert.match(text, /stopped/); assert.match(text, /prompt to continue/); }
	assert.match(h.text(130).split("\n").map((row) => row.split("┆")[1]).join(" ").replace(/▐/g, "").replace(/\s+/g, " "), /Nobody answered the permission prompt/); assert.doesNotMatch(h.text(), /You cancelled|You asked to stop|What would you like to do next/);
	await h.pick("2  Second");
	assert.doesNotMatch(h.text(), /Nobody answered|What would you like/);
	await h.say("Run the failing check", [call("failing", "read", { path: "missing.txt" })], [{ type: "text", text: "That file is missing; carrying on." }]);
	assert.equal(h.result("failing").isError, true);
	assert.doesNotMatch(h.text(), /did not complete|What would you like/, "a failure the model handles itself is not an interruption");
	assert.deepEqual(h.errors, []);
});

test("ordinary successful reads stay out of the Work conversation even if their text mentions cancellation", async (t) => {
	const h = await harness(t); h.write("a.txt", "The permission request was cancelled.\n");
	await h.say("Inspect the text", [call("ordinary-read", "read", { path: "a.txt" })], []);
	assert.equal(h.result("ordinary-read").isError, false);
	assert.doesNotMatch(h.text(), /permission request was cancelled|What would you like/);
	assert.deepEqual(h.errors, []);
});
