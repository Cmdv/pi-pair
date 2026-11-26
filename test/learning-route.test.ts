/** The whole Work's learning route: proposed by its own read-only request, reviewed, then copied into goals and task contexts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { KEY, call, harness, until } from "./fixtures/shell.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { planPath } from "../src/core/learning/lesson.ts";
import { defaultSettings } from "../src/core/work/profile.ts";
import { emptyWork, type Work } from "../src/core/work/work.ts";
import * as store from "../src/app/workspace.ts";

const said = (text: string) => ({ type: "text", text });
const route = { basis: "Knows loops; new to parsing.", goals: ["Parse a header by hand"], tasks: [{ id: "1", focus: "learn", writes: ["parse_header()"] }, { id: "2", focus: "build", writes: [] }] };
async function learningWork(t: Parameters<typeof harness>[0], standalone = false, driver: "user" | "model" = "user") {
	const h = await harness(t, { overview: true, seed: !standalone });
	if (standalone) {
		const work = await h.edit(async (storage) => (await storage.createWork({ title: "Header learning", intent: "Understand header fields without changing source", profile: defaultProfile() })).value);
		h.workId = work.id; h.record = () => store.workRecord(h.cwd, work.id); h.work = () => store.loadWork(h.cwd, work.id);
		await h.command(`/pair:start --session ${JSON.stringify({ id: work.id, ready: true })}`); h.key(KEY.esc);
	}
	await h.edit((storage) => storage.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...defaultProfile(), driver, learning: { enabled: true, approach: standalone ? "explain" : "checked" } } }));
	await h.pick("Learning setup");
	return h;
}
const contextOf = (h: Awaited<ReturnType<typeof learningWork>>, id: string) => Object.values(h.record().contexts).find((context) => store.contextTask(context) === id);

test("a route request only proposes; accepting copies goals, focus and what the user writes into the Work", async (t) => {
	for (const [standalone, driver] of [[false, "user"], [true, "user"], [true, "model"]] as const) {
		const h = await learningWork(t, standalone, driver), before = structuredClone(h.record());
		const proposal = standalone ? { ...route, tasks: [{ id: "1", name: "Trace a header", text: "Understand field boundaries conceptually.", focus: "learn", writes: [] }, { id: "2", name: "Compare formats", text: "Compare two concrete formats.", focus: "build", writes: [] }] } : route;
		if (standalone) {
			// The first ordinary prompt can clarify the goal before proposing an outline.
			let releaseRead!: () => void;
			const reading = new Promise<void>((resolve) => { releaseRead = resolve; });
			h.state.gate = async (name) => { if (name === "read") await reading; };
			const probe = { purpose: "probe", questions: [{ label: "Predict", question: "What does a field boundary separate, and why?", options: ["Adjacent representations", "Two unrelated files", "Not sure yet"] }] };
			h.state.script = [[call("route-read", "read", { path: "a.txt" })],
				[call("goal-question", "pair_ask", { questions: [{ label: "Goal", question: "What outcome matters?", options: ["Understand the representation", "Implement a parser"] }] })],
				[call("route-probe", "pair_ask", probe)],
				[call("route-no-lesson", "pair_lesson", { action: "plan", basis: "Not teaching yet", evidence: [], steps: [{ title: "Not yet", expectation: "read" }] })],
				[call("route-no-write", "write", { path: "a.txt", content: "not route setup\n" })],
				[call("recommended-probe", "pair_ask", { ...probe, questions: probe.questions.map((question) => ({ ...question, recommended: 0 })) })],
				[call("route", "pair_route", proposal)], [said("A small conceptual outline.")]];
			const running = h.session.prompt("Help me learn about headers; ask if my goal needs clarification.");
			try {
				await until(() => h.draw().some((line) => stripTerminalSequences(line).includes("read a.txt")), "native prompt route activity");
				assert.equal(h.result("route-read"), undefined, "execution is still held while its real tool label is visible");
			} finally { releaseRead(); }
			await until(() => h.text().includes("? questions"), "goal clarification"); h.key("?"); h.click("Understand the representation", true); h.key(KEY.enter);
			await until(() => h.text().includes("? questions"), "route reasoning probe"); h.key("?"); h.click("Adjacent representations", true); h.key(KEY.enter); await running;
			assert.equal(h.result("route-probe")?.isError, false, JSON.stringify(h.result("route-probe")));
			assert.equal(h.result("recommended-probe")?.isError, true, "probes still cannot recommend an answer");
			assert.equal(h.result("route-no-lesson")?.isError, true); assert.equal(h.result("route-no-write")?.isError, true); assert.equal(h.read("a.txt"), "before\n");
			assert.match(h.draw().map(stripTerminalSequences).join("\n"), /Asking questions failed/, "failed calls remain visible after request settlement");
			assert.ok(h.record().history.some((entry) => entry.probe && entry.who === "You" && entry.text.includes("Adjacent representations")), "ungraded route reasoning is saved");
		} else {
			h.state.script = [[call("route", "pair_route", proposal)], [said("Parsing is new, so you write the header parser.")]];
			h.click("Set up learning");
		}
		await until(() => h.record().route?.status === "draft" && !h.session.isStreaming, "drafted route"); await h.turn();
		assert.equal(h.result("route")?.isError, false, h.text());
		// A draft grants nothing: no goal, context, participation, outline or authority change.
		assert.deepEqual(h.record().learningGoals, before.learningGoals); assert.deepEqual(h.record().contexts, before.contexts); assert.equal(h.record().authorityEpoch, before.authorityEpoch); assert.equal(h.record().outline, undefined);
		assert.equal(h.record().route!.planRevision, standalone ? undefined : h.plan().revision);
		h.key("a"); await h.turn();
		const saved = h.record();
		assert.equal(saved.route!.status, "accepted");
		assert.deepEqual(saved.learningGoals.map(({ text, origin, status }) => ({ text, origin, status })), [{ text: "Parse a header by hand", origin: "explicit", status: "active" }]);
		assert.deepEqual([contextOf(h, "1")!.focus, contextOf(h, "1")!.targets, contextOf(h, "1")!.participates], ["learn", standalone ? [] : ["parse_header()"], false]);
		assert.deepEqual([contextOf(h, "2")!.focus, contextOf(h, "2")!.targets], ["build", []]);
		if (!standalone) {
			const turns = h.state.contracts.length, savedContexts = structuredClone(h.record().contexts);
			assert.match(h.text(), /Edit learning/); assert.match(h.text(), /Manage Work/);
			h.key("e"); await h.turn(); assert.match(h.dialogText(), /What would you like to change/); h.key(KEY.esc); await h.turn();
			assert.equal(h.state.contracts.length, turns, "cancelling the prompt sends nothing");
			await h.pick("Edit learning", true); h.key("   "); h.key(KEY.enter); await h.turn();
			assert.equal(h.state.contracts.length, turns, "blank adjustments send nothing");
			await h.pick("Edit learning", true);
			await h.edit((storage) => storage.updateWork({ workId: h.workId, revision: h.record().revision }, { intent: "Keep the explanation conceptual" }));
			h.key("A stale change"); h.key(KEY.enter); await h.turn();
			assert.equal(h.state.contracts.length, turns, "a changed Work cannot dispatch a stale prompt");
			assert.match(h.text(), /This changed while you were looking at it/); h.key(KEY.esc);
			h.state.script = [[call("adjusted-route", "pair_route", proposal)], [call("adjusted-no-write", "write", { path: "a.txt", content: "not an implementation request" })], []];
			await h.pick("Edit learning", true); h.key("Explain the representation before I write any parser"); h.key(KEY.enter); await h.turn();
			assert.equal(h.result("adjusted-route")?.isError, false); assert.equal(h.result("adjusted-no-write")?.isError, true);
			assert.match(JSON.stringify(h.session.messages), /Explain the representation before I write any parser/);
			assert.equal(h.record().route!.status, "draft"); assert.deepEqual(h.record().contexts, savedContexts, "adjustment only proposes; progress and task choices stay intact");
			assert.match(h.text(), /Learning setup/); assert.match(h.text(), /Accept setup/); assert.equal(h.read("a.txt"), "before\n");
		}
		if (standalone) {
			assert.equal(Object.keys(h.snapshot().plans).length, 0, "no hidden Plan"); assert.equal(saved.outline!.length, 2); assert.equal(contextOf(h, "1")!.binding.kind, "work-task");
			assert.ok(saved.history.some((entry) => entry.who === "You" && entry.text.includes("Understand the representation")), "goal answers are durable history");
			await h.pick("1  Trace a header");
			assert.doesNotMatch(h.text(), /How learning works here|Task conversation|Choose task/);
			assert.match(h.text(), /Start learning on the page bar/, "the task workspace is available before the first path");
			await h.say("Explain the representation without a quiz", [call("saved-task", "pair_read_task", { id: "1" })], [call("path", "pair_lesson", { action: "plan", basis: "Use the clarified conceptual goal", evidence: [], steps: [{ title: "Trace the representation", expectation: "read" }, { title: "Future field anatomy", expectation: "read" }] })], [call("teach", "pair_lesson", { action: "teach", cards: [{ title: "Header fields", body: "A header gives each field a boundary and a meaning." }] })], [call("no-source", "write", { path: "a.txt", content: "not teaching\n" })], []);
			assert.equal(h.result("path")?.isError, false, JSON.stringify(h.result("path"))); assert.equal(h.result("teach")?.isError, false, JSON.stringify(h.result("teach"))); assert.equal(h.result("no-source")?.isError, true); assert.equal(h.read("a.txt"), "before\n");
			assert.equal(h.result("saved-task")?.isError, false, JSON.stringify(h.result("saved-task"))); assert.match(JSON.stringify(h.result("saved-task")), /Understand field boundaries/);
			assert.match(h.state.contracts.at(-1)!, /Understand the representation/); assert.doesNotMatch(h.state.contracts.at(-1)!, /point them to Learn mode/);
			assert.match(h.text(), /Header fields/); assert.match(h.text(), /Next card/, "the first saved step opens on its cards"); assert.doesNotMatch(h.text(), /Previous card/, "the first card has no previous-card control");
			// Exercise direct Work-home teaching through the existing captured-input activation,
			// without restoring a separate Task conversation control in Learning.
			h.state.script = [[said("A field boundary separates adjacent representations.")]];
			await h.command(`/pair:start --activate ${JSON.stringify({ id: h.workId, place: "work", contextId: contextOf(h, "1")!.id, input: { text: "Explain field boundaries again" } })}`);
			const followUp = h.record().history.find((entry) => entry.who === "You" && entry.text === "Explain field boundaries again")!;
			assert.equal(followUp.channel, "learn", "direct task teaching shares the existing step history"); assert.equal(followUp.step, contextOf(h, "1")!.path!.steps[0].id);
			const path = structuredClone(contextOf(h, "1")!.path!); assert.equal(path.position, 0); assert.equal(path.steps.length, 2);
			h.click("1  Trace a header"); if (h.text().includes("Back to steps")) h.key(KEY.esc);
			assert.match(h.text(), /Steps\s+0 of 2 done/); assert.match(h.text(), /Future field anatomy/);
			h.click("Future field anatomy", true); assert.deepEqual(contextOf(h, "1")!.path, path, "browsing a later step never advances the path");
			const cards = structuredClone(h.record().cards);
			await h.command(`/pair:start --session ${JSON.stringify({ id: h.workId, ready: true })}`); h.key(KEY.esc); await h.pick("1  Trace a header");
			assert.deepEqual(contextOf(h, "1")!.path, path); assert.deepEqual(h.record().cards, cards); assert.equal(Object.keys(h.snapshot().plans).length, 0);
		}
		assert.deepEqual(h.errors, []);
	}
});

test("Learn/Build choices made in review override the proposal; skipping keeps learning task by task", async (t) => {
	const h = await learningWork(t);
	h.state.script = [[call("route", "pair_route", route)], [said("Proposed.")]];
	h.click("Set up learning"); await until(() => h.record().route?.status === "draft" && !h.session.isStreaming, "drafted route"); await h.turn();
	assert.match(h.text(), /○ Learn\s+● Build/); h.click("○ Learn "); assert.doesNotMatch(h.text(), /○ Learn\s+● Build/, "clicking the second task changes its displayed choice"); await h.pick("Accept setup", true);
	assert.equal(contextOf(h, "2")!.focus, "learn");
	const other = await learningWork(t); await other.pick("Not now");
	assert.equal(other.record().route!.status, "skipped"); assert.equal(contextOf(other, "1")?.focus, undefined); assert.deepEqual(other.record().learningGoals, []);
});

test("tasks wait until the route is worked out or skipped", async (t) => {
	const h = await learningWork(t), before = structuredClone(h.record());
	await h.pick("1  First");
	assert.deepEqual(h.record().contexts, before.contexts, "a waiting task does not open"); assert.equal(h.record().selectedContextId, before.selectedContextId);
	h.click("Learning setup"); await h.pick("Not now"); assert.equal(h.record().route!.status, "skipped");
	await h.pick("1  First");
	assert.ok(contextOf(h, "1"), "after skipping, the task opens");
});

test("only a route request can propose a route, and a route request cannot teach or change cards", async (t) => {
	const h = await learningWork(t);
	await h.pick("1  First");
	await h.say("Teach me", [call("sneaky", "pair_route", route)]);
	assert.equal(h.result("sneaky")?.isError, true); assert.equal(h.record().route, undefined);
	h.state.script = [[call("teach", "pair_card", { path: "a.txt", start_line: 1, end_line: 1, text: "Not here" })], [said("ok")]];
	await h.pick("Learning setup"); h.click("Set up learning"); await until(() => !!h.result("teach") && !h.session.isStreaming, "refused note"); await h.turn();
	assert.equal(h.result("teach")?.isError, true); assert.deepEqual(h.record().cards, {});
	// A scope/profile change while the dialog is open cannot turn a stale answer into saved reasoning.
	h.state.script = [[call("stale-probe", "pair_ask", { purpose: "probe", questions: [{ label: "Predict", question: "What happens next?", options: ["Prediction alpha", "Prediction beta"] }] })], [said("Stopped.")]];
	h.click("Continue setup", true); await until(() => h.text().includes("? questions"), "captured route probe"); h.key("?");
	await h.edit((storage) => storage.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...h.record().profile, learning: { enabled: false, approach: "checked" } } }));
	h.click("Prediction alpha", true); h.click("Submit answers", true);
	await until(() => !!h.result("stale-probe") && !h.session.isStreaming, "stale probe refusal"); await h.turn();
	assert.equal(h.result("stale-probe")?.isError, true); assert.ok(!h.record().history.some((entry) => entry.id.includes("stale-probe:answer")));
	assert.deepEqual(h.record().cards, {}); assert.deepEqual(h.errors, []);
});

test("a route that has the user write a task requires code steps ending in code", () => {
	const work = { ...emptyWork({ ...defaultSettings(), driver: "user", learning: "explain" }), lesson: { goal: "Parse", depth: "lesson" as const },
		history: [{ id: "reason", time: 1, channel: "learn" as const, kind: "message" as const, who: "You" as const, text: "I'd split on colons.", task: "1" }],
		origin: { contextId: "c", record: { contexts: { c: { focus: "learn", targets: ["parse_header()"] } } } } } as unknown as Work;
	assert.throws(() => planPath(work, "1", 0, "Splits on colons", ["reason"], [{ title: "Why colons", expectation: "answer" }]), /end the path with a code step/);
	assert.doesNotThrow(() => planPath(work, "1", 0, "Splits on colons", ["reason"], [{ title: "Why colons", expectation: "answer" }, { title: "Write parse_header()", expectation: "code" }]));
	const model = { ...work, settings: { ...work.settings, driver: "model" } } as Work;
	assert.doesNotThrow(() => planPath(model, "1", 0, "Splits on colons", ["reason"], [{ title: "Explain it back", expectation: "answer" }]));
});

test("a route proposed against an older Plan cannot be accepted", async (t) => {
	const h = await learningWork(t);
	h.state.script = [[call("route", "pair_route", route)], [said("Proposed.")]];
	h.click("Set up learning"); await until(() => h.record().route?.status === "draft" && !h.session.isStreaming, "drafted route"); await h.turn();
	await h.edit((storage) => storage.editPlan({ planId: h.planId, revision: h.plan().revision }, { title: "Renamed Plan" }));
	await h.pick("Accept setup", true);
	assert.equal(h.record().route!.status, "draft"); assert.match(h.text(), /Plan changed since this learning setup was proposed/);
});

