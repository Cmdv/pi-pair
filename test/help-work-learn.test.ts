/** Help reads the displayed Work. It cannot activate a preview, submit a check or advance a lesson. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { helpContext, helpSections } from "../src/view/help/content.ts";
import { helpFrame, helpKey, openHelp } from "../src/view/help/reader.ts";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Ctx, State } from "../src/view/shell/state.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { globalWorkspaceLocation } from "../src/core/storage/global/location.ts";
import * as store from "../src/app/workspace/queries.ts";
import { harness, KEY, modalWords } from "./fixtures/shell.ts";
import { learning, prepare, type Harness } from "./fixtures/learning.ts";
import { savedLessons } from "./saved-lesson-fixtures.ts";
import { scope, planToken } from "./workspace-fixtures.ts";

function context(h: Harness, changes: Partial<State> = {}) {
	const record = h.record();
	const s = { place: "work", sel: {}, routes: { work: { kind: "work", workId: record.id, contextId: record.selectedContextId, panel: "conversation" } }, ...changes } as State;
	return helpContext({ s, ctx: { cwd: h.cwd } as Ctx["ctx"], shell: { entry: () => store.entryOf(h.cwd, h.workId) } as unknown as Ctx["shell"] });
}
const clean = (text: string) => text.replace(/\*\*|`/g, "").replace(/\s+/g, " ");
function first(h: Harness, changes: Partial<State> = {}) {
	const c = context(h, changes), reader = openHelp(c, []);
	return clean(reader.sections[reader.section].paragraphs.join(" "));
}
function rail(h: Harness, changes: Partial<State> = {}) {
	return Object.fromEntries(helpSections(context(h, changes)).map(s => [s.id, clean(s.paragraphs.join(" "))]));
}
const binding = (h: Harness) => h.session.sessionManager.getBranch().findLast(e => e.type === "custom" && e.customType === "pi-pair");
async function readOnly(h: Harness, expected: RegExp, more?: () => void) {
	// Painting the visible Step acknowledges its new badge. Let that finish before testing Help.
	h.draw(); await h.turn();
	const screen = h.text(), saved = h.snapshot(), before = binding(h), requests = h.state.contracts.length, messages = h.session.messages.length;
	h.key("\x1bOP"); assert.match(modalWords(h.text()).replace(/┆/g, " ").replace(/\s+/g, " "), expected); more?.(); h.key(KEY.esc);
	assert.equal(h.text(), screen); assert.deepEqual(h.snapshot(), saved); assert.deepEqual(binding(h), before);
	assert.equal(h.state.contracts.length, requests); assert.equal(h.session.messages.length, messages);
}

test("Work rail opens at the task, goal, report, interval or dialog being read", async t => {
	const h = await harness(t), before = h.snapshot(), owner = binding(h);
	assert.match(first(h, { workTask: true, listFocus: true }), /shared list of tasks.*Looking is not starting/);
	assert.match(first(h, { workTask: true, chatFocus: "main" }), /talk about this task/);
	assert.match(first(h, { place: "tasks" }), /discuss the list of tasks, not to carry out one task/);
	assert.match(first(h, { workCards: { group: "earlier" } }), /card holds an explanation or guidance.*Here in Work → Interval → Cards.*notes attached to code/);
	assert.match(first(h, { inPanel: true, sel: { work: "change:reader" } }), /before and after the change/);
	assert.match(first(h, { modal: { kind: "choice", helpTopic: "dialog:work-error", title: "Tool error", text: "", options: [] } }), /Dismiss clears the warning; it does not retry/);
	assert.match(rail(h)["work-result"], /report never completes a task/);
	assert.deepEqual(binding(h), owner); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0);
	await h.edit(s => s.saveLocal(scope(s, h.workId), { progress: "handed-back" }));
	assert.match(first(h), /Handed back means Pair has a result for you to review/);
	const goal = (await h.edit(s => s.createWork({ title: "Only a goal" }))).value;
	const route = { routes: { work: { kind: "work" as const, workId: goal.id, contextId: goal.selectedContextId, panel: "conversation" as const } } };
	assert.match(first(h, route), /do not need a Plan or a task list/); assert.equal(rail(h, route)["work-tasks"], undefined);
	await h.edit(s => s.updateWork({ workId: goal.id, revision: goal.revision }, { status: "finished" }));
	assert.match(first(h, route), /Work is Finished.*reopen it/);
	assert.match(first(h, { routes: { work: { ...route.routes.work, contextId: "missing" } } }), /task is no longer available/);
	assert.match(first(h, { routes: { work: { ...route.routes.work, workId: "missing" } } }), /No Work is selected/);
	assert.deepEqual(binding(h), owner); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Cards and local help follow driver × Plan × Learning, with both learning approaches", async t => {
	const h = await harness(t), owner = binding(h), messages = h.session.messages.length;
	for (const driver of ["user", "model"] as const) for (const linked of [false, true]) for (const enabled of [false, true]) for (const approach of ["explain", "checked"] as const) {
		const profile = { ...defaultProfile(), driver, learning: { enabled, approach } };
		const viewed = await h.edit(async s => {
			const plan = s.inspect()!.plans[h.planId];
			let work = (await s.createWork({ title: `${driver} ${linked} ${enabled} ${approach}`, profile: { ...profile, learning: { enabled: true, approach } }, ...(linked ? { plan: planToken(plan) } : {}) })).value;
			const tasks = linked ? plan.tasks.map((task, i) => ({ taskId: task.id, focus: i ? "build" as const : "learn" as const, targets: [] }))
				: ["1", "2"].map((id, i) => ({ taskId: id, name: i ? "Second" : "First", text: "Learn or build this result.", focus: i ? "build" as const : "learn" as const, targets: [] }));
			await s.draftRoute(work.id, { basis: "Check each task's actual learning choice", goals: ["Understand the result"], targets: [], tasks });
			work = (await s.settleRoute({ workId: work.id, revision: s.inspect()!.works[work.id].revision }, { status: "accepted", focus: {} })).value;
			work = (await s.selectTask({ workId: work.id, revision: work.revision }, linked ? planToken(s.inspect()!.plans[h.planId]) : undefined, "1")).value;
			return (await s.updateWork({ workId: work.id, revision: work.revision }, { profile })).value;
		});
		const view: Partial<State> = { workTask: true, workCards: { group: "saved" }, routes: { work: { kind: "work", workId: viewed.id, contextId: viewed.selectedContextId, panel: "conversation" } } };
		const saved = h.snapshot(), c = context(h, view), text = first(h, view), sections = rail(h, view);
		assert.deepEqual(c.profile, profile); assert.equal(c.work?.linked, linked); assert.equal(c.work?.focus, "learn"); assert.equal(c.preview, true);
		assert.match(text, /card holds an explanation or guidance.*does not always need highlighted code/);
		assert.match(text, /Here in Work → Interval → Cards.*Code explains it, Change describes an edit, and You write gives you guidance/);
		assert.match(text, new RegExp(`${driver === "user" ? "You drive" : "Model drives"} · Learning ${enabled ? "on" : "off"}`));
		assert.match(text, linked ? /With a Plan.*Plan does not choose those settings/ : /Without a Plan.*task list belongs to this Work/);
		assert.match(text, driver === "user" ? /expect guidance for code you write and save/ : /expect Change notes and Code explanations/);
		assert.match(text, /Saved cards keep their meaning when settings change.*You write.*Check my changes/);
		if (!enabled) { assert.match(text, /Learning off: these are Work notes, not a lesson path/); assert.doesNotMatch(text, /Guided walkthrough|Guided practice/); }
		else assert.match(text, approach === "explain" ? /Guided walkthrough.*Read explanations, which need no file.*no required quiz/ : driver === "user" ? /Guided practice.*Try exercises where you write code/ : /Guided practice.*Questions about code Pair wrote.*explicitly choose to write code yourself/);
		assert.match(sections["work-role"], linked ? /With a Plan/ : /Without a Plan/);
		assert.match(first(h, { ...view, place: "tasks" }), linked ? /new Plan task/ : /add to this Work/);
		const settings = context(h, { ...view, modal: { kind: "settings", section: 1, controls: [], prompt: false, top: 0 } });
		assert.deepEqual(settings.profile, profile); assert.equal(settings.dialog?.profileSource, "saved");
		assert.match(clean(helpSections(settings)[0].paragraphs.join(" ")), new RegExp(`Saved settings: ${driver === "user" ? "You drive" : "Model drives"} · Learning ${enabled ? "on" : "off"}`));
		const build = first(h, { ...view, browseTask: { workId: viewed.id, id: "2" } });
		assert.match(build, enabled ? /This task: Build.*without a lesson path/ : /Learning off: these are Work notes/);
		assert.doesNotMatch(build, /Guided walkthrough|Guided practice/);
		const learn = rail(h, { ...view, place: "learn", workCards: undefined });
		assert.match(learn["learn-lessons"], /Read can be plain text.*Code shows a file example.*Question asks for an answer.*Try asks you to write code/);
		assert.match(learn["learn-approach"], !enabled ? /Learning is off/ : approach === "explain" ? /Read does not need a file location/ : driver === "user" ? /coding practice usually uses Try/ : /practice normally uses Questions about code Pair wrote/);
		const reader = openHelp(c, []), s = { help: reader } as State;
		for (const width of [130, 64, 38]) {
			const lines = helpFrame({ s, t: h.theme, w: width }, 16);
			assert.ok(lines.every(line => visibleWidth(line) <= width)); assert.ok(reader.rects.some(rect => rect.id === "help:close"));
		}
		assert.equal(helpKey(reader, KEY.esc), true);
		assert.deepEqual(h.snapshot(), saved); assert.deepEqual(binding(h), owner); assert.equal(h.state.contracts.length, 0); assert.equal(h.session.messages.length, messages);
	}
	const plan = context(h, { place: "plan", routes: { plan: { kind: "plan", planId: h.planId } } });
	assert.equal(plan.profile, undefined);
	assert.match(clean(helpSections(plan)[0].paragraphs.join(" ")), /Driving and Learning belong to each Work, not the Plan.*different settings/);
	assert.deepEqual(h.errors, []);
});

test("goal-only Work cards explain the current driver without inventing a Plan or tasks", async t => {
	const h = await harness(t), owner = binding(h);
	for (const driver of ["model", "user"] as const) {
		const work = (await h.edit(s => s.createWork({ title: "Direct goal", profile: { ...defaultProfile(), driver } }))).value;
		const changes: Partial<State> = { routes: { work: { kind: "work", workId: work.id, contextId: work.selectedContextId, panel: "conversation" } } };
		const saved = h.snapshot(), text = rail(h, changes)["work-cards"];
		assert.match(text, /Without a Plan: you are working directly on a goal/); assert.doesNotMatch(text, /task list belongs|With a Plan:/);
		assert.match(text, /Learning off: these are Work notes/); assert.deepEqual(h.snapshot(), saved);
	}
	assert.deepEqual(binding(h), owner); assert.equal(h.state.contracts.length, 0);
});

test("Learning setup distinguishes proposed, changed and accepted Learn/Build choices", async t => {
	const e = await learning(t), { h } = e, token = () => ({ workId: e.id, revision: e.record().revision });
	await h.edit(s => s.draftRoute(e.id, { basis: "Test focus", goals: ["Learn bindings"], targets: [], tasks: [{ taskId: "1", focus: "learn", targets: [] }, { taskId: "2", focus: "build", targets: [] }] }));
	const draft = h.snapshot(), owner = binding(h);
	assert.match(rail(h)["learn-approach"], /Guided practice/);
	assert.match(first(h), /Proposed, not accepted\. 1 Learn · 1 Build/);
	assert.match(first(h, { routeFocus: { "1": "build" } }), /0 Learn · 2 Build/);
	assert.deepEqual(h.snapshot(), draft); assert.deepEqual(binding(h), owner);
	await h.edit(s => s.settleRoute(token(), { status: "accepted", focus: {} }));
	assert.match(first(h), /Setup accepted/);
	assert.match(first(h, { place: "learn", browseTask: { workId: e.id, id: "1" }, workTask: true }), /chose Learn for this task/);
	assert.match(first(h, { browseTask: { workId: e.id, id: "2" }, workTask: true }), /chose Build for this task/);
	await h.edit(s => s.reorderPlan(planToken(store.planRecord(h.cwd, h.planId)), ["2", "1"]));
	assert.match(first(h), /Plan has changed.*Edit learning/);
	assert.match(rail(h)["learning-memory"], /review each proposed note before it is saved and can edit or decline it/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("a foreign preview and an unsaved setup use their own profile, not the active Work's", async t => {
	const h = await harness(t), foreign = join(h.cwd, "foreign-help"); mkdirSync(join(foreign, ".git"), { recursive: true });
	const location = globalWorkspaceLocation(foreign, realpathSync(h.agentDir)), storage = new WorkspaceStore(foreign, { global: location });
	const profile = { ...defaultProfile(), driver: "user" as const, learning: { enabled: true, approach: "explain" as const }, help: "examples" as const, create: "tdd" as const, run: "asked" as const };
	storage.acquire(); let id: string;
	try { id = (await storage.createWork({ title: "Other goal", profile })).value.id; } finally { await storage.release(); }
	const saved = h.snapshot(), owner = binding(h), view = { previewProject: { projectId: location.projectId, entryId: id, kind: "work" as const } };
	assert.match(first(h, view), /You drive · Learning on.*Project preview/);
	assert.match(rail(h, view)["work-role"], /small example.*write tests before the code.*after each change/);
	assert.match(rail(h, view)["learn-approach"], /Guided walkthrough/);
	assert.doesNotMatch(rail(h, view)["work-role"], /Model pauses|run tests only when asked/i);
	assert.match(rail(h)["work-role"], /Model drives.*Model pauses.*small change/);
	const draft = { kind: "work-setup", step: "profile", editing: true, profile: { ...profile, learning: { enabled: false, approach: "explain" } } } as Extract<State["modal"], { kind: "work-setup" }>;
	const dialog = { kind: "choice" as const, title: "Driving", text: "", anchor: "opt:0", options: [], returnSetup: { draft, top: 0, selected: 0 } };
	assert.match(first(h, { modal: dialog }), /You drive.*Learning off.*Save Work settings/);
	assert.equal(rail(h, { modal: dialog })["learning-memory"], undefined);
	assert.deepEqual(h.snapshot(), saved); assert.deepEqual(binding(h), owner); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("F1 follows each saved Step, without disclosing an answer, checking code or advancing", async t => {
	const e = await learning(t), { h } = e;
	await h.edit(s => s.saveLocal(scope(s, e.id), savedLessons(e.record())));
	await h.edit(s => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { enabled: true, approach: "explain" } } }));
	h.key("l"); await readOnly(h, /Lesson teaches part of your goal/); h.click("1  Trace and apply");
	for (const [i, words] of [/Read explains one idea/, /Code explains an idea using real lines/, /Try has passed/, /already answered this Question/, /Try asks you to make a change/, /Question gives you one attempt/].entries()) {
		if (i) h.key(">");
		await readOnly(h, words, () => {
			assert.match(modalWords(h.text()), /2 checks left/); assert.doesNotMatch(modalWords(h.text()), /PRIVATE_TRY_KEY|OTHER_FEEDBACK/);
			h.key("3"); assert.match(modalWords(h.text()), /Guided walkthrough/); assert.match(modalWords(h.text()), /does not remove checks/);
		});
	}
	assert.equal(e.work().lessonPath!.position, 0); assert.ok(!e.record().completedTasks?.length); assert.deepEqual(h.errors, []);
});

test("saved Try guidance survives switching to Model drives and turning Learning off", async t => {
	const e = await learning(t), { h } = e;
	await h.edit(s => s.saveLocal(scope(s, e.id), savedLessons(e.record())));
	await h.edit(s => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, driver: "model", learning: { enabled: false, approach: "explain" } } }));
	h.key("l"); h.click("1  Trace and apply"); for (let i = 0; i < 4; i++) h.key(">");
	await readOnly(h, /Try asks you to make a change.*saved Try is an exercise for you.*does not switch this Work away from Model drives/, () => {
		assert.match(modalWords(h.text()), /2 checks left/);
		assert.match(modalWords(h.text()), /Turn Learning on/); assert.doesNotMatch(modalWords(h.text()), /Choose Next lesson when/);
		h.key("3"); assert.match(modalWords(h.text()), /Learning is off.*does not erase saved lessons/); assert.match(modalWords(h.text()), /or their checks/);
	});
	assert.equal(e.work().lessonPath!.position, 0); assert.equal(e.record().profile.driver, "model"); assert.deepEqual(h.errors, []);
});

test("older lessons retain their own required check under a changed approach", async t => {
	const e = await learning(t), { h } = e; await prepare(e, "answer");
	await h.edit(s => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { enabled: true, approach: "explain" } } }));
	const saved = h.snapshot(), entry = e.step();
	const text = first(h, { place: "learn", lesson: { task: e.task, step: entry.id, readStep: entry.check!.id } });
	assert.match(text, /Question gives you one attempt/); assert.match(text, /1 check left/); assert.doesNotMatch(text, /KEY_RIGHT/);
	assert.deepEqual(h.snapshot(), saved); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
