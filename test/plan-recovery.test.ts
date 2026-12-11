/** Retrying failed planning is deliberate, fresh and scoped to the saved destination. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { planTalk } from "../src/app/workspace/queries.ts";
import { approved, writeTask } from "../src/core/plans/plan.ts";
import { savePlan } from "./fixtures/records.ts";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const finished = { type: "text", text: "Saved the continuation." };
/** Read controls in the centre, not the retry request's own “Try again” message in Plan chat. */
const centre = (h: { text(): string }) => h.text().split("\n").map((line) => line.split("┆")[1] ?? line).join("\n");
const recovery = /details\s+try again/;

test("a missing model leaves the new Plan as a draft until an explicit configured retry", async t => {
	const h = await harness(t, { seed: false }), model = t.mock.getter(h.session, "model", () => undefined);
	h.click("new Plan"); h.key("First idea"); h.key(KEY.enter); h.key("Remember this outline goal");
	assert.doesNotMatch(h.text(), /Set up a model/); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /No model is selected/); assert.match(h.text(), /Plan · First idea/); assert.match(h.text(), /\/login/); assert.match(h.text(), /\/model/);
	assert.equal(Object.keys(h.snapshot()?.plans ?? {}).length, 0); assert.equal(h.state.contracts.length, 0);
	h.key(KEY.esc); await h.turn(); assert.match(h.text(), /Remember this outline goal/); h.click("Create plan"); await h.turn();
	model.mock.restore(); assert.equal(h.state.seen.length, 0); await h.pick("Retry send", true);
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming); assert.equal(Object.keys(h.snapshot().plans).length, 1);
	assert.match(h.state.contracts[0], /Remember this outline goal/); assert.deepEqual(h.errors, []);
});

test("a configured model's transient failure is not a login diagnosis", async t => {
	const h = await harness(t, { place: "plan" });
	await h.say("Discuss the outline", async () => { throw new Error("Temporary upstream outage"); });
	assert.equal(h.state.seen.length, 1); assert.match(JSON.stringify(h.session.messages), /Temporary upstream outage/);
	assert.doesNotMatch(h.text(), /Set up a model|Configure in Pi|Retry send/); assert.deepEqual(h.errors, []);
});

test("a failed task keeps its draft, hides the error behind Details and Try again sends one fresh continuation", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	await savePlan(h, (plan) => writeTask(plan, "1", { brief: "" }));
	await h.say("Write the missing brief", [call("missing-read", "read", { path: "missing-source.txt" })]);
	assert.match(h.text(), /Interrupted|failed/); assert.match(centre(h), recovery); assert.doesNotMatch(centre(h), /╌╌ Activity/);
	assert.doesNotMatch(h.text(), /ENOENT/); const saved = structuredClone(h.plan().tasks[0]), requests = h.state.contracts.length;
	h.key("d"); assert.match(h.text(), /ENOENT|No such file/); h.key(KEY.esc);
	assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.plan().tasks[0], saved);
	h.state.script = [[call("recovered-brief", "pair_plan_write", { kind: "task", id: "1", brief: "## Delivery\n\nCheck the saved outcome." })], [finished]];
	await h.settledRequest("fresh task continuation", () => h.key("t"));
	assert.equal(h.result("recovered-brief").isError, false); assert.match(h.state.contracts[requests], /Continue drafting task 1 from its current saved text, brief and answers/);
	assert.equal(h.session.messages.filter((message) => message.role === "toolResult" && message.toolCallId === "missing-read").length, 1);
	assert.equal(h.plan().tasks[0].text, saved.text); assert.deepEqual(h.plan().tasks[0].questions, saved.questions);
	assert.match(h.text(), /Ready to accept/); assert.doesNotMatch(centre(h), recovery, "a successful retry clears the failure"); assert.equal(h.plan().tasks[0].approved, undefined);
	assert.deepEqual(h.errors, []);
});

test("a saved version accepted after a failed update stays Accepted across a cold restart; recovery stays available without reopening Activity", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	await h.say("Tighten the brief", [call("failed-read", "read", { path: "missing-source.txt" })]);
	assert.match(h.text(), /! Interrupted/); assert.match(centre(h), recovery);
	h.key("a"); await h.turn(); assert.equal(approved(h.plan().tasks[0]), true, "the saved brief was still usable");
	assert.match(h.text(), /✓ Accepted/); assert.match(centre(h), recovery, "accepting doesn't dismiss the failure");
	const saved = structuredClone(h.plan()), requests = h.state.contracts.length; await h.close();
	const x = await harness(t, { reopen: { cwd: h.cwd, planId: h.planId } }); await x.pick("Flow"); await x.pick("1  First");
	const rail = () => x.text().split("\n").map((line) => line.split("┆")[0]).join("\n");
	assert.match(rail(), /1 First\s*\n\s*Accepted/, "the list says Accepted"); assert.match(x.text(), /First [─━]+ ✓ Accepted/, "and so does the title");
	assert.doesNotMatch(centre(x), /╌╌ Activity|Task draft saved/); assert.match(centre(x), recovery, "the failure survives the restart");
	x.key("d"); assert.match(x.text(), /ENOENT|No such file/); x.key(KEY.esc);
	x.click("Details"); assert.match(x.text(), /ENOENT|No such file/, "the Details button opens the saved failure"); x.key(KEY.esc);
	assert.match(centre(x), recovery); assert.equal(x.state.contracts.length, 0, "inspecting sends nothing"); assert.deepEqual(x.plan(), saved);
	x.state.script = [[call("retried-brief", "pair_plan_write", { kind: "task", id: "1", brief: "## Delivery\n\nCheck the saved outcome." })], [finished]];
	x.key("t"); await x.turn(); if (x.text().includes("Which Pi session")) await x.pick("Keep current session");
	await until(() => !!x.result("retried-brief") && !x.session.isStreaming, "one fresh continuation"); await x.turn();
	assert.equal(new Set(x.state.contracts.map((text) => text.match(/^Pair request \d+/)?.[0])).size, 1, "one request; its tool follow-ups belong to it");
	assert.match(x.state.contracts[0], /Continue drafting task 1 from its current saved text, brief and answers/);
	assert.equal(x.result("retried-brief").isError, false); assert.doesNotMatch(centre(x), recovery);
	assert.equal(new Set(h.state.contracts.slice(0, requests).map((text) => text.match(/^Pair request \d+/)?.[0])).size, 1, "Accept sent nothing");
	assert.deepEqual([...h.errors, ...x.errors], []);
});

test("an unfinished outline retries from the saved goal and task IDs without replaying the failed tool", async (t) => {
	const h = await harness(t, { seed: false });
	const record = (await h.edit((store) => store.createPlan({ title: "Outline recovery", goal: "Keep my original goal", initialOutline: "drafting", tasks: [{ id: "1", name: "Saved task", text: "Keep this draft", brief: "Saved brief", research: "Saved finding", questions: [] }] }))).value;
	await h.command(`/pair:start ${record.id}`); h.key("i");
	h.state.script = [[call("outline-read", "read", { path: "missing-outline.txt" })]];
	await h.session.prompt("Finish this outline");
	if (h.text().includes("Which Pi session")) await h.pick("Keep current session");
	await until(() => !!h.result("outline-read") && !h.session.isStreaming, "outline failure"); await h.turn();
	assert.match(h.text(), /Interrupted|Outline didn't finish/); assert.match(centre(h), recovery); assert.doesNotMatch(h.text(), /╌╌ Activity|grant request authority|ENOENT/);
	h.key("d"); assert.match(h.text(), /Saved: task name and draft text/); h.key(KEY.esc);
	const before = structuredClone(h.snapshot().plans[record.id]), requests = h.state.contracts.length;
	h.state.script = [[call("outline-ready", "pair_plan_write", { kind: "ready" })], [finished]];
	await h.settledRequest("fresh outline continuation", () => h.key("t"));
	assert.equal(h.result("outline-ready").isError, false); assert.equal(h.snapshot().plans[record.id].initialOutline, "ready");
	assert.match(h.state.contracts[requests], /Continue the unfinished Plan outline/); assert.match(h.state.contracts[requests], /Keep my original goal/);
	assert.deepEqual(h.snapshot().plans[record.id].tasks, before.tasks); assert.doesNotMatch(centre(h), recovery);
	assert.deepEqual(h.errors, []);
});

test("an older failed outline notice does not interrupt a ready Plan on reopening", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async store => {
		await store.editPlan({ planId: h.planId, revision: h.plan().revision }, { initialOutline: "ready" });
		await store.rememberPlan(h.planId, [{ id: "legacy-failure", time: Date.now(), who: "Model", text: "Initial outlining failed", notice: { kind: "outline", reason: "failed", detail: "Earlier title was too long" } }]);
	});
	await h.close(); const x = await harness(t, { reopen: { cwd: h.cwd, planId: h.planId } }); await x.pick("Flow");
	assert.match(x.text(), /First/); assert.doesNotMatch(centre(x), /Drafting didn't finish|Details\s+Try again/);
	await x.pick("2  Second"); await x.pick("1  First"); assert.doesNotMatch(centre(x), recovery);
	assert.equal(x.plan().initialOutline, "ready"); assert.deepEqual(x.errors, []);
});

test("Manage Plan Leave returns Home without changing saved work or sending a request", async (t) => {
	const h = await harness(t, { place: "plan" }); await h.say("Keep this Plan", [finished]);
	const before = structuredClone(h.snapshot()), requests = h.state.contracts.length;
	h.key("m"); h.click("Leave Plan"); await h.turn();
	assert.match(h.text(), /⇧P new Plan\s+⇧W new Work/); assert.match(h.nativeDock(), /Send to Pi/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.errors, []);
});

for (const [width, height] of [[80, 24], [100, 30]]) for (const outcome of ["ready", "zero", "stopped"] as const) test(`first idea → ${outcome} outline → Accept → displayed Work shortcut (${width}×${height})`, async t => {
	let h = await harness(t, { seed: false });
	const view = () => h.draw(width).map(stripTerminalSequences).join("\n");
	const click = (label: string) => {
		const rows = h.draw(width).map(stripTerminalSequences), y = rows.findLastIndex((row, i) => i >= 3 && row.toLowerCase().includes(label.toLowerCase()));
		assert.ok(y >= 0, `${label}:\n${rows.join("\n")}`);
		h.mouse({ type: "click", button: "left", x: rows[y].toLowerCase().indexOf(label.toLowerCase()) + 2, y, width, height });
	};
	const tasks = () => [[call("first-name", "pair_plan_write", { kind: "tasks", names: ["Coin flip"] })],
		[call("first-draft", "pair_plan_write", { kind: "task", id: "1", text: "Print heads or tails for one coin flip.", brief: "## Done when\n\nPrint heads or tails once.", research: "Chosen in the idea picker." })],
		[call("first-ready", "pair_plan_write", { kind: "ready" })]];
	h.resize(height); view(); h.key(KEY.enter); assert.match(view(), /create plan/);
	h.key("Getting started"); h.key(KEY.tab);
	h.key("Help me choose a small terminal utility, then draft one task for review. Do not implement it."); view();
	const block = h.block("abort");
	h.state.script = [[call("first-idea", "pair_ask", { questions: [{ label: "Idea", question: "Which idea?", options: ["Coin flip", "Word counter"] }] })],
		...(outcome === "ready" ? tasks() : outcome === "zero" ? [[{ type: "text", text: "You chose Coin flip." }]] : [block.step])];
	click("Create plan");
	assert.doesNotMatch(view(), /Which Pi session/); // No owner, earlier messages, draft or previous Plan.
	await until(() => /Clarification waiting|Which idea\?/.test(view()), "the native idea picker").catch(error => { throw new Error(`${error.message}\n${view()}\n${JSON.stringify(h.errors)}`); }); h.key("?"); view();
	click("Coin flip"); click("Submit answers");
	if (outcome === "stopped") { await block.entered; await h.session.abort(); }
	await until(() => !!h.result("first-idea") && !h.session.isStreaming, "idea response and outline outcome"); await h.turn();
	const id = Object.keys(h.snapshot().plans)[0], record = () => h.snapshot().plans[id];
	assert.match(planTalk(h.cwd, id).map(item => item.text).join("\n"), /Which idea\?[\s\S]*→ Coin flip/);
	if (outcome !== "ready") {
		assert.equal(record().initialOutline, "drafting"); assert.equal(record().tasks.length, 0);
		assert.match(view(), /turn idea into task/); assert.doesNotMatch(view(), /Ready to accept/);
		const saved = structuredClone(record()); await h.close();
		h = await harness(t, { reopen: { cwd: h.cwd, planId: id } }); h.resize(height); await h.command(`/pair:start ${id}`); view();
		assert.deepEqual(record(), saved, "reading an unfinished outline neither retries nor changes the choice");
		assert.equal(h.state.contracts.length, 0); h.state.script = tasks();
		const retry = h.settledRequest("one explicit continuation", () => h.key("t"));
		await h.turn(); if (view().includes("Which Pi session")) click("Keep current session");
		await retry; await h.turn();
		assert.equal(new Set(h.state.contracts.map(text => text.match(/^Pair request \d+/)?.[0])).size, 1);
		assert.match(h.state.contracts[0], /Turn the chosen idea into one named draft task/);
		assert.match(h.state.contracts[0], /→ Coin flip/); assert.match(h.state.contracts[0], /do not.*invent an answer/i);
	}
	assert.equal(record().initialOutline, "ready"); assert.deepEqual(record().tasks.map(task => task.name), ["Coin flip"]);
	view(); click("1 Coin flip"); assert.match(view(), /Print heads or tails/); assert.equal(approved(record().tasks[0]), false);
	h.key("a"); await h.turn(); assert.equal(approved(record().tasks[0]), true);
	// Read the accepted instruction, scrolling only its centre pane if necessary.
	for (let i = 0; i < 20 && !view().includes("None yet:"); i++) { h.key("\x1b[6~"); view(); }
	assert.match(view(), /None yet: ⇧W new Work/); assert.doesNotMatch(view(), /s starts a Work/);
	h.key("s"); assert.match(view(), /Settings/); h.key(KEY.esc); view(); h.key("W");
	assert.match(view(), /New work/); assert.match(view(), /Getting started/);
	click("Continue to profile"); view(); click("Continue to start"); view();
	h.state.script = [[{ type: "text", text: "We will build the selected coin flip." }]];
	const started = h.settledRequest("start the chosen Work", () => click("Start work"));
	await h.turn(); if (view().includes("Which Pi session")) click("Keep current session"); await started; await h.turn();
	const work = Object.values(h.snapshot().works)[0]; assert.equal(work.planId, id);
	assert.match(view(), /Work/); assert.match(h.state.contracts.at(-1)!, /Coin flip/);
	for (const row of h.draw(width)) assert.equal(visibleWidth(row), width);
	assert.deepEqual(h.errors, []);
});
