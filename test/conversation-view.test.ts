import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { Conversation, type Said } from "../src/app/conversation.ts";
import { conversation, invalidateConversation } from "../src/view/conversation/conversation.ts";
import { ActivityRegion } from "../src/view/components/activity.ts";
import { CHAT_TEXT_INSET, Sheet } from "../src/view/components/sheet.ts";
import { painter } from "../src/view/theme/paint.ts";
import { paletteFor } from "../src/view/theme/palette.ts";
import { Queue, TALK, type Home } from "../src/app/requests/routing.ts";
import type { Ctx, Nav } from "../src/view/shell/state.ts";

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
		make("edit", work, "Edit /Users/example/src/main.ts", { kind: "tool", toolName: "edit", toolState: "success", input: { path: "src/main.ts", oldText: "const value = 1;", newText: "const value = 2;" }, output: "Successfully replaced text." }),
		make("write", work, "Write src/new.ts", { kind: "tool", toolName: "write", toolState: "success", input: { path: "src/new.ts", content: "export const answer = 42;\n" }, output: "Successfully wrote." }),
		make("refused", work, "Write failed.ts", { kind: "tool", toolName: "write", toolState: "error", input: { path: "failed.ts", content: "not saved" }, output: "Write refused" }),
		make("error", work, "Run false", { kind: "tool", toolName: "bash", toolState: "error", progress: "Command failed" }),
		make("pending", work, "Run build", { kind: "tool", toolName: "bash", toolState: "running", progress: "Building module 3" }),
		make("thinking", work, "Private reasoning detail", { kind: "thinking", toolState: "running" }));
	const visits: string[] = [];
	const c = { p: painter(theme, true), t: theme, s: { frame: 0, place: "work", workTask: true, task: "1", listing: {}, open: new Set(), sel: {} }, ctx: { cwd: "." }, shell: {
		subject: "flow", work: () => ({ history: [] }), settings: () => ({ driver: "model" }), entry: () => ({ id: "flow", kind: "work", onPlan: true }), selectedTask: () => ({ id: "1" }), page: (_cwd: string, key: string) => messages.page(key), conversation: messages, runs: { pending: [] }, queue: new Queue(),
	} } as unknown as Ctx;
	const nav = { go(place: string) { visits.push(place); }, toggle(id: string) { if (!c.s.open.delete(id)) c.s.open.add(id); } } as unknown as Nav;
	return { c, visits, render: (width = 127, key = "work") => conversation(c, nav, key, width) };
}
const plain = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");

test("Work keeps scoped words and file changes, not reads, commands or thinking", (t) => {
	t.after(() => initTheme("dark"));
	const { c, render } = fixture();
	c.shell.conversation.items.find((item) => item.id === "reply")!.text = "\n\nWork reply\n\nSecond paragraph\n\n";
	const sheet = render(60), text = plain(sheet.lines);
	assert.match(text, /Work request/); assert.match(text, /Work reply/); assert.match(text, /Edit/); assert.match(text, /Write/);
	for (const id of ["user", "reply"]) {
		const rect = sheet.rects.find((rect) => rect.id === `talk:${id}`)!;
		const rows = sheet.lines.slice(rect.y, rect.y + rect.h).map((line) => stripTerminalSequences(line).slice(CHAT_TEXT_INSET).trim());
		assert.notEqual(rows[1], "", "compact Work messages put their body directly below the speaker");
		assert.equal(rows.at(-1), "", "messages have bottom padding inside their background");
		assert.notEqual(rows.at(-2), "", "existing Markdown padding is not doubled");
		if (id === "reply") assert.deepEqual(rows.slice(1, -1), ["Work reply", "", "Second paragraph"], "internal paragraph spacing stays intact");
	}
	assert.doesNotMatch(text, /Ordinary Chat|Plan reply|secret|reasoning|Thinking|Run |Read /);
	for (const id of ["edit", "write"]) assert.equal(sheet.rects.find((rect) => rect.id === `talk:${id}`)?.h, 1);
	for (const id of ["ok", "error", "pending", "thinking", "refused"]) assert.equal(sheet.rects.find((rect) => rect.id === `talk:${id}`), undefined);
	const planSheet = render(60, "plan");
	assert.match(plain(planSheet.lines), /Plan reply/); assert.doesNotMatch(plain(planSheet.lines), /Work reply|Read|Run/);
	for (const appearance of ["dark", "light"]) {
		initTheme(appearance); c.t = theme; c.p = painter(theme, true);
		const palette = paletteFor(theme), mode = theme.getColorMode();
		for (const place of ["work", "learn", "plan"] as const) {
			c.s.place = place;
			const filled = render(60);
			for (const [id, colors] of [["user", palette.you], ["reply", palette.model]] as const) {
				const rect = filled.rects.find((rect) => rect.id === `talk:${id}`)!;
				const rows = filled.lines.slice(rect.y, rect.y + rect.h);
				assert.notEqual(colors.bg, colors.body, "the header and body have distinct colours");
				assert.ok(rows[0].includes(backgroundAnsi(colors.bg, mode)), `${appearance} ${place} ${id} has a filled header`);
				assert.ok(rows.slice(1).every((line) => line.includes(backgroundAnsi(colors.body, mode))), `${appearance} ${place} ${id} fills the body and padding`);
				assert.ok(rows.every((line) => line.startsWith(" ") && visibleWidth(line) === 60), "one unpainted cursor cell precedes each filled row, including padding");
				assert.ok(stripTerminalSequences(rows[0]).startsWith(`  ${id === "user" ? "You" : "Model"} `), "the speaker keeps its padding inside the tint");
			}
		}
	}
});

test("static message paint/copy is reused across activity frames, with material/theme/width invalidation and pruning", () => {
	const { c, render } = fixture(), reply = c.shell.conversation.items.find((item) => item.id === "reply")!;
	c.shell.conversation.items.splice(0, c.shell.conversation.items.length, reply);
	const paint = c.p; let surfaces = 0, paints = 0;
	const watched: Ctx["p"] = { ...paint, fg(...args) { paints++; return paint.fg(...args); }, surface(...args) { surfaces++; return paint.surface(...args); } };
	c.p = watched;
	const first = render(); assert.ok(paints > 0); assert.ok(surfaces > 0, "Work fills the message header and body"); paints = 0; surfaces = 0;
	for (let i = 0; i < 10; i++) { c.s.frame++; c.shell.conversation.items[0] = { ...reply }; const next = render(); assert.deepEqual(next.lines, first.lines); assert.deepEqual(next.copy, first.copy); }
	c.shell.conversation.items[0] = reply;
	assert.equal(paints, 0, "spinner ticks cannot repaint static history");
	assert.equal(surfaces, 0, "spinner ticks reuse the filled message surfaces");
	const change = (edit: () => void) => { paints = 0; edit(); const next = render(); assert.ok(paints > 0); return next; };
	assert.match(plain(change(() => { reply.text = "Updated literal | text"; }).lines), /Updated literal \| text/);
	assert.match(plain(change(() => { reply.delivery = "pending"; }).lines), /Pending delivery/);
	assert.match(plain(change(() => { reply.delivery = "failed"; }).lines), /Not delivered/);
	assert.doesNotMatch(plain(change(() => { reply.delivery = "received"; }).lines), /Pending delivery|Not delivered/);
	change(() => { reply.time += 60_000; }); change(() => { reply.who = "Pi"; reply.severity = "error"; });
	change(() => { reply.report = { status: "implemented", summary: "First summary", checks: "npm test", changes: [] }; });
	assert.match(plain(change(() => { reply.report!.summary = "Changed summary"; }).lines), /Changed summary/);
	paints = 0; render(60); assert.ok(paints > 0, "wrapping changes invalidate paint/copy");
	const base = c.t; const colors = { ...base.colors };
	c.t = new Proxy(base, { get(target, key) { return key === "colors" ? colors : Reflect.get(target, key); } });
	paints = 0; render(60); assert.ok(paints > 0, "live theme colors invalidate cached ANSI");
	const active = render(60); c.p = painter(c.t, false); const inactive = render(60);
	assert.notEqual(inactive.lines.join("\n"), active.lines.join("\n")); assert.deepEqual(inactive.copy, active.copy);
	c.p = watched; render();
	paints = 0; invalidateConversation(c.s); render(); assert.ok(paints > 0, "native invalidation clears paint");
	c.s.place = "plan"; surfaces = 0; render(); assert.ok(surfaces > 0, "Plan retains its existing message surfaces");
	c.s.place = "learn"; surfaces = 0; render(); assert.ok(surfaces > 0, "Learning restores the filled message in the compact layout");
	c.shell.conversation.items.splice(0); render(); c.shell.conversation.items.push(reply);
	paints = 0; render(); assert.ok(paints > 0, "leaving a conversation prunes its old cache");
});

test("file notes keep a cursor cell before the status and have no disclosure or inline contents", (t) => {
	t.after(() => initTheme("dark"));
	for (const appearance of ["dark", "light"]) {
		initTheme(appearance); const { c, render } = fixture();
		c.s.open.add("talk:edit"); c.s.open.add("talk:write"); // A bookmark made before disclosures were removed.
		for (const width of [12, 35, 60, 127]) {
			const sheet = render(width);
			for (const [id, icon, verb] of [["edit", "✓", "Edit"], ["write", "✓", "Write"]]) {
				const rect = sheet.rects.find((r) => r.id === `talk:${id}`)!;
				assert.equal(rect.h, 1); assert.equal(rect.act, undefined); assert.equal(rect.expand, undefined);
				const line = stripTerminalSequences(sheet.lines[rect.y]);
				assert.ok(line.startsWith(` ${icon} ${verb} `), line); assert.doesNotMatch(line, /[▸▾]/);
				assert.equal(sheet.copy.get(rect.y), line.slice(CHAT_TEXT_INSET), "copyable text stays under the painted filename, without the status glyph");
			}
			assert.ok(sheet.lines.every((line) => visibleWidth(line) <= width));
			assert.doesNotMatch(plain(sheet.lines), /const value|answer = 42|Write refused|Successfully replaced/);
		}
	}
});

test("copy rows remove painted controls, preserve literal pipes/indentation and follow sheet composition", () => {
	const { c, render } = fixture();
	c.shell.conversation.items.find((item) => item.id === "reply")!.text = "Literal | and │ and ▐ stay.\n\n```ts\n  const flags = a | b;\n```";
	c.s.open.add("talk:edit"); c.s.open.add("talk:write");
	for (const width of [35, 60, 127]) {
		const sheet = render(width), text = [...sheet.copy.values()].join("\n");
		assert.match(text, /Literal \| and │ and ▐ stay\./);
		assert.match(text, /^  const flags = a \| b;/m, "code indentation and real pipes remain");
		assert.match(text, /Edit \/Users\/example/); assert.match(text, /Write src\/new\.ts/);
		assert.doesNotMatch(text, /[✓✗]|const value|answer = 42|Write refused/);
		assert.doesNotMatch(text, /▸|▾|\x1b/);
		assert.ok(![...sheet.copy.values()].some((line) => line.startsWith("▐")), "no painted card rail");
		const outer = new Sheet(); outer.add(["UI heading", ""]); outer.lines.push(...sheet.lines); outer.take(sheet, 0, 2, width);
		for (const [row, line] of sheet.copy) assert.equal(outer.copy.get(row + 2), line);
		assert.equal(outer.copy.get(0), undefined, "UI headings are not copy text");
	}
});

test("Work leaves transient activity to the shared region, never the transcript or declared file changes", () => {
	for (const pending of [false, true]) {
		const { c, render } = fixture(), scope = { subject: "flow", task: "1" }, run = { open: true, home: work, scope };
		for (let i = 0; i < 6; i++) c.shell.conversation.items.push(make(`pending-write-${i}`, work, `Write pending-${i}.ts`, { kind: "tool", toolName: "write", toolState: "running" }));
		Object.assign(c.shell.runs, pending ? { pending: [run] } : { serving: run });
		c.shell.queue.push({ label: "Follow-up", home: work, run() {} });
		const before = c.shell.conversation.items.length;
		const first = render(), text = plain(first.lines);
		assert.doesNotMatch(text, /Write pending|Thinking|Building module/i);
		assert.doesNotMatch(text, /Working…|[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
		assert.match(text, /Queued.*Follow-up/);
		c.s.frame++; assert.doesNotMatch(plain(render().lines), /Working…|[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
		run.open = false; assert.doesNotMatch(plain(render().lines), /Working…/);
		assert.equal(c.shell.conversation.items.length, before, "painting activity never adds history");
	}
});

test("live read metadata is sanitized and kept out of transcript text and copy rows", () => {
	const { c, render } = fixture(), scope = { subject: "flow", task: "1" }, log = c.shell.conversation;
	const run = { open: true, home: work, scope };
	Object.assign(c.shell.runs, { serving: run });
	log.toolStart({ type: "tool_execution_start", toolCallId: "active-read", toolName: "read", args: { path: `src/${"long-directory/".repeat(30)}file.ts\n\u001b[31munsafe\ttext` } }, work, scope);
	const before = log.items.length;
	for (const width of [8, 20, 38, 64, 130]) {
		const sheet = render(width);
		assert.doesNotMatch(plain(sheet.lines), /Reading|long-directory|⠋/);
		assert.doesNotMatch([...sheet.copy.values()].join("\n"), /Reading|long-directory/);
		assert.ok(sheet.lines.every((line) => visibleWidth(line) <= width));
		const items = log.activities(work, scope); assert.equal(items.length, 1);
		const region = new ActivityRegion(), options = { theme: c.t, p: c.p, width, maxRows: 8, active: true, items };
		region.render({ ...options, now: 0 });
		const activity = region.render({ ...options, now: 200 });
		assert.ok(activity.length > 2 && activity.every((line) => visibleWidth(line) <= width));
		for (const line of activity) assert.doesNotMatch(stripTerminalSequences(line), /[\t\r\n\u001b]/);
	}
	assert.equal(log.items.length, before);
	run.open = false; assert.doesNotMatch(plain(render().lines), /Reading|⠋/);
});

test("handbacks order the assessment, review, Changed files pointer, honest checks and commit subject", () => {
	for (const status of ["implemented", "blocked"] as const) {
		const { c, render } = fixture();
		c.shell.conversation.items.push(make("report", work, "flattened fallback", { report: { status, summary: "**Requested change**\n\n- First change\n- Second change", checks: "`npm test` passed. Build failed: fixture error. Manual checks not run: no display.", changes: [
			{ path: "src/main.ts", why: "Fix the behaviour while keeping longer descriptions aligned underneath the file rather than the section heading." },
			{ path: "src/next.ts", why: "Preserve the next file's alignment." },
		], ...(status === "implemented" ? { commitMessage: "fix: preserve handback\n\nKeep explicit user acceptance available." } : {}) } }));
		for (const width of [20, 35, 60, 127]) {
			const sheet = render(width), text = plain(sheet.lines), rect = sheet.rects.find((item) => item.id === "talk:report")!;
			const rows = sheet.lines.slice(rect.y, rect.y + rect.h).map((line) => stripTerminalSequences(line).slice(CHAT_TEXT_INSET).trimEnd()), content = rows.join("\n");
			assert.match(text, status === "implemented" ? /✓ Handed back/ : /! Blocked/);
			assert.match(content.replace(/\s+/g, " "), status === "implemented" ? /I’ve finished the work on this task\. It’s ready for your review\./ : /I couldn’t finish this task\./);
			assert.doesNotMatch(text, /Task implementation|Awaiting your acceptance/);
			const inset = rows.find((line) => line.trim() === "Review")!.indexOf("Review");
			for (const label of ["Review", "Checks", ...(status === "implemented" ? ["Commit message"] : [])]) {
				const index = rows.findIndex((line) => line.trim() === label);
				assert.equal(rows[index].indexOf(label), inset, `${label} uses the same content column`);
				assert.equal(rows[index - 1], "", "one blank row separates sections");
				assert.notEqual(rows[index - 2], "", "Markdown must not double section gaps");
			}
			assert.doesNotMatch(content, /Changes\s*\n|src\/main.ts|src\/next.ts|longer descriptions/, "file details belong to the Changes panel, not the handback");
			assert.equal(c.shell.conversation.items.find((item) => item.id === "report")!.report!.changes.length, 2, "painting preserves file metadata for reviews");
			if (status === "implemented") {
				const copied = [...sheet.copy.values()].join("\n");
				assert.match(content, /Commit message[\s\S]*fix:/);
				if (width >= 35) assert.match(copied, /fix: preserve handback/);
				assert.doesNotMatch(copied, /Keep explicit user acceptance available\./);
				assert.equal(c.shell.conversation.items.find((item) => item.id === "report")!.report!.commitMessage, "fix: preserve handback\n\nKeep explicit user acceptance available.", "the full suggested commit stays saved");
				const commit = rows.findIndex((line) => line.trim() === "Commit message");
				assert.equal(rows.slice(commit + 1).filter((line) => line.trim()).join(" ").replace(/\s+/g, " ").trim(), "fix: preserve handback", "the entire subject is visible, wrapping when necessary");
			} else assert.doesNotMatch(text, /Commit message/);
			assert.match(text, /Requested\s+change/); assert.match(text, /Checks\s*\n/); assert.match(text, /npm test/);
			assert.match(content.replace(/\s+/g, " "), /Build failed: fixture error\. Manual checks not run: no display\./);
			assert.ok(content.indexOf("Review") < content.indexOf("Changed files →") && content.indexOf("Changed files →") < content.indexOf("Checks"));
			assert.doesNotMatch(text, /flattened fallback|\*\*Requested change\*\*|`npm test`/);
			assert.ok(sheet.lines.every((line) => visibleWidth(line) <= width));
		}
	}
});

test("long handback commit subjects wrap without truncation in displayed and copied rows", () => {
	const { c, render } = fixture(), subject = `fix: preserve the complete handback for 東京 and ${"longidentifier".repeat(8)} end`;
	const commitMessage = `${subject}\n\nThe stored body remains unchanged.`;
	c.shell.conversation.items.push(make("long-report", work, "fallback", { report: { status: "implemented", summary: "Done.", checks: "Passed.", changes: [], commitMessage } }));
	for (const width of [12, 20, 35, 60, 127]) {
		const sheet = render(width), rect = sheet.rects.find((item) => item.id === "talk:long-report")!;
		const rows = sheet.lines.slice(rect.y, rect.y + rect.h).map((line) => stripTerminalSequences(line).slice(CHAT_TEXT_INSET).trim());
		const heading = rows.findIndex((row) => row.startsWith("Commit")); assert.ok(heading >= 0);
		const commitRows = rows.slice(heading + 1).filter(Boolean);
		assert.ok(commitRows.length > 1, `the long subject wraps at width ${width}`);
		assert.equal(commitRows.join("").replace(/\s/g, ""), subject.replace(/\s/g, ""), `every subject character survives at width ${width}`);
		assert.doesNotMatch(commitRows.join(""), /…/);
		const copied = commitRows.map((_, i) => (sheet.copy.get(rect.y + heading + 1 + i) ?? "").trim()).join("").replace(/\s/g, "");
		assert.equal(copied, subject.replace(/\s/g, ""), "copy rows contain the whole subject too");
		assert.ok(sheet.lines.every((line) => visibleWidth(line) <= width));
	}
	assert.equal(c.shell.conversation.items.find((item) => item.id === "long-report")!.report!.commitMessage, commitMessage);
});

test("a request's cards show once in its conversation, as one box that opens them", () => {
	const { c } = fixture(), opened: string[] = [];
	const first = { id: "first", kind: "explain", task: "1", group: 2, prompt: "Guide me", text: "Latest body", path: "a.ts", start_line: 1, end_line: 1, code: { path: "a.ts", start_line: 1, end_line: 1, text: "original code" } };
	const second = { ...first, id: "second", kind: "guidance", text: "Second body", start_line: 3, end_line: 3 };
	const history = [{ kind: "card", workCard: first.id, time: 1 }, { kind: "card", workCard: second.id, time: 2 }];
	Object.assign(c.shell, { subject: "plan:flow", selection: "1", entry: () => ({ onPlan: true }), work: () => ({ cards: { second, first }, history }), readCards: () => new Set(["first"]),
		page: () => [make("before", work, "Before the note"), make("anchor", work, "", { workCard: first.id }), make("again", work, "", { workCard: second.id }), make("after", work, "After the note")] });
	// The box opens the Cards reader on the request's first card, in whichever interval holds it.
	const nav = { cards: (group: string | undefined, card?: string) => opened.push(card ?? group ?? "") } as unknown as Nav;
	for (const width of [35, 60, 127]) {
		const sheet = conversation(c, nav, "work", width), text = plain(sheet.lines), boxes = sheet.rects.filter((rect) => rect.id.startsWith("card-call:"));
		assert.equal(boxes.length, 1, "one box per request, however many cards it left");
		assert.ok(sheet.lines.slice(boxes[0].y, boxes[0].y + boxes[0].h).every(line => line.startsWith(" ") && visibleWidth(line) === width), "the cursor stays outside the cards' fill too");
		assert.match(text, /2 cards · 1 of 2 done/); assert.doesNotMatch(text, /Latest body|original code|Second body/);
		const before = sheet.rects.find((rect) => rect.id === "talk:before")!, after = sheet.rects.find((rect) => rect.id === "talk:after")!;
		assert.equal(boxes[0].y, before.y + before.h + 1, "the box does not double the preceding message gap");
		assert.equal(after.y, boxes[0].y + boxes[0].h + 1);
		boxes[0].act!(); assert.equal(opened.at(-1), "first");
		assert.ok(sheet.lines.every((line) => visibleWidth(line) <= width));
	}
});
