import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, foregroundAnsi, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { Shell } from "../src/app/session.ts";
import { unreadKey } from "../src/app/requests/routing.ts";
import { Permissions } from "../src/permissions/index.ts";
import { frame } from "../src/view/shell/frame.ts";
import { RESERVED, hotkeys, chips, Sheet } from "../src/view/components/sheet.ts";
import { taskView } from "../src/view/components/task-layout.ts";
import { painter } from "../src/view/theme/paint.ts";
import { paletteFor } from "../src/view/theme/palette.ts";
import { textEditor } from "../src/view/components/text-input.ts";
import type { Ctx, State, Nav, Rect, Modal } from "../src/view/shell/state.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { learning, prepare } from "./fixtures/learning.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
function context(t: TestContext, h: Harness, id = h.workId) {
	const pi = {} as ExtensionAPI, shell = new Shell(pi); shell.active = true; shell.on = true; shell.subject = id; shell.selection = "1";
	t.after(() => shell.dispose());
	const record = h.snapshot().works[id];
	const s: State = { place: "work", routes: { plan: { kind: "plan", planId: h.planId }, ...(record ? { work: { kind: "work" as const, workId: id, contextId: record.selectedContextId!, panel: "conversation" as const } } : {}) }, visited: {}, sel: {}, open: new Set(), prompt: false, frame: 0, rects: [], navRects: [], scroll: {}, scrollbars: {}, filters: {}, modalSel: 0, unread: new Set(), replyHomes: new Map() };
	const c: Ctx = { s, shell, ctx: { cwd: h.cwd, isIdle: () => true, isProjectTrusted: () => true, sessionManager: h.session.sessionManager, ui: { theme: h.theme } } as unknown as ExtensionContext, t: h.theme, p: painter(h.theme, true), w: 120, h: 40, redraw() {}, permissions: new Permissions(pi, shell, h.agentDir) };
	const actions: string[] = [];
	const nav = new Proxy({ newInput: () => textEditor(h.screen, h.theme), modal: (modal: Modal) => { s.modal = modal; }, close: () => { s.modal = undefined; } }, { get(target, key) { return target[key as keyof typeof target] ?? (() => actions.push(String(key))); } }) as unknown as Nav;
	return { c, s, nav, actions, draw: (width = 120) => { c.w = width; return frame(c, nav, 40); } };
}
const explicit: Record<string, string> = { "New plan": "P", "New work": "W", "See cards": "o", "Set up learning": "u", "Begin task": "b", "Start learning": "l", "Write lesson": "t", "Check my changes": "k" };
function verify(rects: Rect[], name: string) {
	const used = new Map<string, string>();
	for (const rect of rects.filter((rect) => rect.label && rect.act)) {
		const key = rect.key!, label = rect.label!;
		assert.ok(key, `${name}: ${label} has no key`);
		assert.equal(used.has(key), false, `${name}: ${key} is shared by ${used.get(key)} and ${label}`); used.set(key, label);
		assert.notEqual(key, "r", `${name}: Reply owns r`);
		if (rect.id === "activity:error") { assert.equal(label, "View"); assert.ok(["v", "e", "!"].includes(key)); continue; }
		if (["<", ">", "enter", "?"].includes(key)) continue;
		assert.ok(key === label[0].toLowerCase() || key === explicit[label], `${name}: unexpected ${key} for ${label}`);
		if (RESERVED.includes(key)) assert.ok(name.startsWith("Settings section") && label === "Show files" && key === "s", `${name}: ${label} shadows a global`);
	}
	return used;
}

test("plain mnemonics paint red in place and creation actions show Shift explicitly", async (t) => {
	assert.deepEqual(RESERVED, ["h", "p", "w", "s", "?", "i", "r"]);
	assert.equal(hotkeys(["Begin task"]).get("Begin task"), 0, "b is available for Begin task, not global Back");
	assert.equal(hotkeys(["Keep"]).get("Keep"), 0, "k is no longer a global help shortcut");
	assert.deepEqual([...hotkeys(["Start work", "Second action", "Learning", "Filter", "Change order", "Open step", "Review changes", "New task"])], [["Learning", 0], ["Filter", 0], ["Change order", 0], ["Open step", 0], ["New task", 0]]);
	const h = await harness(t), { c } = context(t, h), sheet = new Sheet();
	chips(c, sheet, ["New plan", "New work", "Change order", "Set up learning"], () => {}, { keys: { "New plan": "P", "New work": "W", "Set up learning": "u" } });
	assert.equal(stripTerminalSequences(sheet.lines[0]).trim().replace(/\s+/g, " "), "⇧P New plan ⇧W New work Change order Set up learning");
	assert.deepEqual(sheet.rects.map(r => r.key), ["P", "W", "c", "u"]);
	const red = foregroundAnsi(paletteFor(h.theme).key, h.theme.getColorMode()), painted = sheet.lines.join("\n").replace(/\x1b\[(?:48;[0-9;]*|49|1|22)m/g, "");
	for (const letter of ["⇧P", "⇧W", "C", "u"]) assert.ok(painted.includes(`${red}${letter}`), JSON.stringify(painted));
});

for (const expectation of ["answer", "code"] as const) test(`every page's actual actions use unique mnemonic keys (${expectation} step)`, async (t) => {
	const e = await learning(t, { driver: "model" }); await prepare(e, expectation);
	const { c, s, draw } = context(t, e.h, e.id);
	const cases: [string, Partial<State>][] = [
		["Home", { place: "home" }], ["Plan", { place: "plan" }], ["Plan task", { place: "task", task: "1" }],
		["Work overview", { place: "work", workTask: undefined }], ["Work task", { place: "work", workTask: true }],
		["Learning steps", { place: "learn", lesson: undefined }],
		["Read card", { place: "learn", lesson: { task: e.task, step: e.step().id, card: e.step().cards![0]!.id } }],
		["Step action", { place: "learn", lesson: { task: e.task, step: e.step().id, card: expectation === "answer" ? e.step().check!.id : e.step().code!.card } }],
		["Pi chat", { place: "talk" }],
	];
	for (const [name, state] of cases) {
		Object.assign(s, { modal: undefined, task: undefined, workTask: undefined, lesson: undefined, sel: {}, scroll: {}, ...state });
		c.shell.subject = name.startsWith("Plan") ? e.h.planId : e.id;
		for (const width of [120, 80]) {
			const rows = draw(width); assert.doesNotMatch(rows.map(stripTerminalSequences).join("\n"), /Choose a Work on Home first|Return Home and open the item again/, name);
			verify(s.navRects, `${name} ${width}`);
			assert.equal(rows.length, 40); assert.ok(rows.every((row) => visibleWidth(row) === width));
		}
	}
	c.shell.subject = e.id; s.place = "work"; s.workTask = true;
	for (const driver of ["user", "model"] as const) {
		await e.h.setSettings({ driver }); draw(); verify(s.navRects, `${driver} Work task`);
	}
	for (const section of [1, 2, 3, 4]) {
		s.modal = { kind: "settings", section, controls: [], prompt: false, top: 0 }; s.sel.settings = `section:${section}`; draw();
		verify(s.modal.controls, `Settings section ${section}`);
	}
});

test("the top Begin button shows its b mnemonic but only the page bar owns the shortcut", async (t) => {
	const h = await harness(t), { c, s, nav } = context(t, h); s.workTask = true;
	const sheet = taskView(c, nav, "work", { title: "", lines: [], labels: ["Start task"], keys: { "Start task": "b" }, act() {} }, { labels: ["See cards"], keys: { "See cards": "o" }, act() {} });
	const start = sheet.sticky.find((line) => stripTerminalSequences(line).includes("Begin task"))!;
	const red = foregroundAnsi(paletteFor(h.theme).key, h.theme.getColorMode());
	assert.ok(start.replace(/\x1b\[(?:1|22)m/g, "").includes(`${red}B`));
	assert.equal(sheet.fixed!.rects.find((rect) => rect.label === "See cards")?.key, "o");
	assert.equal(sheet.fixed!.rects.find((rect) => rect.label === "Begin task")?.key, "b");
	assert.equal(sheet.stickyRects.find((rect) => rect.id === "task-start:Begin task")?.key, undefined, "the duplicate button is mouse-only");
});

test("Work cards, completion, Finish and failure controls stay collision-free", async (t) => {
	const h = await harness(t, { editor: true }); await h.setSettings({ driver: "user" });
	await h.say("Guide this change", [call("read", "read", { path: "a.txt" })], [call("card", "pair_card", { path: "a.txt", start_line: 1, kind: "guidance", text: "Update the example" })], [call("missing", "read", { path: "missing.txt" })]);
	assert.equal(h.result("card")?.isError, false, JSON.stringify(h.result("card"))); assert.equal(Object.values(h.work().cards)[0]?.kind, "guidance");
	// Exercise in-progress guidance rather than the automatic handback at the end of h.say().
	const active = h.record(), selected = active.selectedContextId;
	await h.edit((storage) => storage.saveLocal({ workId: h.workId, authorityEpoch: active.authorityEpoch, contextId: selected, plan: { planId: h.planId, revision: h.plan().revision } }, { progress: "active" }));
	const { c, s, draw } = context(t, h); s.workTask = true;
	c.shell.editor.connect(c.ctx, { version: "0.1.0", disconnected() {}, problem: (message) => assert.fail(message) }); await c.shell.editor.connection;
	const scope = { subject: h.workId, workId: h.workId, planId: h.planId, contextId: h.record().selectedContextId, task: "1" }; c.shell.conversation.scope = scope;
	c.shell.conversation.toolStart({ type: "tool_execution_start", toolCallId: "failure", toolName: "read", args: { path: "missing.txt" } }, { subject: h.workId, key: "work", place: "work", label: "First" }, scope);
	c.shell.conversation.toolEnd({ type: "tool_execution_end", toolCallId: "failure", toolName: "read", result: { content: [{ type: "text", text: "File unavailable. Choose another file." }], details: {} }, isError: true });
	const normal = verify((draw(), s.navRects), "user Work with code and a failure");
	assert.equal(normal.get("v"), "Verify code", JSON.stringify([...normal])); assert.equal(normal.get("c"), "Complete task"); assert.equal(normal.get("o"), "See cards");
	assert.equal(normal.has("a"), false); assert.equal(normal.has("d"), false); assert.equal(normal.get("e"), "View", "the failure reader avoids Verify code's v");
	const card = Object.values(h.work().cards)[0]; s.workCards = { group: `card:${card.id}`, card: card.id };
	h.write("a.txt", "a saved change\n");
	await until(() => { draw(); return s.navRects.some((rect) => rect.label === "Check my changes" && !!rect.act); }, "saved change is observed");
	for (const width of [120, 80]) {
		draw(width); const keys = verify(s.navRects, `Work card ${width}`);
		assert.equal(keys.get("c"), "Check my changes", JSON.stringify([...keys])); assert.equal(keys.get("d"), "Done writing"); assert.equal(keys.has("a"), false, "an idle reader has no Activity details");
	}
	s.workCards = undefined;
	for (const task of ["1", "2"]) { const record = h.record(); await c.shell.runtime(h.cwd).acceptWorkTask({ workId: h.workId, revision: record.revision }, task); }
	draw(); const finished = verify(s.navRects, "all tasks done"); assert.equal(finished.get("f"), "Finish Work"); assert.equal(finished.get("c"), "Continue task");
	const record = h.record(); await c.shell.runtime(h.cwd).controlWork({ workId: h.workId, revision: record.revision }, { status: "finished" });
	draw(); assert.equal(verify(s.navRects, "finished Work").get("c"), "Continue Work"); assert.deepEqual(h.errors, []);
});

test("failed learning setup keeps Continue setup and its failure details on distinct keys", async (t) => {
	const h = await harness(t);
	await h.edit((storage) => { const work = h.record(); return storage.updateWork({ workId: h.workId, revision: work.revision }, { profile: { ...work.profile, learning: { ...work.profile.learning, enabled: true } } }); });
	const { c, s, draw } = context(t, h), scope = { subject: h.workId, workId: h.workId, planId: h.planId, contextId: h.record().selectedContextId, task: "1", route: true as const };
	c.shell.conversation.scope = scope;
	c.shell.conversation.toolStart({ type: "tool_execution_start", toolCallId: "setup-failure", toolName: "read", args: { path: "missing.txt" } }, { subject: h.workId, key: "route", place: "work", label: "Learning setup" }, scope);
	c.shell.conversation.toolEnd({ type: "tool_execution_end", toolCallId: "setup-failure", toolName: "read", result: { content: [{ type: "text", text: "File unavailable. Choose another file." }], details: {} }, isError: true });
	for (const width of [120, 80]) {
		draw(width); const keys = verify(s.navRects, `failed setup ${width}`);
		assert.equal(keys.get("c"), "Continue setup"); assert.equal(keys.get("v"), "View"); assert.equal(keys.get("t"), undefined);
	}
});

test("the connector and right-aligned reply chip keep Settings and the header tabs fixed", async (t) => {
	const h = await harness(t), { s, draw } = context(t, h); s.place = "home";
	const reply = { subject: h.planId, key: "plan", place: "plan" as const, label: "Plan Flow" }, key = unreadKey(reply);
	s.replyHomes.set(key, reply); s.unread.add(key);
	for (const width of [38, 80, 120]) {
		const rows = draw(width), raw = rows[1], row = stripTerminalSequences(raw), palette = paletteFor(h.theme), mode = h.theme.getColorMode();
		assert.ok(raw.replace(/\x1b\[(?:48;[0-9;]*|49|1|22)m/g, "").includes(`${foregroundAnsi(palette.key, mode)}S`)); assert.ok(!raw.includes(backgroundAnsi(palette.chip, mode)), "no button fill");
		assert.match(row, /▎\s+Settings\s*$/); assert.match(stripTerminalSequences(rows[2]), /New reply — Plan/);
		const cue = s.rects.find(r => r.id === "return:reply")!, settings = s.rects.find(r => r.id === "utility:settings")!;
		assert.equal(settings.key, "s"); assert.equal(settings.x, width - 2 - "Settings".length); assert.equal(settings.w, "Settings".length); assert.equal(settings.y, 1); assert.equal(cue.y, 2); assert.equal(cue.x + cue.w, settings.x + settings.w); assert.equal(row.slice(settings.x, settings.x + settings.w).trim(), "Settings");
	}
	s.replyHomes.clear(); s.unread.clear(); assert.doesNotMatch(stripTerminalSequences(draw()[1]), /Reply|Keys/);
});

test("Settings replaces Keys on the header; browsing and returning preserve the prompt draft", async (t) => {
	const h = await harness(t), before = h.snapshot(); h.state.editorText = "keep my draft";
	h.key("k"); assert.doesNotMatch(h.text(), /╭.*Keys|Here[\s\S]*Everywhere/);
	h.key("i"); const header = h.text().split("\n")[1]; assert.match(header, /Settings/);
	h.mouse({ type: "click", button: "left", x: header.indexOf("Settings"), y: 1 });
	assert.match(h.text(), /Settings · .*\n[\s\S]*Sections/); h.click("Permissions"); assert.match(h.text(), /Permission prompts/);
	h.key(KEY.right); h.key(KEY.enter); assert.match(h.text(), /○ Everywhere/); h.key(KEY.esc);
	h.key(KEY.left); h.key(KEY.down); assert.match(h.text(), /Learning memory helps Pair/); h.key(KEY.esc);
	assert.match(h.text(), /Esc Back/); assert.equal(h.state.editorText, "keep my draft"); assert.deepEqual(h.snapshot(), before);
	h.key(KEY.esc); h.key("h"); h.key("P"); for (const letter of "spwPW") h.key(letter);
	assert.match(h.text(), /New plan[\s\S]*spwPW/, "shortcut letters are text in the name field");
	h.key(KEY.esc); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
