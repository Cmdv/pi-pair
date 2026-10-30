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
		make("edit", work, "Edit /Users/example/src/main.ts", { kind: "tool", toolName: "edit", toolState: "success", input: { oldText: "const value = 1;", newText: "const value = 2;" }, output: "Successfully replaced text." }),
		make("write", work, "Write src/new.ts", { kind: "tool", toolName: "write", toolState: "error", input: { content: "export const answer = 42;\n" }, output: "Write refused" }),
		make("error", work, "Run false", { kind: "tool", toolName: "bash", toolState: "error", progress: "Command failed" }),
		make("pending", work, "Run build", { kind: "tool", toolName: "bash", toolState: "running", progress: "Building module 3" }),
		make("thinking", work, "Private reasoning detail", { kind: "thinking", toolState: "running" }));
	const visits: string[] = [];
	const c = { p: painter(theme, true), t: theme, s: { frame: 0, place: "work", open: new Set(), sel: {} }, ctx: { cwd: "." }, shell: {
		page: (_cwd: string, key: string) => messages.page(key), conversation: messages, runs: { pending: [] }, queue: new Queue(),
	} } as unknown as Ctx;
	const nav = { go(place: string) { visits.push(place); }, toggle(id: string) { if (!c.s.open.delete(id)) c.s.open.add(id); } } as unknown as Nav;
	return { c, visits, render: (width = 127, key = "work") => conversation(c, nav, key, width) };
}
const plain = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");

test("Work keeps scoped words and file changes, not reads, commands or thinking", () => {
	const { render } = fixture();
	for (const width of [35, 60, 127]) {
		const sheet = render(width), text = plain(sheet.lines);
		assert.match(text, /Work request/); assert.match(text, /Work reply/); assert.match(text, /Edit/); assert.match(text, /Write/);
		assert.doesNotMatch(text, /Ordinary Chat|Plan reply|secret|reasoning|Thinking|Run |Read /);
		for (const id of ["edit", "write"]) assert.equal(sheet.rects.find((rect) => rect.id === `talk:${id}`)?.h, 1);
		for (const id of ["ok", "error", "pending", "thinking"]) assert.equal(sheet.rects.find((rect) => rect.id === `talk:${id}`), undefined);
		assert.ok(sheet.lines.every((line) => !/[\t\r\n]/.test(line) && visibleWidth(line) <= width));
	}
	const planSheet = render(60, "plan");
	assert.match(plain(planSheet.lines), /Plan reply/); assert.doesNotMatch(plain(planSheet.lines), /Work reply|Read|Run/);
});

test("file changes toggle inline on click/Enter or Tab and never navigate to Chat", () => {
	const { render, visits } = fixture();
	for (const id of ["edit", "write"]) {
		const rect = render().rects.find((rect) => rect.id === `talk:${id}`)!;
		assert.equal(rect.act, rect.expand); rect.act!();
		const expanded = plain(render().lines);
		assert.match(expanded, id === "edit" ? /- const value = 1;[\s\S]*\+ const value = 2;/ : /export const answer = 42;[\s\S]*Write refused/);
		for (const width of [35, 60, 127]) assert.ok(render(width).lines.every((line) => visibleWidth(line) <= width));
		render().rects.find((rect) => rect.id === `talk:${id}`)!.expand!();
		assert.equal(render().rects.find((rect) => rect.id === `talk:${id}`)!.h, 1);
	}
	assert.deepEqual(visits, []);
});

test("paths stay intact for terminal file links and only writes/edits get a following blank line", () => {
	const { render } = fixture(), sheet = render();
	const edit = sheet.rects.find((rect) => rect.id === "talk:edit")!, user = sheet.rects.find((rect) => rect.id === "talk:user")!, reply = sheet.rects.find((rect) => rect.id === "talk:reply")!;
	assert.match(stripTerminalSequences(sheet.lines[edit.y]), /\/Users\/example\/src\/main.ts/);
	assert.equal(sheet.lines[edit.y + edit.h], "");
	assert.equal(reply.y, user.y + user.h); assert.equal(edit.y, reply.y + reply.h);
});

test("Work leaves the single working indicator to the dock, with no historical spinners", () => {
	for (const pending of [false, true]) {
		const { c, render } = fixture(), run = { open: true, home: work };
		Object.assign(c.shell.runs, pending ? { pending: [run] } : { serving: run });
		assert.doesNotMatch(plain(render().lines), /working|Thinking|Building module/i);
	}
});

test("handbacks and blockers have distinct titles, Markdown summary, checks and changed files", () => {
	for (const status of ["implemented", "blocked"] as const) {
		const { c, render } = fixture();
		c.shell.conversation.items.push(make("report", work, "flattened fallback", { report: { status, summary: "**Summary**\n\n- First change\n- Second change", checks: "`npm test` passed", changes: [{ path: "src/main.ts", why: "Fix the behaviour" }] } }));
		for (const width of [35, 60, 127]) {
			const sheet = render(width), text = plain(sheet.lines);
			assert.match(text, status === "implemented" ? /✓ Handed back/ : /! Blocked/);
			assert.match(text, /Summary/); assert.match(text, /Checks\s*\n/); assert.match(text, /npm test/); assert.match(text, /Changes\s*\n/); assert.match(text, /src\/main.ts/);
			assert.doesNotMatch(text, /flattened fallback|\*\*Summary\*\*|`npm test`/);
			assert.ok(sheet.lines.every((line) => visibleWidth(line) <= width));
		}
	}
});

test("legacy plain-text handbacks also get the structured presentation", () => {
	const { c, render } = fixture();
	c.shell.conversation.items.push(make("legacy", work, "Handed back: Old summary\nChecks: Old checks"));
	assert.match(plain(render().lines), /✓ Handed back[\s\S]*Old summary[\s\S]*Checks[\s\S]*Old checks/);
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
