/** Dialog help reads draft/saved facts without making the decision underneath it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { helpContext, helpSections, type HelpContext } from "../src/view/help/content.ts";
import { helpFrame, helpKey, openHelp } from "../src/view/help/reader.ts";
import { defaultProfile, type Profile } from "../src/core/work/profile.ts";
import { LearningMemory } from "../src/core/memory/memory.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { globalWorkspaceLocation } from "../src/core/storage/global/location.ts";
import { PermissionConfig } from "../src/permissions/config/store.ts";
import { ARM_MS } from "../src/permissions/prompt.ts";
import { reviewNavigator } from "../src/view/components/review/navigator.ts";
import type { Ctx, Modal, State } from "../src/view/shell/state.ts";
import * as store from "../src/app/workspace/queries.ts";
import { call, harness, KEY, modalWords, until } from "./fixtures/shell.ts";
import { privateMemory, type Harness } from "./fixtures/learning.ts";

const F1 = "\x1bOP", PGDN = "\x1b[6~";
const clean = (text: string) => text.replace(/\*\*|`/g, "").replace(/\s+/g, " ");
const words = (c: HelpContext) => clean(helpSections(c).map(s => s.paragraphs.join(" ")).join(" "));
const owner = (h: Harness) => h.session.sessionManager.getBranch().findLast(e => e.type === "custom" && e.customType === "pi-pair");
const settings = (section: number): Modal => ({ kind: "settings", section, controls: [], prompt: false, top: 0 });
function context(h: Harness, changes: Partial<State> = {}, permissions?: Ctx["permissions"]) {
	const record = h.record(), s = { place: "work", sel: {}, scroll: {}, filters: {}, modalSel: 0,
		routes: { work: { kind: "work", workId: record.id, contextId: record.selectedContextId, panel: "conversation" } }, ...changes } as State;
	return helpContext({ s, ctx: { cwd: h.cwd } as Ctx["ctx"], permissions,
		shell: { subject: h.workId, entry: () => store.entryOf(h.cwd, h.workId) } as unknown as Ctx["shell"] });
}
async function readOnly(h: Harness, expected: RegExp, more?: () => void) {
	h.draw(); if (h.session.isIdle) await h.turn();
	const before = h.text(), saved = h.snapshot(), binding = owner(h), requests = h.state.contracts.length, messages = h.session.messages.length, native = h.state.editorText;
	h.key(F1); assert.match(modalWords(h.text()).replaceAll("┆", " ").replace(/\s+/g, " "), expected);
	more?.(); h.key(PGDN); h.key("\x03"); h.key("\x1b[200~do not paste\x1b[201~"); h.key(KEY.esc);
	assert.equal(h.text(), before); assert.deepEqual(h.snapshot(), saved); assert.deepEqual(owner(h), binding);
	assert.equal(h.state.contracts.length, requests); assert.equal(h.session.messages.length, messages); assert.equal(h.state.editorText, native);
}
const type = (h: Harness, text: string) => { for (const ch of text) h.key(ch); };
const dropdown = (h: Harness, current: string, next: string) => { h.click(current); h.click(`○ ${next}`); };

test("every Settings section is local, with saved live profiles and all test preferences", async t => {
	privateMemory(t); const h = await harness(t); const before = h.snapshot(), binding = owner(h);
	for (const driver of ["user", "model"] as const) for (const enabled of [false, true]) for (const approach of ["explain", "checked"] as const) {
		const profile: Profile = { ...defaultProfile(), driver, learning: { enabled, approach }, help: enabled ? "examples" : "solution", pauses: "task" };
		await h.edit(s => s.updateWork({ workId: h.workId, revision: h.record().revision }, { profile }));
		const c = context(h, { modal: settings(1) }), copy = words(c);
		assert.equal(c.dialog?.profileSource, "saved"); assert.deepEqual(c.profile, profile); assert.notEqual(c.profile, h.record().profile);
		assert.deepEqual(helpSections(c).map(s => s.id), ["settings-profile"]);
		assert.match(copy, new RegExp(`Saved settings: Code writer: ${driver === "user" ? "Human" : "Model"} · Learning ${enabled ? "on" : "off"}`));
		assert.match(copy, /chooses who writes code/); assert.match(copy, /without changing who writes code/);
		assert.match(copy, approach === "checked" ? /[Aa]pproach: Practice with feedback/ : /[Aa]pproach: Explain with examples/);
		assert.equal(/Help level: (Examples|Solution)/.test(copy), driver === "user"); assert.match(copy, /After the task/); assert.doesNotMatch(copy, /Save to:|Import|Submit answer/);
	}
	for (const create of ["asked", "with", "tdd"] as const) for (const run of ["asked", "handback", "each"] as const) {
		const profile = { ...defaultProfile(), create, run };
		const c = { ...context(h, { modal: settings(2) }), profile }, saved = structuredClone(c);
		assert.deepEqual(helpSections(c).map(s => s.id), ["settings-tests"]); const text = words(c);
		assert.match(text, /test-driven development/); assert.match(text, /saved run preference/);
		if (create === "tdd") { assert.match(text, /Run tests: After each change/); assert.match(text, /kept and used again/); }
		assert.deepEqual(c, saved);
	}
	for (const [section, ids] of [[3, ["settings-permissions", "permission-prompts"]], [4, ["learning-memory"]]] as const)
		assert.deepEqual(helpSections(context(h, { modal: settings(section) })).map(s => s.id), ids);
	assert.deepEqual(owner(h), binding); assert.deepEqual(h.plan().tasks, before.plans[h.planId].tasks);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Settings Help preserves nested menu focus, changes no preferences, and follows each rail section", async t => {
	privateMemory(t); const h = await harness(t); h.resize(60); h.state.editorText = "native draft";
	h.key("s"); await readOnly(h, /Saved settings: Code writer: Model/);
	h.click("[ Model"); h.key(KEY.up); await readOnly(h, /Saved settings: Code writer: Model/); h.key(KEY.esc);
	await h.pick("Tests"); await readOnly(h, /Test style: Only when asked/);
	await h.pick("Permissions"); const config = join(h.agentDir, "extensions/pi-pair/config.json"), disk = readFileSync(config, "utf8");
	await readOnly(h, /Permissions decide whether/); assert.equal(readFileSync(config, "utf8"), disk);
	await h.pick("Show files"); await readOnly(h, /configuration locations/); h.key(KEY.esc);
	await h.pick("Learning memory"); await readOnly(h, /used automatically/);
	assert.doesNotMatch(h.text(), /Manage memory|Enable memory|Disable memory/);
	assert.deepEqual(h.errors, []);
});

test("New Work Help covers all four steps, nested draft choices, text/caret and automatic memory", async t => {
	const env = privateMemory(t), h = await harness(t, { seed: false }); h.resize(60);
	h.state.editorText = "unsent native draft"; const initialMemory = env.memory.snapshot();
	h.click("New work"); type(h, "Tiny model"); h.key(KEY.left);
	await readOnly(h, /No eligible Plan yet/); h.key("!"); assert.match(h.text(), /Tiny mode!l/);
	h.click("Continue to profile"); await readOnly(h, /Draft choices: Code writer: Model · Learning off/);
	h.click("[ Model"); h.key(KEY.up); await readOnly(h, /Draft choices: Code writer: Model · Learning off/); h.key(KEY.esc);
	dropdown(h, "[ Model", "Human"); dropdown(h, "[ Off", "On"); await readOnly(h, /Draft choices: Code writer: Human · Learning on/);
	h.click("Tests"); dropdown(h, "Only when asked", "Tests first (TDD)"); await readOnly(h, /Draft Test style: Tests first/);
	h.click("Continue to goal"); type(h, "First line"); h.key("\x1b[13;2u"); type(h, "Second line"); h.key(KEY.left);
	await readOnly(h, /Describe what you want to work on/); h.key("!"); assert.match(h.text(), /Second lin!e/);
	h.click("Continue to start"); await readOnly(h, /used automatically/);
	assert.doesNotMatch(h.text(), /Enable memory|Keep memory off/);
	assert.deepEqual(env.memory.snapshot(), initialMemory); assert.equal(Object.keys(h.snapshot()?.works ?? {}).length, 0);
	h.click("Back to goal"); assert.match(h.text(), /Second lin!e/); h.click("Cancel");
	assert.deepEqual(env.memory.snapshot(), initialMemory); assert.equal(Object.keys(h.snapshot()?.works ?? {}).length, 0); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Plan-linked drafts and Edit goals use draft rather than saved profile; Start and later session cancel are distinct", async t => {
	privateMemory(t); const h = await harness(t); h.resize(60);
	const base = context(h), p = { ...defaultProfile(), driver: "user" as const, create: "tdd" as const, run: "asked" as const };
	const empty = { kind: "work-setup", step: "start", mode: "none", profile: defaultProfile() } as Extract<Modal, { kind: "work-setup" }>;
	assert.match(words(context(h, { modal: empty })), /empty Goal and Learning off, it does not send a request/);
	for (const step of ["details", "profile", "goal", "start"] as const) {
		const modal = { kind: "work-setup", step, mode: "plan", plan: store.entryOf(h.cwd, h.planId), plans: [store.entryOf(h.cwd, h.planId)], editing: true, profile: p } as Extract<Modal, { kind: "work-setup" }>;
		const c = context(h, { modal }); assert.equal(c.dialog?.profileSource, "draft"); assert.deepEqual(c.profile, p); assert.notDeepEqual(c.profile, base.profile);
		if (step === "profile") {
			assert.match(words(c), /Save Work settings/);
			assert.match(words(context(h, { modal: { ...modal, section: 2 } })), /saved run preference is Only when asked/);
		}
	}
	h.key("s"); h.click("Edit goals"); await readOnly(h, /Save Work settings applies this draft/); h.click("Cancel"); h.key(KEY.esc);
	h.key("h"); h.click("New work"); await readOnly(h, /Choose a Plan in the dropdown/); h.click("Without a plan"); type(h, "Fresh goal"); h.click("Continue to profile"); h.click("Continue to goal"); type(h, "Explain this goal"); h.click("Continue to start");
	await readOnly(h, /saves the Work, then asks which Pi conversation/); await h.pick("Start work");
	const saved = h.snapshot(); await readOnly(h, /Work already saved by Start work remains on Home/); await h.pick("Cancel");
	assert.deepEqual(h.snapshot(), saved); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("permission help reflects trusted scopes and options without exposing patterns or granting operations", async t => {
	privateMemory(t); const h = await harness(t); const config = new PermissionConfig(h.agentDir, h.cwd, true);
	config.setOptions("global", { askEdits: "never", askTools: "never", showDiffs: false, askPlacement: "prompt" });
	config.setOptions("project", { askEdits: "rules", askPlacement: "overlay" }); config.setOptions("session", { askEdits: "always" });
	config.saveRule("global", "bash", "PRIVATE_RULE_PATTERN", "deny");
	const permissions = { config: () => config } as unknown as Ctx["permissions"], snapshot = h.snapshot(), disk = readFileSync(config.path("global"), "utf8");
	for (const scope of ["global", "project", "session"] as const) {
		const c = context(h, { modal: settings(3), permissionScope: scope }, permissions), text = words(c);
		assert.deepEqual(c.dialog?.permissions?.options, config.optionsFor(scope)); assert.equal(c.dialog?.permissions?.scope, scope);
		assert.match(text, /Not a sandbox/); assert.match(text, /does not override an explicit denial/); assert.match(text, /external permission prompt/);
		assert.doesNotMatch(JSON.stringify(c), /PRIVATE_RULE_PATTERN/); assert.doesNotMatch(text, /PRIVATE_RULE_PATTERN/);
	}
	const untrusted = new PermissionConfig(h.agentDir, h.cwd, false);
	const c = context(h, { modal: settings(3), permissionScope: "project" }, { config: () => untrusted } as unknown as Ctx["permissions"]);
	assert.equal(c.dialog?.permissions?.scope, "session"); assert.match(words(c), /This project is not offered/);
	assert.equal(readFileSync(config.path("global"), "utf8"), disk); assert.deepEqual(h.snapshot(), snapshot); assert.equal(h.state.contracts.length, 0);
});

test("nested permission rules and live question drafts return to the same undecided controls", async t => {
	privateMemory(t); const h = await harness(t, { permissionConfig: { permission: { "*": "allow", bash: "ask" } } }); h.resize(60);
	h.key("s"); h.click("Permissions"); dropdown(h, "[ This project", "Everywhere");
	const path = join(h.agentDir, "extensions/pi-pair/config.json"), before = readFileSync(path, "utf8");
	h.click("Tool rules"); type(h, "bash"); await readOnly(h, /Filter the rules and select one/);
	h.click("bash"); await readOnly(h, /Cancel returns without removing it/); h.click("Cancel"); h.key(KEY.esc); h.key(KEY.esc);
	assert.equal(readFileSync(path, "utf8"), before);
	const pending = h.say("Ask before continuing", [call("choices", "pair_ask", { questions: [{ label: "Direction", question: "Which direction?", options: ["First", "Second"] }] })]);
	try {
		await until(() => h.text().includes("Which direction?")); h.click("Other…"); type(h, "My choice"); h.key(KEY.left);
		await readOnly(h, /Enter keeps it in this prompt/); h.key("!"); assert.match(h.text(), /My choic!e/);
		assert.equal(h.result("choices"), undefined);
	} finally { await h.session.abort(); await pending; }
	assert.deepEqual(h.errors, []);
});

test("Settings profiles use a foreign viewed Work, never a stale route or foreign Plan's unrelated owner", async t => {
	privateMemory(t); const h = await harness(t), foreign = join(h.cwd, "dialog-foreign"); mkdirSync(join(foreign, ".git"), { recursive: true });
	const location = globalWorkspaceLocation(foreign, realpathSync(h.agentDir)), storage = new WorkspaceStore(foreign, { global: location });
	const profile = { ...defaultProfile(), driver: "user" as const, learning: { enabled: true, approach: "checked" as const } }; storage.acquire();
	let id: string, planId: string;
	try { id = (await storage.createWork({ title: "Foreign", profile })).value.id; planId = (await storage.createPlan({ title: "Foreign Plan", goal: "Other goal" })).value.id; } finally { await storage.release(); }
	const before = h.snapshot(), binding = owner(h);
	const viewed = context(h, { modal: settings(1), previewProject: { projectId: location.projectId, entryId: id, kind: "work" } });
	assert.deepEqual(viewed.profile, profile); assert.equal(viewed.dialog?.foreignProfile, true); assert.match(words(viewed), /Switch to its project/);
	const unavailable = [context(h, { modal: settings(1), routes: { work: { kind: "work", workId: "missing", contextId: "missing", panel: "conversation" } } }),
		context(h, { place: "plan", modal: settings(1), previewProject: { projectId: location.projectId, entryId: planId, kind: "plan" } })];
	for (const c of unavailable) { assert.equal(c.profile, undefined); assert.equal(c.dialog?.profileSource, "unavailable"); assert.match(words(c), /No current Work/); assert.doesNotMatch(words(c), /Saved settings: Code writer: Model/); }
	assert.deepEqual(owner(h), binding); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0);
});

test("memory Help explains the feature without inspecting storage, even when storage is unavailable", async t => {
	const env = privateMemory(t), h = await harness(t), before = env.memory.snapshot();
	const c = context(h, { modal: settings(4) }); assert.match(words(c), /used automatically/);
	assert.deepEqual(env.memory.snapshot(), before); assert.doesNotMatch(JSON.stringify(c.dialog), /observations|database|projectName/);
	const mock = t.mock.method(LearningMemory.prototype, "snapshot", () => { throw new Error("PRIVATE_MEMORY_FAILURE"); });
	try {
		const independent = context(h, { modal: settings(4) }); assert.match(words(independent), /used automatically/);
		assert.doesNotMatch(words(independent), /PRIVATE_MEMORY_FAILURE/); assert.equal(mock.mock.callCount(), 0);
	} finally { mock.mock.restore(); }
	assert.deepEqual(env.memory.snapshot(), before);
	for (const topic of ["memory-files", "memory-links", "memory-import", "memory-export", "memory-review"] as const) {
		const copy = words({ ...c, topic: `dialog:${topic}` }); assert.doesNotMatch(copy, /There is no Help/); assert.ok(copy.length < 1500);
	}
});

test("review, assessment, list and ambiguous choice Help preserve the original controller and cannot call its actions", async t => {
	privateMemory(t); const h = await harness(t); let called = 0; const action = () => { called++; };
	const review = reviewNavigator({ files: [{ path: "a.txt", before: "old\n", after: "new\n" }], request: 1, task: "1", partial: false, viewed: new Set(), manual: true,
		connection: Promise.resolve(undefined), current: () => true, redraw: action, warn: action });
	review.reader = true; review.query = "a"; review.readerTop = 3;
	const modals: Modal[] = [review, { kind: "grade", title: "Question", question: "Private question", options: [{ id: "x", text: "First" }, { id: "y", text: "Second" }], selected: "y", submit: action },
		{ kind: "list", title: "Choose something", items: [], filter: { query: "Keep filter", typing: true }, top: 2, rows: 4 },
		{ kind: "choice", title: "Delete all the things?", text: "PRIVATE_PROMPT", options: [["Confirm", action]], close: action, selected: 0 },
		{ kind: "choice", title: "Misleading permission title", text: "", choices: [{ label: "One", selected: true, set: action }], options: [["Save", action]] }];
	for (const modal of modals) {
		const before = { selected: "selected" in modal ? modal.selected : undefined, query: "query" in modal ? modal.query : undefined, top: "top" in modal ? modal.top : undefined };
		const c = context(h, { modal }), reader = openHelp(c, []), s = { help: reader, modal } as State;
		for (const width of [38, 80, 130]) for (const rows of [12, 48]) {
			const lines = helpFrame({ s, t: h.theme, w: width }, rows); assert.ok(lines.every(line => visibleWidth(line) <= width));
			for (const key of [KEY.enter, KEY.down, PGDN, "\x03", "\x1b[200~paste\x1b[201~"]) assert.equal(helpKey(reader, key), false);
		}
		assert.equal(helpKey(reader, KEY.esc), true); assert.equal(s.modal, modal); assert.equal(called, 0);
		assert.deepEqual({ selected: "selected" in modal ? modal.selected : undefined, query: "query" in modal ? modal.query : undefined, top: "top" in modal ? modal.top : undefined }, before);
		const text = words(c);
		if (modal.kind === "grade") { assert.match(text, /only Submit answer sends/); assert.doesNotMatch(text, /Private question|correct answer/); }
		if (modal.kind === "choice") { assert.equal(c.topic, "general"); assert.doesNotMatch(text, /PRIVATE_PROMPT|Permission rules|deletes all/i); }
	}
	assert.equal(review.reviewed.size, 0); assert.equal(review.readerTop, 3); assert.deepEqual(h.errors, []);
});

test("external permission prompts retain F1 and their decision; accessible Permissions Help explains their limits", async t => {
	privateMemory(t); const h = await harness(t, { permissionConfig: { permission: { "*": "allow", bash: "ask" }, askEdits: "rules", showDiffs: false } });
	h.state.script = [[call("ask-bash", "bash", { command: "printf hello" })]];
	const pending = h.session.prompt("Inspect with a tool");
	try {
		await until(() => h.dialogText().includes("Allow?")); const prompt = h.dialogText(), saved = h.snapshot(), binding = owner(h);
		h.key(F1); assert.equal(h.dialogText(), prompt); assert.deepEqual(h.snapshot(), saved); assert.deepEqual(owner(h), binding);
		assert.equal(h.result("ask-bash"), undefined); assert.doesNotMatch(h.text(), /Help ·/);
		await new Promise(resolve => setTimeout(resolve, ARM_MS + 20)); h.key(KEY.esc);
		await pending; await h.turn(); assert.equal(h.result("ask-bash")?.isError, true);
	} finally { if (!h.session.isIdle) await h.session.abort(); await pending; }
	h.key("s"); h.click("Permissions"); await readOnly(h, /Permissions decide whether/, () => { h.key("2"); assert.match(modalWords(h.text()).replaceAll("┆", " ").replace(/\s+/g, " "), /cannot host this Help footer/); });
	assert.deepEqual(h.errors, []);
});
