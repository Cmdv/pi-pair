/** Home and Plan help follows displayed information and never becomes an action. */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { helpContext, helpSections, type HelpContext } from "../src/view/help/content.ts";
import { helpFrame, openHelp } from "../src/view/help/reader.ts";
import type { Ctx, State } from "../src/view/shell/state.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { globalWorkspaceLocation } from "../src/core/storage/global/location.ts";
import * as workspace from "../src/app/workspace.ts";
import { harness, KEY, modalWords } from "./fixtures/shell.ts";
import { planToken, task } from "./workspace-fixtures.ts";
import { defaultProfile } from "../src/core/work/profile.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const F1 = "\x1bOP";
const owner = (h: Harness) => h.session.sessionManager.getBranch().findLast(entry => entry.type === "custom" && entry.customType === "pi-pair");
function context(h: Harness, changes: Partial<State> = {}): HelpContext {
	const s = { place: "plan", task: "1", sel: {}, routes: { plan: { kind: "plan", planId: h.planId } }, ...changes } as State;
	return helpContext({ s, ctx: { cwd: h.cwd } as Ctx["ctx"], shell: { entry: () => workspace.entryOf(h.cwd, h.workId || h.planId) } as unknown as Ctx["shell"] });
}
function article(c: HelpContext, id: string) {
	const section = helpSections(c).find(section => section.id === id);
	assert.ok(section, id); return section.paragraphs.join("\n").replace(/\*\*|`/g, "");
}
function readAndReturn(h: Harness, expected: RegExp, absent?: RegExp) {
	const before = h.text(), saved = h.snapshot(), binding = owner(h), messages = h.session.messages.length, requests = h.state.contracts.length;
	h.key(F1);
	const words = modalWords(h.text()).replaceAll("┆", " ").replace(/\s+/g, " ");
	assert.match(words, expected);
	if (absent) assert.doesNotMatch(words, absent);
	h.key(KEY.esc);
	assert.equal(h.text(), before, "reading Help restores the exact page or reader");
	assert.deepEqual(h.snapshot(), saved); assert.deepEqual(owner(h), binding);
	assert.equal(h.session.messages.length, messages); assert.equal(h.state.contracts.length, requests);
}

test("each context opens page-local articles, not a site-wide manual", () => {
	const base: HelpContext = { topic: "page:home", page: "home", label: "Home", project: { root: "/project" }, preview: false };
	const targets: [HelpContext["topic"], string][] = [
		["page:home", "home"], ["dialog:home-view", "home-view"], ["dialog:projects", "projects"], ["page:plan", "plan"], ["page:task", "plan-task"],
		["dialog:plan-questions", "plan-questions"], ["dialog:plan-brief", "plan-brief"], ["dialog:new-plan", "new-plan"], ["dialog:new-task", "new-task"],
		["dialog:task-position", "task-position"], ["dialog:manage-plan", "linked-works"], ["dialog:plan-order", "plan-order"], ["page:talk", "pi-chat"],
	];
	for (const [topic, id] of targets) {
		const reader = openHelp({ ...base, topic }, []);
		assert.equal(reader.sections[reader.section].id, id);
		assert.deepEqual(reader.sections.map(section => section.id), topic === "page:home" ? ["home", "home-plan", "home-work", "home-view"] : [id]);
		assert.ok(reader.sections.every(section => section.title !== "Using Help"));
	}
	assert.match(article({ ...base, topic: "page:plan" }, "plan"), /No Plan is selected\. Choose a Plan on Home/);
	assert.match(article({ ...base, topic: "page:task" }, "plan-task"), /Choose a task in the list/);
	assert.doesNotMatch(article(base, "home"), /Accept|Submit answers|Brief|Research|driving|Learning on/);
	assert.match(article({ ...base, topic: "dialog:plan-order" }, "plan-order"), /Only Save order applies the changes/);
});

test("empty and populated Home, Filter and View keep their presentation while Help is read", async t => {
	const h = await harness(t, { seed: false }); h.key("h");
	readAndReturn(h, /Find your Plans and Work here/);
	await h.edit(storage => storage.createPlan({ title: "Release", goal: "A clear release" }));
	await h.edit(storage => storage.createWork({ title: "Small fix" }));
	h.key("f"); h.key("unmatched filter");
	readAndReturn(h, /Find your Plans and Work here/);
	const filtered = context(h, { place: "home", filters: { home: { query: "unmatched filter", typing: true } } });
	assert.match(article(filtered, "home-view"), /No items match the current choices/);
	assert.doesNotMatch(article(filtered, "home"), /Nothing here yet|Indented Works|count shows/);
	h.key(KEY.esc); h.click("Everything");
	readAndReturn(h, /Build choose Works with Learning on or off/);
	h.key(KEY.esc); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Home help follows the visible groups and does not borrow a Work's mode", async t => {
	const h = await harness(t), saved = h.snapshot(), binding = owner(h);
	const all = context(h, { place: "home" });
	assert.equal(all.profile, undefined); assert.equal(all.home?.linked, true); assert.equal(all.home?.current, true);
	assert.match(article(all, "home"), /\[Current\].*item Pi is using/);
	assert.match(article(all, "home"), /Indented Works/);
	assert.match(article(all, "home"), /Plan's count.*Work's count/);
	const plans = context(h, { place: "home", homeView: { Build: false, Learning: false } });
	assert.equal(plans.home?.works, false); assert.equal(plans.home?.current, false);
	assert.match(article(plans, "home"), /Plan's count/);
	assert.doesNotMatch(article(plans, "home"), /\[Current\]|Indented Works|Work's count|driving|Learning on|Learning off/);
	const hidden = context(h, { place: "home", homeView: { Plans: false, "Without a plan": false, Learning: false, Build: false, Finished: false } });
	assert.match(article(hidden, "home-view"), /View \[Nothing ▾\]/);
	assert.match(article(hidden, "home-view"), /View is hiding every group/);
	assert.deepEqual(owner(h), binding); assert.deepEqual(h.snapshot(), saved); assert.equal(h.state.contracts.length, 0);
});

test("Home has short Plan and Work overviews with styled labels, controls and lists", async t => {
	const h = await harness(t); h.key("h");
	const c = context(h, { place: "home" });
	assert.match(article(c, "home-plan"), /A Plan breaks a goal into tasks/);
	assert.match(article(c, "home-plan"), /does not mean the work is done/);
	assert.match(article(c, "home-work"), /carry out a goal with Pi/);
	assert.match(article(c, "home-work"), /same Plan keep separate progress/);
	for (const id of ["home-plan", "home-work"]) assert.ok(article(c, id).split(/\s+/).length < 65, "overviews stay short");
	const before = h.text(), saved = h.snapshot(), binding = owner(h);
	h.key(F1); h.key("2");
	assert.match(modalWords(h.text()), /A Plan breaks a goal into tasks/);
	assert.match(modalWords(h.text()), /- New plan →/);
	assert.ok(h.draw().join("\n").includes(h.theme.bold("New plan")), "control examples are visibly styled");
	assert.doesNotMatch(modalWords(h.text()), /\*\*|`|Using Help/);
	h.key("3"); assert.match(modalWords(h.text()), /carry out a goal with Pi/);
	for (const width of [130, 80, 64, 38, 30]) {
		const rows = h.draw(width); assert.ok(rows.every(row => visibleWidth(row) <= width));
		assert.match(h.text(width), /Close/);
	}
	h.key(KEY.esc); assert.equal(h.text(), before); assert.deepEqual(h.snapshot(), saved); assert.deepEqual(owner(h), binding);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("styled Filter examples keep typed Markdown literal and strip terminal escapes", async t => {
	const h = await harness(t), c = context(h, { place: "home", filters: { home: { query: "**literal** `query` \x1b[31mred\x1b[0m", typing: true } } });
	const reader = openHelp({ ...c, topic: "dialog:home-view" }, []), s = { help: reader } as State;
	const lines = helpFrame({ s, t: h.theme, w: 130 }, 48), text = lines.map(stripTerminalSequences).join("\n");
	assert.match(text, /Filter \[\*\*literal\*\* `query` red\]/);
	assert.doesNotMatch(text, /\[31m|\[0m/);
	assert.ok(lines.every(line => visibleWidth(line) <= 130));
});

test("mode cues use the viewed Work for both drivers and Learning on or off, never the owner", async t => {
	const h = await harness(t), binding = owner(h);
	for (const driver of ["model", "user"] as const) for (const enabled of [false, true]) {
		const profile = { ...defaultProfile(), driver, learning: { enabled, approach: "checked" as const } };
		const viewed = (await h.edit(storage => storage.createWork({ title: `${driver} ${enabled ? "on" : "off"}`, profile }))).value;
		const c = context(h, { place: "work", routes: { work: { kind: "work", workId: viewed.id, contextId: viewed.selectedContextId, panel: "conversation" } } });
		assert.deepEqual(c.profile, profile); assert.equal(c.preview, true);
		const expected = new RegExp(`${driver === "user" ? "You drive" : "Model drives"} · Learning ${enabled ? "on" : "off"}`);
		const overview = article(c, enabled ? "learn-route" : "work-chat");
		assert.match(overview, expected);
		assert.doesNotMatch(overview, new RegExp(driver === "user" ? "Model drives" : "You drive"));
		h.key("h"); await h.pick(viewed.title); readAndReturn(h, expected);
		assert.equal(context(h, { place: "home" }).profile, undefined);
		assert.equal(context(h, { place: "plan" }).profile, undefined);
	}
	assert.deepEqual(owner(h), binding); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Plan and task status cues use the displayed Plan, including empty, drafting and accepted states", async t => {
	const h = await harness(t), before = h.snapshot(), binding = owner(h);
	const ready = context(h);
	assert.equal(ready.plan?.ready, true); assert.equal(ready.plan?.acceptedCount, 2); assert.equal(ready.plan?.linkedWorks, 1);
	assert.equal(context(h, { place: "task" }).topic, "page:task");
	assert.match(article(ready, "plan"), /Every task in this Plan is Accepted/);
	assert.match(article(ready, "plan-task"), /Accepted means you agreed.*does not mean the task is done in a Work/);
	assert.doesNotMatch(article(ready, "plan-task"), /A draft is/);
	const empty = (await h.edit(storage => storage.createPlan({ title: "Empty", goal: "Begin here" }))).value;
	const c = context(h, { task: undefined, routes: { plan: { kind: "plan", planId: empty.id } } });
	assert.equal(c.item?.id, empty.id); assert.equal(c.plan?.taskCount, 0);
	assert.match(article(c, "plan"), /This Plan has no tasks yet/);
	const draft = (await h.edit(storage => storage.createPlan({ title: "Drafting", goal: "Wait for tasks", initialOutline: "drafting", tasks: [{ id: "1", name: "Draft", text: "", questions: [] }] }))).value;
	assert.match(article(context(h, { routes: { plan: { kind: "plan", planId: draft.id } } }), "plan"), /still drafting the first task list/);
	const needsBrief = { ...task(), brief: "" }; delete needsBrief.approved;
	const unready = (await h.edit(storage => storage.createPlan({ title: "Review", goal: "Review it", tasks: [needsBrief] }))).value;
	const unreadyState = { routes: { plan: { kind: "plan" as const, planId: unready.id } } };
	assert.match(article(context(h, unreadyState), "plan-task"), /still needs a Brief/);
	await h.edit(storage => storage.setPlanClosed(planToken(unready), true));
	assert.match(article(context(h, unreadyState), "plan"), /This Plan is Finished.*Reopen Plan/);
	assert.deepEqual(owner(h), binding); assert.deepEqual(h.snapshot().works, before.works); assert.equal(h.state.contracts.length, 0);
});

test("saved question help distinguishes unanswered, saved pending and submitted answers", async t => {
	const h = await harness(t);
	const plan = (await h.edit(storage => storage.createPlan({ title: "Choices", goal: "Settle a choice", tasks: [{ id: "1", name: "Decide", text: "Choose a direction.", brief: "Use the choice.", questions: [{ id: "Q1", q: "Which direction?", options: ["Left", "Right"] }] }] }))).value;
	const state: Partial<State> = { routes: { plan: { kind: "plan", planId: plan.id } }, sel: { plan: "plan-q:Q1" } };
	let c = context(h, state);
	assert.equal(c.topic, "dialog:plan-questions"); assert.equal(c.plan?.task?.unanswered, 1);
	assert.match(article(c, "plan-questions"), /1 question still to answer/);
	await h.edit(storage => storage.answerPlanQuestions(planToken(storage.inspect()!.plans[plan.id]), "1", { Q1: "Left" }));
	c = context(h, state); assert.equal(c.plan?.task?.unsent, 1);
	assert.match(article(c, "plan-questions"), /1 answer not submitted yet/);
	assert.deepEqual(helpSections(c).map(section => section.id), ["plan-questions"]);
	assert.match(article(context(h, { ...state, sel: {} }), "plan-task"), /Use Submit answers to send your saved choices/);
	await h.edit(storage => storage.submitPlanAnswers(planToken(storage.inspect()!.plans[plan.id]), "1", { Q1: "Left" }));
	c = context(h, state); assert.equal(c.plan?.task?.unsent, 0);
	assert.match(article(c, "plan-questions"), /All answers are submitted/);
	await h.edit(storage => storage.setPlanClosed(planToken(storage.inspect()!.plans[plan.id]), true));
	const closed = context(h, state);
	assert.match(article(closed, "plan-questions"), /saved Questions are read-only/);
	assert.doesNotMatch(article(closed, "plan-questions"), /Other…|Enter saves|Submit answers sends|Changing an answer/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Help from an inline custom answer and from Brief/Research restores text, caret and reader", async t => {
	const h = await harness(t, { place: "plan", approved: [] }); h.state.editorText = "Keep Pi draft";
	h.click("1  First"); h.click("Other…"); h.key("My answer"); h.key(KEY.left);
	readAndReturn(h, /Questions are choices about this task/);
	h.key("!"); assert.match(h.text(), /My answe!r/); assert.equal(h.plan().tasks[0].questions[0].answer, "saved");
	h.key(KEY.esc); h.key("?"); readAndReturn(h, /All answers are submitted/);
	await h.edit(storage => storage.answerPlanQuestions(planToken(storage.inspect()!.plans[h.planId]), "1", { Q1: "My answe!r" }));
	readAndReturn(h, /1 answer not submitted yet/);
	await h.edit(storage => storage.submitPlanAnswers(planToken(storage.inspect()!.plans[h.planId]), "1", { Q1: "My answe!r" }));
	readAndReturn(h, /All answers are submitted/);
	h.key("v"); readAndReturn(h, /The Brief describes how to carry out this task/);
	h.click("Research"); readAndReturn(h, /Research holds useful notes/, /The Brief describes/);
	h.key(KEY.esc); assert.equal(h.state.editorText, "Keep Pi draft"); assert.deepEqual(h.errors, []);
});

test("New task and New plan open their own help and preserve unfinished fields without requests", async t => {
	const h = await harness(t, { place: "plan" }); h.click("New task", true);
	h.key("New part"); h.key(KEY.enter); h.key("Keep my description"); h.key(KEY.left);
	readAndReturn(h, /creates a draft for review/);
	h.key("!"); assert.match(h.text(), /Keep my descriptio!n/); h.click("Cancel", true);
	h.key("h"); h.click("New plan"); h.key("Release"); h.key(KEY.tab); h.key("Keep my goal"); h.key(KEY.left);
	readAndReturn(h, /saved only after you choose how to continue/);
	h.key("!"); assert.match(h.text(), /Keep my goa!l/);
	h.click("Cancel", true); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("foreign projects and Plan previews show the viewed project and read-only guidance, without adopting it", async t => {
	const h = await harness(t), foreign = join(h.cwd, "other-project"); mkdirSync(join(foreign, ".git"), { recursive: true });
	const location = globalWorkspaceLocation(foreign, realpathSync(h.agentDir)), storage = new WorkspaceStore(foreign, { global: location });
	storage.acquire(); let id: string;
	try { id = (await storage.createPlan({ title: "Foreign Plan", goal: "Read only", tasks: [task()] })).value.id; } finally { await storage.release(); }
	const before = h.snapshot(), binding = owner(h);
	const scoped = context(h, { place: "home", projectScope: location.projectId });
	assert.equal(scoped.project.root, realpathSync(foreign)); assert.equal(scoped.foreignProject, true);
	const overview = context(h, { previewProject: { projectId: location.projectId, entryId: id, kind: "plan" } });
	assert.equal(overview.plan?.task, undefined, "a preview overview must not inherit the owner's selected task");
	assert.match(article(overview, "plan"), /Choose a task to read it/);
	const c = context(h, { previewProject: { projectId: location.projectId, entryId: id, kind: "plan", taskId: "1" } });
	assert.equal(c.project.id, location.projectId); assert.equal(c.item?.title, "Foreign Plan"); assert.equal(c.plan?.ready, true);
	assert.match(article(c, "plan"), /preview from another project/);
	assert.deepEqual(helpSections(c).map(section => section.id), ["plan"]);
	assert.doesNotMatch(article(c, "plan"), /Submit answers|View brief|Reopen Plan|New task/);
	h.key("h"); h.click("Choose project"); readAndReturn(h, /A project is the folder your Plans and Work belong to/);
	h.click("Manage"); readAndReturn(h, /Edit location changes where Pair looks/, /Current project names/);
	h.click("○ Choose");
	await h.pick("other-project"); assert.match(h.text(), /Foreign Plan/); await h.pick("Foreign Plan");
	readAndReturn(h, /preview from another project/);
	assert.deepEqual(owner(h), binding); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Manage Plan, order, and Pi chat stay local, including the narrow rail", async t => {
	const h = await harness(t, { place: "plan" }); h.resize(48);
	h.click("Manage Plan"); readAndReturn(h, /Delete Plan asks for confirmation/);
	h.click("Place new task"); h.click("Choose position…"); readAndReturn(h, /This only picks a position/, /Delete Plan|Move up|Move down/); h.key(KEY.esc);
	h.click("Change order", true); readAndReturn(h, /Only Save order applies the changes/); h.key(KEY.esc);
	h.key("π"); h.state.editorText = "Unsent Pi message";
	readAndReturn(h, /The π tab opens your conversation with Pi/);
	h.key(F1);
	for (const width of [130, 80, 64, 38]) {
		const rows = h.draw(width); assert.ok(rows.every(row => visibleWidth(row) <= width)); assert.match(h.text(width), /Close/);
	}
	h.text(); assert.doesNotMatch(modalWords(h.text()), /New task|Create plan|Submit answers|Task order/);
	assert.doesNotMatch(modalWords(h.text()), /Using Help/);
	h.key(KEY.esc); assert.equal(h.state.editorText, "Unsent Pi message"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
