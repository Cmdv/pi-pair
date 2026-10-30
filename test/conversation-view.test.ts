import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { Conversation, type Said } from "../src/core/conversation.ts";
import { conversation } from "../src/view/conversation.ts";
import { chatNotes } from "../src/view/notes.ts";
import { LOGO, painter } from "../src/view/paint.ts";
import { Queue, TALK, type Home } from "../src/view/routing.ts";
import type { Ctx, Nav } from "../src/view/state.ts";

initTheme("dark");
const work: Home = { key: "work", label: "Work · Fix", place: "work" };
const plan: Home = { key: "plan", label: "Plan · Release", place: "plan" };
const make = (id: string, home: Home, text: string, fields: Partial<Said> = {}): Said => ({ id, who: "Model", home, text, kind: "said", time: 0, ...fields });
function fixture() {
	const messages = new Conversation();
	messages.items.push(make("chat", TALK, "Ordinary Chat"), make("plan", plan, "Plan reply"),
		make("user", work, "Work request", { who: "You", kind: "request" }),
		make("reply", work, "Work reply"),
		make("ok", work, `Read ${"long/path/".repeat(20)}`, { kind: "tool", toolName: "read", toolState: "success", detail: "Entire read secret", progress: "Read content secret" }),
		make("error", work, "Run false", { kind: "tool", toolName: "bash", toolState: "error", progress: "Command failed" }),
		make("pending", work, "Run build", { kind: "tool", toolName: "bash", toolState: "running", progress: "Building module 3" }),
		make("thinking", work, "Private reasoning detail", { kind: "thinking", toolState: "running" }));
	const visits: string[] = [];
	const c = { p: painter(theme, true), t: theme, s: { frame: 0, place: "work", open: new Set(), sel: {} }, ctx: { cwd: "." }, shell: {
		page: (_cwd: string, key: string) => messages.page(key), conversation: messages, runs: { pending: [] }, queue: new Queue(),
	} } as unknown as Ctx;
	const nav = { go(place: string) { visits.push(place); } } as unknown as Nav;
	return { c, visits, render: (width = 127, key = "work") => conversation(c, nav, key, width) };
}
const plain = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");

test("Work keeps scoped words and one-line activity, not full tool output or reasoning", () => {
	const { render } = fixture();
	for (const width of [35, 60, 127]) {
		const sheet = render(width), text = plain(sheet.lines);
		assert.match(text, /Work request/); assert.match(text, /Work reply/);
		assert.match(text, /Building module 3|Building modul/); assert.match(text, /Thinking…/);
		assert.doesNotMatch(text, /Ordinary Chat|Plan reply|secret|Private reasoning/);
		for (const id of ["ok", "error", "pending", "thinking"]) assert.equal(sheet.rects.find((rect) => rect.id === `talk:${id}`)?.h, 1);
		assert.ok(sheet.lines.every((line) => !/[\t\r\n]/.test(line) && visibleWidth(line) <= width));
	}
	const planSheet = render(60, "plan");
	assert.match(plain(planSheet.lines), /Plan reply/); assert.doesNotMatch(plain(planSheet.lines), /Work reply|Read|Run/);
});

test("activity opens native Chat without a duplicate output expansion or exact-jump promise", () => {
	const { render, visits, c } = fixture(), sheet = render();
	assert.match(plain(sheet.lines), /✗ Run false/);
	sheet.rects.find((rect) => rect.id === "talk:ok")!.act!();
	assert.deepEqual(visits, ["talk"]); assert.equal(c.s.came, "work");
	assert.equal(sheet.rects.find((rect) => rect.id === "talk:ok")!.expand, undefined);
	assert.doesNotMatch(plain(render().lines), /Entire read secret|Read content secret/);
});

test("compact activity paths cannot steal clicks as terminal file links", () => {
	const { c, render } = fixture();
	c.shell.conversation.items.find((item) => item.id === "ok")!.text = "Read /Users/example/src/main.ts";
	const sheet = render(), line = stripTerminalSequences(sheet.lines[sheet.rects.find((rect) => rect.id === "talk:ok")!.y]);
	assert.doesNotMatch(line, /[\\/]/); assert.match(line, /Users › example › src/);
});

test("Work omits duplicate working status but keeps live thinking and tool activity", () => {
	for (const pending of [false, true]) {
		const { c, render } = fixture(), run = { open: true, home: work };
		Object.assign(c.shell.runs, pending ? { pending: [run] } : { serving: run });
		const text = plain(render().lines);
		assert.doesNotMatch(text, /working/i);
		assert.match(text, /Thinking…/); assert.match(text, /Run build · Building module 3/);
	}
});

test("working status remains scoped to the originating page", () => {
	const { c, render } = fixture();
	Object.assign(c.shell.runs, { serving: { open: true, home: plan, purpose: "plan", scope: { step: "approve" } } });
	assert.doesNotMatch(plain(render().lines), /working/);
	assert.match(plain(render(100, "plan").lines), /working · building the task from your answers and conversation/);
});

test("inline notes and the chronological list share identity and latest body without moving their anchors", () => {
	const { c } = fixture(), selected: string[] = [];
	const first = { id: "first", kind: "explain", task: "1", text: "Latest body", path: "a.ts", start_line: 1, end_line: 1, code: { path: "a.ts", start_line: 1, end_line: 1, text: "original code" } };
	const second = { ...first, id: "second", text: "Second body" };
	const history = [{ kind: "note", note: first.id }, { kind: "note", note: second.id }];
	Object.assign(c.shell, { subject: "plan:flow", selection: "1", entry: () => ({ onPlan: true }), work: () => ({ notes: { second, first }, history }),
		page: () => [make("before", work, "Before the note"), make("anchor", work, "", { note: first.id }), make("after", work, "After the note")] });
	assert.deepEqual(chatNotes(c).map((note) => note.id), ["first", "second"], "durable anchors, not map insertion or current Pi branch");
	const nav = { notes: (_mode: string, id: string) => selected.push(id) } as unknown as Nav;
	for (const width of [35, 60, 127]) {
		const sheet = conversation(c, nav, "work", width), text = plain(sheet.lines), anchor = sheet.rects.find((rect) => rect.id === "note-call:anchor")!;
		assert.match(text, /Latest body/); assert.doesNotMatch(text, /original code|Second body/);
		assert.ok(sheet.rects.find((rect) => rect.id === "talk:before")!.y < anchor.y);
		assert.ok(anchor.y < sheet.rects.find((rect) => rect.id === "talk:after")!.y);
		anchor.act!(); assert.equal(selected.at(-1), first.id);
		assert.ok(sheet.lines.every((line) => visibleWidth(line) <= width));
	}
});

test("Pair's P uses Pi's shorter middle bar without changing logo width", () => {
	assert.equal(LOGO[0].slice(0, 3), "█▀█"); assert.equal(LOGO[1].slice(0, 3), "█▀ ");
	assert.equal(visibleWidth(LOGO[0]), visibleWidth(LOGO[1]));
});
