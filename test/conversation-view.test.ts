import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { Conversation, type Said } from "../src/core/conversation.ts";
import { conversation, invalidateConversation } from "../src/view/conversation.ts";
import { chatNotes } from "../src/view/notes.ts";
import { Sheet } from "../src/view/shared.ts";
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
	const c = { p: painter(theme, true), t: theme, s: { frame: 0, place: "work", workTask: true, task: "1", listing: {}, open: new Set(), sel: {} }, ctx: { cwd: "." }, shell: {
		subject: "flow", entry: () => ({ id: "flow", kind: "work", onPlan: true }), selectedTask: () => ({ id: "1" }), page: (_cwd: string, key: string) => messages.page(key), conversation: messages, runs: { pending: [] }, queue: new Queue(),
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

test("static message paint/copy is reused across activity frames, with material/theme/width invalidation and pruning", () => {
	const { c, render } = fixture(), reply = c.shell.conversation.items.find((item) => item.id === "reply")!;
	c.shell.conversation.items.splice(0, c.shell.conversation.items.length, reply);
	const paint = c.p; let surfaces = 0;
	c.p = { ...paint, surface(...args) { surfaces++; return paint.surface(...args); } };
	const first = render(); assert.ok(surfaces > 0); surfaces = 0;
	for (let i = 0; i < 10; i++) { c.s.frame++; c.shell.conversation.items[0] = { ...reply }; const next = render(); assert.deepEqual(next.lines, first.lines); assert.deepEqual(next.copy, first.copy); }
	c.shell.conversation.items[0] = reply;
	assert.equal(surfaces, 0, "spinner ticks cannot repaint static history");
	const change = (edit: () => void) => { surfaces = 0; edit(); const next = render(); assert.ok(surfaces > 0); return next; };
	assert.match(plain(change(() => { reply.text = "Updated literal | text"; }).lines), /Updated literal \| text/);
	change(() => { reply.time += 60_000; }); change(() => { reply.who = "Pi"; reply.severity = "error"; });
	change(() => { reply.report = { status: "implemented", summary: "First summary", checks: "npm test", changes: [] }; });
	assert.match(plain(change(() => { reply.report!.summary = "Changed summary"; }).lines), /Changed summary/);
	surfaces = 0; render(60); assert.ok(surfaces > 0, "wrapping changes invalidate paint/copy");
	const base = c.t; const colors = { ...base.colors };
	c.t = new Proxy(base, { get(target, key) { return key === "colors" ? colors : Reflect.get(target, key); } });
	surfaces = 0; render(60); assert.ok(surfaces > 0, "live theme colors invalidate cached ANSI");
	const active = render(60); c.p = painter(c.t, false); const inactive = render(60);
	assert.notEqual(inactive.lines.join("\n"), active.lines.join("\n")); assert.deepEqual(inactive.copy, active.copy);
	c.p = { ...paint, surface(...args) { surfaces++; return paint.surface(...args); } }; render();
	surfaces = 0; invalidateConversation(c.s); render(); assert.ok(surfaces > 0, "native invalidation clears paint");
	c.shell.conversation.items.splice(0); render(); c.shell.conversation.items.push(reply);
	surfaces = 0; render(); assert.ok(surfaces > 0, "leaving a conversation prunes its old cache");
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

test("copy rows remove painted controls, preserve literal pipes/indentation and follow sheet composition", () => {
	const { c, render } = fixture();
	c.shell.conversation.items.find((item) => item.id === "reply")!.text = "Literal | and │ and ▐ stay.\n\n```ts\n  const flags = a | b;\n```";
	c.s.open.add("talk:edit"); c.s.open.add("talk:write");
	for (const width of [35, 60, 127]) {
		const sheet = render(width), text = [...sheet.copy.values()].join("\n");
		assert.match(text, /Literal \| and │ and ▐ stay\./);
		assert.match(text, /^  const flags = a \| b;/m, "code indentation and real pipes remain");
		assert.match(text, /- const value = 1;/); assert.match(text, /\+ const value = 2;/);
		assert.doesNotMatch(text, /▸|▾|\x1b/);
		assert.ok(![...sheet.copy.values()].some((line) => line.startsWith("▐")), "no painted card rail");
		const outer = new Sheet(); outer.add(["UI heading", ""]); outer.lines.push(...sheet.lines); outer.take(sheet, 0, 2, width);
		for (const [row, line] of sheet.copy) assert.equal(outer.copy.get(row + 2), line);
		assert.equal(outer.copy.get(0), undefined, "UI headings are not copy text");
	}
});

test("paths stay intact for terminal file links and messages/file changes each get one following blank line", () => {
	const { render } = fixture(), sheet = render();
	const edit = sheet.rects.find((rect) => rect.id === "talk:edit")!, user = sheet.rects.find((rect) => rect.id === "talk:user")!, reply = sheet.rects.find((rect) => rect.id === "talk:reply")!;
	assert.match(stripTerminalSequences(sheet.lines[edit.y]), /\/Users\/example\/src\/main.ts/);
	for (const rect of sheet.rects) assert.equal(sheet.lines[rect.y + rect.h], "");
	assert.equal(reply.y, user.y + user.h + 1); assert.equal(edit.y, reply.y + reply.h + 1);
});

for (const key of ["work", "plan", "task:1", "learn"] as const) test(`${key} keeps a single uncoloured gap after every message, outside its hit area`, () => {
	const { c, render } = fixture();
	c.s.place = key === "task:1" ? "task" : key;
	const home = { ...work, key, place: c.s.place };
	const messages = [
		make("first", home, "Start the task", { who: "You", kind: "request" }),
		make("second", home, "Continue the task", { who: "You", kind: "request" }),
		make("reply", home, "A longer model reply that wraps across several rows in a narrow conversation pane.\nAnother paragraph."),
		make("follow-up", home, "Another model reply"),
		make("report", home, "", { report: { status: "implemented", summary: "**Done**", checks: "Tests passed", changes: [] } }),
	];
	c.shell.conversation.items.splice(0, c.shell.conversation.items.length, ...messages);
	for (const width of [35, 60, 127]) {
		const sheet = render(width, key);
		assert.equal(sheet.rects.length, messages.length);
		for (const [index, rect] of sheet.rects.entries()) {
			const gap = rect.y + rect.h;
			assert.equal(sheet.lines[gap], "", "the gap is outside the tinted message card");
			assert.ok(!sheet.rects.some((other) => gap >= other.y && gap < other.y + other.h), "the gap is not part of a message hit area");
			assert.equal(sheet.rects[index + 1]?.y ?? sheet.lines.length, gap + 1, "exactly one gap, including after the final message");
		}
		assert.ok(sheet.lines.every((line) => visibleWidth(line) <= width));
	}
});

test("Work paints one temporary last activity line, never one per declared file change or pending request", () => {
	for (const pending of [false, true]) {
		const { c, render } = fixture(), scope = { subject: "flow", task: "1" }, run = { open: true, home: work, scope };
		for (let i = 0; i < 6; i++) c.shell.conversation.items.push(make(`pending-write-${i}`, work, `Write pending-${i}.ts`, { kind: "tool", toolName: "write", toolState: "running" }));
		Object.assign(c.shell.runs, pending ? { pending: [run] } : { serving: run });
		c.shell.queue.push({ label: "Follow-up", home: work, run() {} });
		const before = c.shell.conversation.items.length;
		const first = render(), text = plain(first.lines);
		assert.doesNotMatch(text, /Write pending|Thinking|Building module/i);
		assert.equal((text.match(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g) ?? []).length, pending ? 0 : 1);
		if (!pending) {
			assert.match(stripTerminalSequences(first.lines.at(-1)!), /^ ⠋ Working…/);
			assert.match(stripTerminalSequences(first.lines.at(-2)!), /queued.*Follow-up/);
			c.s.frame++; assert.match(stripTerminalSequences(render().lines.at(-1)!), /^ ⠙ Working…/);
			run.open = false; assert.doesNotMatch(plain(render().lines), /Working…/);
		}
		assert.equal(c.shell.conversation.items.length, before, "painting activity never adds history");
	}
});

test("live read descriptions are sanitized and clipped to one physical line, then disappear", () => {
	const { c, render } = fixture(), scope = { subject: "flow", task: "1" }, log = c.shell.conversation;
	const run = { open: true, home: work, scope };
	Object.assign(c.shell.runs, { serving: run });
	log.toolStart({ type: "tool_execution_start", toolCallId: "active-read", toolName: "read", args: { path: `src/${"long-directory/".repeat(30)}file.ts\n\u001b[31munsafe\ttext` } }, work, scope);
	const before = log.items.length;
	for (const width of [8, 20, 38, 64, 130]) {
		const sheet = render(width), last = stripTerminalSequences(sheet.lines.at(-1)!);
		assert.match(last, /^ ⠋ /); if (width >= 20) assert.match(last, /^ ⠋ Reading /);
		assert.doesNotMatch(last, /[\t\r\n\u001b]/);
		assert.ok(visibleWidth(last) <= width); assert.ok(last.endsWith("..."));
		assert.equal((plain(sheet.lines).match(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g) ?? []).length, 1);
	}
	assert.equal(log.items.length, before);
	run.open = false; assert.doesNotMatch(plain(render().lines), /Reading|⠋/);
});

test("reports show implementation completion, checks, changed files and a copyable commit message", () => {
	for (const status of ["implemented", "blocked"] as const) {
		const { c, render } = fixture();
		c.shell.conversation.items.push(make("report", work, "flattened fallback", { report: { status, summary: "**Summary**\n\n- First change\n- Second change", checks: "`npm test` passed", changes: [{ path: "src/main.ts", why: "Fix the behaviour" }], ...(status === "implemented" ? { commitMessage: "fix: preserve handback\n\nKeep explicit user acceptance available." } : {}) } }));
		for (const width of [35, 60, 127]) {
			const sheet = render(width), text = plain(sheet.lines);
			assert.match(text, status === "implemented" ? /✓ Handed back/ : /! Blocked/);
			assert.match(text, status === "implemented" ? /Task implementation: complete/ : /Task implementation: incomplete/);
			if (status === "implemented") {
				const copied = [...sheet.copy.values()].join("\n");
				assert.match(text, /Commit message[\s\S]*fix: preserve handback/);
				assert.match(copied, /fix: preserve handback/);
				if (width >= 60) assert.match(copied, /Keep explicit user acceptance available\./);
			} else assert.doesNotMatch(text, /Commit message/);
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

test("Plan and task activity is a trailing row; Learn keeps its existing scoped status", () => {
	const { c, render } = fixture();
	for (const key of ["plan", "task:1"]) {
		c.s.place = key === "plan" ? "plan" : "task";
		Object.assign(c.shell, { entry: () => ({ id: "flow", kind: "plan", onPlan: true }) });
		Object.assign(c.shell.runs, { serving: { open: true, home: { ...plan, key }, purpose: "plan", scope: { subject: "flow", step: "approve" } } });
		assert.match(stripTerminalSequences(render(100, key).lines.at(-1)!), /^ ⠋ Building task…/);
		assert.doesNotMatch(plain(render(100, key === "plan" ? "task:1" : "plan").lines), /Building task/);
	}
	Object.assign(c.shell.runs, { serving: { open: true, home: { key: "learn" }, purpose: "guide" } });
	assert.match(plain(render(100, "learn").lines), /working/);
	assert.doesNotMatch(plain(render(100, "plan").lines), /working/);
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
		const before = sheet.rects.find((rect) => rect.id === "talk:before")!, after = sheet.rects.find((rect) => rect.id === "talk:after")!;
		assert.equal(anchor.y, before.y + before.h + 1, "notes do not double the preceding message gap");
		assert.equal(after.y, anchor.y + anchor.h + 1);
		assert.doesNotMatch([...sheet.copy.values()].join("\n"), /⏎ opens|▸|▾/);
		anchor.act!(); assert.equal(selected.at(-1), first.id);
		assert.ok(sheet.lines.every((line) => visibleWidth(line) <= width));
	}
});

test("Pair's P uses Pi's shorter middle bar without changing logo width", () => {
	assert.equal(LOGO[0].slice(0, 3), "█▀█"); assert.equal(LOGO[1].slice(0, 3), "█▀ ");
	assert.equal(visibleWidth(LOGO[0]), visibleWidth(LOGO[1]));
});
