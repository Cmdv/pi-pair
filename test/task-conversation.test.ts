/** Questions, interruptions and native prompt input stay with their owning Work task. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const question = [call("question", "pair_ask", { questions: [{ label: "Direction", question: "Which task direction?", options: ["Left", "Right"] }] })];

test("model questions open without ?, accept keys from the composer and preserve its draft", async (t) => {
	const h = await harness(t); h.key("i"); h.state.editorText = "keep this unsent draft";
	h.state.script = [question]; const running = h.session.prompt("Ask about this task");
	try {
		await until(() => h.nativeDock().includes("? questions"));
		assert.match(h.text(), /Which task direction\?/);
		assert.equal(h.state.editorText, "keep this unsent draft");
		h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter);
		await running; await h.turn();
		assert.match(JSON.stringify(h.result("question")), /Right/);
		assert.equal(h.state.editorText, "keep this unsent draft");
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("automatic questions wait for an existing modal instead of replacing it", async (t) => {
	const h = await harness(t); h.key("k");
	h.state.script = [question]; const running = h.session.prompt("Ask while I read the keys");
	try {
		await until(() => h.nativeDock().includes("? questions"));
		assert.match(h.text(), /Everywhere/); assert.doesNotMatch(h.text(), /Pair question/);
		h.key(KEY.esc); assert.match(h.text(), /Pair question[\s\S]*Which task direction\?/);
		h.key(KEY.enter); h.key(KEY.enter); await running; await h.turn();
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("Work and Learning task prompts name their destination and save input/replies in that task", async (t) => {
	const h = await harness(t);
	assert.match(h.nativeDock(), /Send to Task 1/);
	await h.say("A Work task message", [{ type: "text", text: "Its Work reply" }]);
	await h.setSettings({ learning: "lesson" }); h.key("l");
	assert.match(h.nativeDock(), /Send to Task 1/); assert.doesNotMatch(h.nativeDock(), /Send to Pi/);
	h.key("i"); await h.say("A Learning task message", [{ type: "text", text: "Its Learning reply" }]);
	assert.match(h.text(), /A Work task message[\s\S]*Its Work reply[\s\S]*A Learning task message[\s\S]*Its Learning reply/);
	for (const [text, channel] of [["A Work task message", "work"], ["Its Work reply", "work"], ["A Learning task message", "learn"], ["Its Learning reply", "learn"]]) {
		const entry = h.work().history!.find((entry) => entry.text === text)!;
		assert.equal(entry.task, "1"); assert.equal(entry.channel, channel);
	}
	h.key(KEY.esc); h.key(KEY.esc); await h.pick("2  Second"); await h.pick("Skip ahead to this task");
	assert.match(h.nativeDock(), /Send to Task 2/, h.text()); assert.doesNotMatch(h.text(), /A Learning task message|Its Learning reply/);
	await h.say("Only task two", [{ type: "text", text: "Second task reply" }]);
	assert.equal(h.work().history!.find((entry) => entry.text === "Only task two")!.task, "2");
	assert.deepEqual(h.errors, []);
});

test("an unanswered permission prompt leaves a neutral question in its Work task; an ordinary failed command does not", async (t) => {
	const h = await harness(t, { permissionConfig: { permission: { "*": "allow", bash: "ask" }, yoloMode: false, reviewEdits: false, promptTimeoutMs: 300 } });
	await h.say("Inspect this task", [call("unanswered", "bash", { command: "printf hello" })], []);
	assert.equal(h.result("unanswered").isError, true);
	for (const width of [38, 130]) { assert.match(h.text(width), /did not complete/); assert.match(h.text(width), /What would you/); }
	assert.match(h.text(), /Nobody answered the permission prompt/); assert.doesNotMatch(h.text(), /You cancelled|You asked to stop/);
	await h.pick("Choose task"); await h.pick("2  Second");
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
