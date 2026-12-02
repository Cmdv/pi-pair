/** Help borrows Pair's paint, never its live controls or request authority. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { helpContext, helpSections, type HelpContext, type HelpSection } from "../src/view/help/content.ts";
import { helpExamples, renderHelpExample, type HelpExample } from "../src/view/help/examples.ts";
import { helpFrame, helpKey, helpMouse, openHelp } from "../src/view/help/reader.ts";
import { painter, fitTo, W } from "../src/view/theme/paint.ts";
import { filledChip } from "../src/view/components/chip.ts";
import { dropdownField } from "../src/view/components/dropdown.ts";
import { stateMark } from "../src/view/components/status.ts";
import { diff } from "../src/view/components/sheet.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import * as workspace from "../src/app/workspace/queries.ts";
import type { Ctx, State } from "../src/view/shell/state.ts";
import { harness, KEY } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const F1 = "\x1bOP", PGDN = "\x1b[6~";
const owner = (h: Harness) => h.session.sessionManager.getBranch().findLast(e => e.type === "custom" && e.customType === "pi-pair");
const context = (h: Harness, changes: Partial<State> = {}): HelpContext => helpContext({ s: { place: "work", workTask: true, sel: {}, routes: { work: { kind: "work", workId: h.workId, contextId: h.record().selectedContextId, panel: "conversation" } }, ...changes } as State,
	ctx: { cwd: h.cwd } as Ctx["ctx"], shell: { entry: () => workspace.entryOf(h.cwd, h.workId) } as unknown as Ctx["shell"] });
const snapshot = (h: Harness) => ({ screen: h.text(), saved: h.snapshot(), owner: owner(h), messages: h.session.messages.length, requests: h.state.contracts.length, draft: h.state.editorText });

test("illustrations use the actual button, dropdown, status and diff painters in both appearances", () => {
	try {
		const painted: string[] = [];
		for (const appearance of ["dark", "light"] as const) {
			initTheme(appearance); const p = painter(theme, true, "settings");
			for (const extra of [{}, { selected: true }, { selected: false }, { disabled: true }, { danger: true }]) {
				const item = { label: "Example", ...extra }, actual = renderHelpExample(p, { after: 0, rows: [[{ kind: "button", ...item }]] }, 80);
				const expected = filledChip(p, item, 80).map(line => fitTo(line, W(line)));
				assert.deepEqual(actual, expected);
			}
			const control = renderHelpExample(p, { after: 0, rows: [[{ kind: "dropdown", label: "Driving", value: "You drive" }]] }, 80);
			assert.ok(control[0].includes(dropdownField(p, "You drive", 9, false)), "real dropdown border, text, fill and arrow");
			assert.ok(control[0].startsWith(p.fg("muted", "Driving")), "unfocused labels match the real settings fields");
			const chosen = helpExamples({ topic: "dialog:ask", page: "work", label: "Questions", project: { root: "/example" }, preview: false }, "questions")[0];
			assert.ok(renderHelpExample(p, chosen, 80).some(line => line.includes(filledChip(p, { label: "Chosen answer", selected: true }, 80)[0])), "chosen answers use the real blue choice fill");
			for (const label of ["Running", "Ready for review", "Done", "Interrupted"] as const) {
				const mark = stateMark(label);
				assert.deepEqual(renderHelpExample(p, { after: 0, rows: [[{ kind: "status", label }]] }, 80), [p.fg(mark.tone, `${mark.glyph} ${mark.word}`)]);
			}
			assert.deepEqual(renderHelpExample(p, { after: 0, rows: [[{ kind: "diff" }]] }, 80), diff({ p, w: 80 }, "- Removed line\n+ Added line"));
			painted.push(control.join("\n"));
		}
		assert.notEqual(painted[0], painted[1], "illustrations follow the live light/dark palette, not hard-coded colours");
	} finally { initTheme("dark"); }
});

test("examples are local and use viewed/draft choices, effective TDD and permission scope without leaking data", async t => {
	const h = await harness(t), base = context(h), saved = h.snapshot(), binding = owner(h);
	for (const driver of ["user", "model"] as const) for (const enabled of [false, true]) for (const approach of ["explain", "checked"] as const) {
		const profile = { ...defaultProfile(), driver, learning: { enabled, approach }, create: "tdd" as const, run: "asked" as const };
		for (const draft of [false, true]) {
			const c: HelpContext = { ...base, topic: draft ? "dialog:work-setup" : "dialog:settings", profile,
				dialog: { kind: draft ? "work-setup" : "settings", settingsSection: 1, profileSource: draft ? "draft" : "saved" },
				setup: draft ? { step: "profile", editing: false, mode: "none" } : undefined };
			const before = structuredClone(c), sections = helpSections(c), first = sections[0];
			assert.equal(first.id, draft ? "setup-profile" : "settings-profile");
			const elements = first.examples!.flatMap(e => e.rows.flat()), controls = elements.filter(e => e.kind === "dropdown");
			assert.ok(controls.some(e => e.label === "Driving" && e.value === (driver === "user" ? "You drive" : "Model drives")));
			assert.ok(controls.some(e => e.label === "Learning" && e.value === (enabled ? "On" : "Off")));
			assert.equal(controls.some(e => e.label === "Approach"), enabled);
			const tests = helpExamples(c, "settings-tests").flatMap(e => e.rows.flat());
			assert.ok(tests.some(e => e.kind === "dropdown" && e.label === "Run tests" && e.value === "After each change" && e.disabled));
			assert.equal(c.profile!.run, "asked"); assert.deepEqual(c, before);
		}
	}
	for (const scope of ["global", "project", "session"] as const) {
		const c: HelpContext = { ...base, topic: "dialog:settings", dialog: { kind: "settings", settingsSection: 3,
			permissions: { scope, trusted: true, options: { askPlacement: "overlay", askEdits: "never", askTools: "rules", showDiffs: true }, rules: 2, issues: false } } };
		const serialized = JSON.stringify(helpSections(c).flatMap(s => s.examples ?? []));
		assert.ok(serialized.includes({ global: "Everywhere", project: "This project", session: "Until Pi closes" }[scope]));
		assert.ok(serialized.includes('"value":"Never"')); assert.doesNotMatch(serialized, /pattern|observations|filePath/);
	}
	const unknown = helpSections({ ...base, topic: "general", dialog: { kind: "choice", selection: "single" } });
	assert.deepEqual(unknown.flatMap(section => section.examples ?? []), [], "an unknown prompt must not invent available buttons");
	assert.deepEqual(h.snapshot(), saved); assert.deepEqual(owner(h), binding); assert.deepEqual(h.errors, []);
});

test("Home, Plans, Work, Learning and dialogs get bounded examples with literal safe field text", async t => {
	const h = await harness(t), base = context(h), p = painter(h.theme, true, "settings");
	const cases: HelpContext[] = [
		{ ...base, topic: "page:home", page: "home" }, { ...base, topic: "dialog:new-plan" }, { ...base, topic: "dialog:new-task" },
		context(h, { place: "plan", task: "1", routes: { plan: { kind: "plan", planId: h.planId } } }),
		{ ...base, topic: "dialog:projects" }, { ...base, topic: "dialog:plan-order" }, { ...base, topic: "page:talk", page: "talk" },
		{ ...base, topic: "dialog:work-cards" }, { ...base, work: { ...base.work!, pane: "files" } }, { ...base, topic: "page:tasks", page: "tasks" },
		{ ...base, topic: "page:learn", page: "learn", work: { ...base.work!, stale: false, savedPath: true, lesson: { current: true, taught: true, needsCheck: false, remaining: 1, kind: "try", done: false } } },
		{ ...base, topic: "dialog:review", dialog: { kind: "review", review: { reader: false, overview: true, files: 1 } } },
		{ ...base, topic: "dialog:grade", dialog: { kind: "grade" } }, { ...base, topic: "dialog:ask", dialog: { kind: "ask" } },
		{ ...base, topic: "dialog:list", dialog: { kind: "list" } }, { ...base, topic: "dialog:pi-session" },
		{ ...base, topic: "dialog:learning-memory", dialog: { kind: "choice" } },
	];
	for (const c of cases) {
		const sections = helpSections(c); assert.ok(sections.some(s => s.examples?.length), c.topic);
		for (const s of sections) for (const e of s.examples ?? []) for (const width of [1, 8, 14, 30, 64, 80, 130]) {
			const rows = renderHelpExample(p, e, width); assert.ok(rows.length); assert.ok(rows.every(row => visibleWidth(row) <= width), `${s.id} at ${width}`);
			for (const item of e.rows.flat()) assert.ok(!("act" in item) && !("focused" in item) && !("key" in item));
		}
	}
	const filter: HelpExample = { after: 0, rows: [[{ kind: "field", label: "Filter", value: "**literal** `query` 日本語 👩‍💻\x1b[31mred\x1b[0m\x1b]8;;https://invalid.example\x07link\x1b]8;;\x07" }]] };
	const rendered = renderHelpExample(p, filter, 130).join("\n");
	assert.match(stripTerminalSequences(rendered), /\*\*literal\*\* `query` 日本語 👩‍💻redlink/);
	assert.doesNotMatch(rendered, /\x1b\]|\[31m|\[0m|invalid\.example/);
	for (const width of [1, 2, 8, 14, 30]) assert.ok(renderHelpExample(p, filter, width).every(row => visibleWidth(row) <= width));
});

test("painted example rows participate in scrolling and stable geometry but create no controls", async t => {
	const h = await harness(t), c = context(h), sections: HelpSection[] = [
		{ id: "short", topic: c.topic, title: "Short", paragraphs: ["Brief guidance."] },
		{ id: "visual", topic: "general", title: "Visual", paragraphs: ["A preview, not a decision."], examples: [{ after: 0, rows: Array.from({ length: 50 }, () => [{ kind: "button" as const, label: "Start work" }]) }] },
	];
	for (const width of [130, 80, 64, 38, 30]) for (const rows of [48, 16, 8]) {
		const reader = openHelp(c, [], sections), s = { help: reader } as State;
		const draw = () => helpFrame({ s, t: h.theme, w: width }, rows);
		const lines = draw(), close = reader.rects.find(r => r.id === "help:close")!;
		const shortEnd = reader.viewport.end; if (rows === 48) assert.equal(shortEnd, 0);
		helpKey(reader, KEY.down); const visible = draw(); assert.ok(reader.viewport.end > 0);
		assert.deepEqual(reader.rects.find(r => r.id === "help:close"), close);
		assert.ok(reader.rects.every(r => /^help:(section:\d+|body|close|scroll)$/.test(r.id)));
		assert.equal(lines.length, rows); assert.ok(visible.every(line => visibleWidth(line) <= width));
		helpKey(reader, KEY.right); helpKey(reader, PGDN); draw(); assert.ok(reader.viewport.top > 0);
		helpKey(reader, KEY.left); helpKey(reader, KEY.up); draw(); assert.equal(reader.viewport.end, shortEnd);
	}
	const reader = openHelp(c, [], sections), s = { help: reader } as State; helpKey(reader, KEY.down);
	const lines = helpFrame({ s, t: h.theme, w: 130 }, 48), y = lines.findIndex(line => stripTerminalSequences(line).includes("Start work")), x = stripTerminalSequences(lines[y]).indexOf("Start work");
	assert.equal(helpMouse(reader, { type: "click", button: "left", x, y } as Parameters<typeof helpMouse>[1]), false);
	assert.equal(reader.focus, "reader"); assert.equal(helpKey(reader, KEY.enter), false);
});

test("clicking illustrated settings cannot apply the undecided menu choice", async t => {
	const h = await harness(t); h.resize(48); h.state.editorText = "native draft stays here";
	h.key("s"); h.click("Model drives"); h.key(KEY.up); const before = snapshot(h);
	h.key(F1); assert.match(h.text(), /Example · not interactive/); h.click("[ Model drives"); h.key(KEY.enter); h.key("u"); h.key(KEY.esc);
	assert.deepEqual(snapshot(h), before, "the original open dropdown and its unsaved highlighted row are intact"); h.key(KEY.esc); h.key(KEY.esc);
	assert.deepEqual(h.errors, []);
});

test("clicking the Start work illustration cannot create a Work or change its draft", async t => {
	const fresh = await harness(t, { seed: false }); fresh.resize(48);
	fresh.click("New work"); for (const char of "Visual draft") fresh.key(char);
	fresh.click("Continue to profile"); fresh.click("Continue to goal"); for (const char of "Keep this goal") fresh.key(char);
	fresh.click("Continue to start"); const draft = snapshot(fresh); fresh.key(F1);
	const lines = fresh.draw().map(stripTerminalSequences), y = lines.findIndex(line => /Start work\s+Cancel/.test(line));
	assert.ok(y >= 0, fresh.text()); fresh.mouse({ type: "click", button: "left", x: lines[y].indexOf("Start work"), y });
	fresh.key(KEY.enter); fresh.key("s"); fresh.key(KEY.esc);
	assert.deepEqual(snapshot(fresh), draft); assert.equal(Object.keys(fresh.snapshot()?.works ?? {}).length, 0);
	assert.deepEqual(fresh.errors, []);
});
