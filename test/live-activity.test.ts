/** Shared main-lane activity and pinned Now status; Pi's native loader remains independent. */
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backgroundAnsi, foregroundAnsi, rgbColor, stripTerminalSequences, visibleWidth, type ScrollView } from "@earendil-works/pi-tui";
import { Conversation } from "../src/app/conversation.ts";
import type { Scope } from "../src/app/requests/run.ts";
import { liveActivity } from "../src/view/conversation/activity.ts";
import { TALK, type Home } from "../src/app/requests/routing.ts";
import type { Ctx } from "../src/view/shell/state.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { ActivityRegion, warningLine } from "../src/view/components/activity.ts";
import { painter } from "../src/view/theme/paint.ts";
import { paletteFor } from "../src/view/theme/palette.ts";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";

const foreground = (row: string) => row.replace(/\x1b\[(?:48;(?:2;\d+;\d+;\d+|5;\d+)|49)m/g, "");
// Count only the rows between Activity's rules in its own lane.
function activityBodyRows(lines: string[]): number {
	const top = lines.findIndex((line) => line.includes("╌╌ Activity "));
	if (top < 0) return -1;
	const x = lines[top].indexOf("╌╌ Activity ");
	return lines.slice(top + 1).findIndex((line) => line.startsWith("╌╌╌", x));
}
const work: Home = { key: "work", place: "work", label: "Work" };
const assistant = (content: any[]) => ({ role: "assistant", content, timestamp: 1 }) as any;
const start = (id: string, toolName: string, args: Record<string, unknown> = {}) => ({ type: "tool_execution_start" as const, toolCallId: id, toolName, args });
const end = (id: string, isError = false) => ({ type: "tool_execution_end" as const, toolCallId: id, toolName: "read", result: { content: [{ type: "text" as const, text: "Private output" }], details: {} }, isError });
const waiting = () => {
	let entered!: () => void, release!: () => void;
	const ready = new Promise<void>((resolve) => { entered = resolve; }), done = new Promise<void>((resolve) => { release = resolve; });
	return { ready, release, gate: async () => { entered(); await done; } };
};

test("public preparation joins the feed without displacing the tool that is actually executing", () => {
	const log = new Conversation(); log.route(work); log.end({ role: "user", content: "Go", timestamp: 0 });
	log.end(assistant([call("first", "read", { path: "a.ts" }), call("later", "bash", { command: "npm test" })]));
	assert.equal(log.activity(work), undefined, "generation is not execution");
	assert.deepEqual(log.activities(work).map((item) => item.text), ["Working…", "read a.ts", "bash npm test"]);
	assert.equal(log.activities(work).filter((item) => item.kind === "tool").length, 2);
	log.toolStart(start("first", "read", { path: "a.ts" })); assert.equal(log.activity(work)?.text, "read a.ts");
	assert.equal(log.activities(work).filter((item) => item.id === "first").length, 1, "generation and execution update one tool entry");
	log.toolUpdate({ ...start("first", "read"), type: "tool_execution_update", partialResult: end("first").result });
	assert.equal(log.activity(work)?.text, "read a.ts", "never echo output into the dock");
	log.toolStart(start("later", "bash", { command: "npm test" })); assert.equal(log.activity(work)?.text, "bash npm test");
	log.toolEnd(end("later", true)); assert.equal(log.activity(work)?.text, "read a.ts", "resume an earlier still-running parallel call");
	log.toolEnd(end("first")); assert.equal(log.activity(work), undefined);
	assert.deepEqual(log.page("work").map((item) => item.interruption ? "notice" : item.who), ["You"], "activities are not transcript entries, and a failed command is the model's to handle");
	assert.deepEqual(log.activities(work).filter((item) => item.kind === "tool").map(({ text, state }) => ({ text, state })), [{ text: "read a.ts", state: "success" }, { text: "bash npm test", state: "error" }]);
	assert.doesNotMatch(JSON.stringify(log.activities(work)), /Private output/);
	for (let i = 0; i < 30; i++) { log.toolStart(start(`bounded-${i}`, "read", { path: `${i}.ts` })); log.toolEnd(end(`bounded-${i}`)); }
	assert.equal(log.activities(work).length, 24); assert.equal(log.activities(work)[0].text, "read 18.ts");
	assert.equal(log.activities(work).at(-1)?.text, "Working…", "returning to the model is a new chronological entry");
	for (const name of ["edit", "write"]) {
		const id = `failed-${name}`;
		log.toolStart(start(id, name, { path: "a.ts" })); log.toolEnd(end(id, true));
		assert.ok(!log.page("work").some((item) => item.id === id), "failed edits and writes are not saved-file notes");
	}
});

test("working, generic thinking, concise public replies and preparation push the same transient feed", () => {
	const log = new Conversation(); log.route(work); log.end({ role: "user", content: "Go", timestamp: 0 });
	log.update(assistant(Array.from({ length: 6 }, () => ({ type: "thinking", thinking: "Private reasoning" }))));
	assert.equal(log.activity(work)?.text, "Thinking…"); assert.equal(log.page("work").length, 1);
	log.update(assistant([{ type: "text", text: "Public" }])); assert.equal(log.activity(work)?.text, "Replying…");
	log.update(assistant([{ type: "text", text: "Public reply" }])); assert.equal(log.activities(work).filter((item) => item.kind === "message").length, 1, "streamed text updates its existing entry");
	log.update(assistant([call("save", "pair_plan_write", { op: "task" })])); assert.equal(log.activity(work)!.text, "Updating plan…");
	log.update(assistant([call("cards", "pair_lesson", { action: "teach" })])); assert.equal(log.activity(work)!.text, "Adding teaching Steps…");
	log.update(assistant([call("file", "write", { path: "a.ts" })])); assert.equal(log.activity(work)!.text, "write a.ts");
	log.end(assistant([])); assert.equal(log.activity(work), undefined);
	assert.equal(log.items.length, 1);
	assert.deepEqual(log.activities(work).map((item) => item.text), ["Working…", "Thinking…", "Public reply", "Updating plan…", "Adding teaching Steps…", "write a.ts"]);
	assert.doesNotMatch(JSON.stringify(log.activities(work)), /Private reasoning/);
	const root = "/project/cardano-db-sync", path = `${root}/cardano-db-sync/src/Cardano/DbSync/Database.hs`;
	log.toolStart(start("lines", "read", { path, offset: 103, limit: 44 }), work);
	assert.equal(log.activities(work, undefined, root).at(-1)?.text, "read /src/Cardano/DbSync/Database.hs:103-146");
	assert.equal(log.activity(work, undefined, root)?.text, "read /src/Cardano/DbSync/Database.hs:103-146");
	log.toolStart(start("outside", "read", { path: "/outside/Database.hs", offset: 8, limit: 1 }), work);
	assert.equal(log.activities(work, undefined, root).at(-1)?.text, "read /outside/Database.hs:8", "outside paths must not look project-relative");
	log.toolStart(start("neighbor", "read", { path: "/project/cardano-db-sync-old/Database.hs" }), work);
	assert.equal(log.activity(work, undefined, root)?.text, "read /project/cardano-db-sync-old/Database.hs", "a string-prefix neighbor is not in the project");
	log.toolStart(start("search", "grep", { pattern: "MANAGE|TALK", path: "src/view/shell/view.ts", limit: 10 }), work);
	assert.equal(log.activity(work)?.text, "grep /MANAGE|TALK/ in src/view/shell/view.ts limit 10");
	log.end(assistant([{ type: "text", text: "An explanation before the question." }]));
	assert.equal(log.hasExplanation(work), true);
	log.end({ role: "user", content: "A fresh turn", timestamp: 5 });
	assert.equal(log.hasExplanation(work), false, "old explanations do not block a new question-first dialog");
});

test("activity is owned by the original home and exact request scope; settle/restore clear it", () => {
	const log = new Conversation(), scope: Scope = { subject: "flow", task: "1" };
	log.scope = scope; log.toolStart(start("read", "read", { path: "a.ts" }), work, scope);
	log.route(TALK); log.end({ role: "user", content: "Elsewhere", timestamp: 2 });
	assert.equal(log.activity(work, scope)?.text, "read a.ts");
	assert.equal(log.activity(TALK, scope), undefined); assert.equal(log.activity(work, { ...scope }), undefined);
	assert.equal(log.activities(work, scope).length, 1); assert.deepEqual(log.activities(work, { ...scope }), []);
	log.settle(); assert.equal(log.activity(work, scope), undefined); assert.deepEqual(log.activities(work, scope), []);
	log.toolUpdate({ ...start("read", "read"), type: "tool_execution_update", partialResult: end("read").result });
	assert.equal(log.activity(work, scope), undefined);
	log.toolStart(start("new", "read"), work, scope); log.restore([]); assert.equal(log.activity(work, scope), undefined); assert.deepEqual(log.activities(work, scope), []);
	const route = { ...work, key: "route" }, routeScope = { ...scope, contextId: "goal-context", route: true as const };
	log.scope = routeScope; log.route(work, routeScope); log.end({ role: "user", content: "First learning prompt", timestamp: 3 });
	log.end(assistant([{ type: "text", text: "An explanation before moving to learning setup." }, call("probe", "pair_ask", {})]));
	log.toolStart(start("probe", "pair_ask"), route, routeScope);
	assert.equal(log.hasExplanation(route, routeScope), true, "the same request's explanation still counts after its home is captured");
	assert.equal(log.hasExplanation(route, { ...routeScope }), false, "display matching does not merge different requests");
	assert.equal(log.activities(route, routeScope).at(-1)?.text, "Asking questions…", "the live captured owner replaces provisional call provenance");
	assert.deepEqual(log.activities(work, routeScope), []);
	log.toolEnd(end("probe", true));
	assert.equal(log.failure(["route"], { ...routeScope })?.text, "Asking questions…");
	assert.doesNotMatch(JSON.stringify(log.failure(["route"], routeScope)), /Private output/);
	for (const changed of [{ subject: "elsewhere" }, { contextId: "other-context" }, { task: "2" }]) assert.equal(log.failure(["route"], { ...routeScope, ...changed }), undefined);
	assert.equal(log.failure(["work"], routeScope), undefined, "a route failure cannot leak into a task lane");
	log.route(TALK); assert.ok(log.failure(["route"], routeScope), "routing elsewhere does not acknowledge the warning");
	log.inspectFailure("probe", routeScope)!.dismiss(); assert.equal(log.failure(["route"], routeScope), undefined, "only explicit dismissal acknowledges the warning");
	assert.equal(log.inspectFailure("probe", routeScope), undefined, "a remaining feed entry cannot reopen an acknowledged warning");
	log.toolEnd(end("probe", true));
	log.end({ role: "toolResult", toolCallId: "probe", toolName: "pair_ask", content: [{ type: "text", text: "Private output" }], isError: true, timestamp: 4 });
	assert.equal(log.failure(["route"], routeScope), undefined, "duplicate tool/message notifications cannot revive a dismissed warning");
	log.toolStart(start("fresh-failure", "pair_ask"), route, routeScope); log.toolEnd(end("fresh-failure", true));
	assert.ok(log.failure(["route"], routeScope), "a new failure can still warn after acknowledgement");
	log.route(route, { ...routeScope }); assert.equal(log.failure(["route"], routeScope)?.id, "fresh-failure", "a fresh request does not acknowledge an earlier warning");
	log.toolStart(start("late", "pair_ask"), route, routeScope); log.scope = { ...routeScope }; log.toolEnd(end("late", true));
	assert.equal(log.failure(["route"], log.scope)?.id, "fresh-failure", "late notifications cannot replace the warning");
	log.scope = routeScope; log.toolStart(start("another", "pair_ask"), route, routeScope); log.toolEnd(end("another", true));
	assert.equal(log.inspectFailure("another", { ...routeScope }), undefined, "inspection requires the exact captured request");
	const inspection = log.inspectFailure("another", routeScope)!;
	assert.equal(inspection.text, "Private output");
	log.toolStart(start("unfinished", "pair_ask"), route, routeScope); log.settle();
	assert.equal(log.failure(["route"], routeScope), undefined, "settlement clears a handled tool error with the feed");
	inspection.dismiss(); inspection.dismiss();
	assert.equal(log.failure(["route"], routeScope), undefined, "dismissing the latest failure never reveals an older error");
	assert.equal(log.inspectFailure("fresh-failure", routeScope), undefined, "a newer error replaces the previous warning, not a hidden queue");
	log.toolEnd(end("another", true)); log.toolEnd(end("unfinished", true));
	assert.equal(log.failure(["route"], routeScope), undefined, "late results after stopping cannot restore warnings");
	log.end({ ...assistant([{ type: "text", text: "Technical failure text" }]), stopReason: "error", errorMessage: "Provider stopped the request" }, "fatal", routeScope);
	log.settle(); assert.equal(log.failure(["route"], routeScope)?.id, "fatal:error", "an error that stops the request remains viewable");
	assert.equal(log.inspectFailure("fatal:error", routeScope)?.text, "Provider stopped the request");
	assert.doesNotMatch(JSON.stringify(log.page("route")), /Provider stopped|Technical failure/);
	log.end(assistant([{ type: "text", text: "Recovered after a retry" }])); log.settle();
	assert.equal(log.failure(["route"], routeScope), undefined, "a recovered provider error clears too");
	log.toolStart(start("restored", "pair_ask"), route, routeScope); log.toolEnd(end("restored", true)); log.restore([]);
	assert.equal(log.failure(["route"], routeScope), undefined, "restoration never revives an execution warning");
});

test("the latest-only error row is scoped, without deleting errors from the ordinary feed", () => {
	const log = new Conversation(), first: Scope = { subject: "flow", task: "1" }, sibling: Scope = { subject: "flow", task: "2" };
	const fail = (id: string, scope: Scope) => { log.scope = scope; log.toolStart(start(id, "read", { path: `${id}.txt` }), work, scope); log.toolEnd(end(id, true)); };
	fail("older", first); const previous = log.inspectFailure("older", first)!;
	fail("sibling", sibling); fail("latest", first);
	assert.equal(log.failure(["work"], first)?.id, "latest");
	assert.equal(log.failure(["work"], sibling)?.id, "sibling", "another task retains its own warning");
	assert.equal(log.inspectFailure("older", first), undefined, "the superseded error is not queued");
	assert.deepEqual(log.activities(work, first).filter((item) => item.state === "error").map((item) => item.id), ["older", "latest"], "both errors still flow through Activity normally");
	previous.dismiss(); assert.equal(log.failure(["work"], first)?.id, "latest", "an already-open older reader cannot dismiss the newer error");
	log.inspectFailure("latest", first)!.dismiss();
	assert.equal(log.failure(["work"], first), undefined, "dismissing never uncovers an older warning");
	assert.equal(log.failure(["work"], sibling)?.id, "sibling");
});

test("scrolled-out activity cannot return after a question, resize or late update", () => {
	const region = new ActivityRegion(), p = painter(theme, true);
	const items = Array.from({ length: 12 }, (_, i) => ({ id: `event-${i}`, text: `Activity event ${i}`, state: "success" as const }));
	const show = (now: number, active = true, maxRows = 8, next = items) => region.render({ theme, p, width: 64, maxRows, active, items: next, now }).map(stripTerminalSequences).join("\n");
	show(0);
	for (let i = 1; i <= items.length; i++) show(i * 140);
	const tail = show(2200);
	assert.equal(tail.split("\n").length, 8, "six feed rows plus borders");
	assert.match(tail, /Activity event 6[\s\S]*Activity event 11/);
	assert.doesNotMatch(tail, /Activity event [0-5](?:\s|$)/);
	show(2300, false, 8, []); show(2420, false, 8, []);
	for (const now of [2500, 2640, 2780, 3000]) {
		const resumed = show(now);
		assert.doesNotMatch(resumed, /Activity event [0-5](?:\s|$)/, "resuming consumes no previously shown events again");
		if (now > 2500) assert.match(resumed, /Activity event 11/);
	}
	show(3100, true, 3); show(3500, true, 3);
	const updated = items.map((item, i) => i === 0 ? { ...item, text: "Retired event updated" } : item);
	for (const now of [3600, 4000, 5000]) {
		const resized = show(now, true, 12, updated);
		assert.doesNotMatch(resized, /Retired event|Activity event (?:[0-9]|10)(?:\s|$)/, "extra room never resurrects discarded feed messages");
		assert.match(resized, /Activity event 11/);
	}
	assert.equal(region.animating(6000), false, "retired events leave no replay queue");
});

function fixture() {
	const log = new Conversation(), scope: Scope = { subject: "flow", workId: "flow", planId: "plan", contextId: "first", task: "1" };
	const run = { home: { ...work }, scope, open: true, purpose: "work", controller: new AbortController() };
	const c = { s: { place: "work", workTask: true, task: "1" }, ctx: { cwd: "." }, shell: {
		subject: "flow", conversation: log, work: () => ({ selection: "1", origin: { contextId: "first" } }), selectedTask: () => ({ id: "1" }), entry: () => ({ id: "flow", kind: "work", planId: "plan", onPlan: true }), runs: { serving: run, pending: [] },
	} } as unknown as Ctx;
	log.scope = scope; log.toolStart(start("unsafe", "bash", { command: "echo\n\u001b[31mhello\u001b[0m\tthere" }), work, scope);
	return { c, log, run };
}

test("conversation activity is sanitized and scoped to the visible work task in either mode, never a listing or pending run", () => {
	const { c, run } = fixture();
	const region = new ActivityRegion(), p = painter(theme, true), items = [{ id: "unsafe", text: "Running echo\n\u001b[31mhello\u001b[0m\tthere\nnot a third row" }];
	const render = (now: number, active = true, next = items, width = 32, maxRows = 8) => region.render({ theme, p, width, maxRows, active, items: next, now });
	assert.equal(render(0).length, 1); assert.equal(region.animating(50), true);
	const open = render(120).map(stripTerminalSequences); assert.equal(open.length, 8);
	assert.match(open.join("\n"), /Running echo[\s\S]*\n   hello  there/); assert.doesNotMatch(open.join("\n"), /third row|[\t\x1b]|[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
	// A wrapped activity is one visual message, including while the oldest message fades.
	for (const state of ["running", "success", "cancelled", "error"] as const) {
		const grouped = new ActivityRegion(), messages = Array.from({ length: 4 }, (_, i) => ({ id: `group-${i}`, text: `message-${i}\ncontinuation-${i}`, state }));
		const show = (now: number) => grouped.render({ theme, p, width: 38, maxRows: 8, active: true, items: messages, now });
		show(0);
		for (const now of [120, 140, 280, 420, 480, 800, 6000]) {
			const rows = show(now);
			let pairs = 0;
			for (let i = 0; i < messages.length; i++) {
				const first = rows.find((row) => stripTerminalSequences(row).trim() === `message-${i}`);
				const second = rows.find((row) => stripTerminalSequences(row).trim().startsWith(`continuation-${i}`));
				if (!first || !second) continue;
				assert.deepEqual(first.match(/\x1b\[[\d;]*m/g), second.match(/\x1b\[[\d;]*m/g), `${state} message rows share colour and opacity at ${now} ms`);
				assert.ok(stripTerminalSequences(second).startsWith("   "), "the shared style keeps hanging indentation"); pairs++;
			}
			if (now === 120 || now === 6000) assert.ok(pairs > 0, "the compact settled feed includes a visible two-row message");
		}
	}
	const many = Array.from({ length: 20 }, (_, i) => ({ id: String(i), text: `Reading file-${i}.ts\nsecond row\nclipped row` }));
	assert.equal(render(1000, true, many).length, 8); assert.equal(region.animating(1100), true);
	assert.doesNotMatch(render(1100, true, many).map(stripTerminalSequences).join("\n"), /file-1.ts|file-19.ts/, "a burst does not replace the whole feed in one frame");
	for (let i = 1; i < many.length; i++) render(1000 + i * 140, true, many);
	const tail = render(4000, true, many).map(stripTerminalSequences).join("\n");
	assert.match(tail, /file-19.ts/); assert.doesNotMatch(tail, /clipped row|file-0.ts/);
	assert.equal(render(4100, false).length, 8); assert.deepEqual(render(4220, false), []);
	const fading = new ActivityRegion(), failed = [{ id: "timed", text: "read timed.txt", state: "error" as const }];
	const fade = (now: number) => fading.render({ theme, p, width: 64, maxRows: 8, active: true, items: failed, warning: "read timed.txt failed", now });
	const feedRow = (rows: string[]) => rows.find((row) => stripTerminalSequences(row).trim() === "read timed.txt · failed");
	fade(0); const held = fade(5000), dimmed = fade(6000);
	assert.ok(feedRow(held)); assert.equal(feedRow(dimmed), feedRow(held), "the feed error has no timed colour fade");
	const pinnedError = dimmed[fading.warningRow], mode = theme.getColorMode();
	assert.match(stripTerminalSequences(pinnedError), /^!!  read timed\.txt failed\s+View $/, "the warning keeps its reader action on the right");
	const mark = p.errorMark("!! "), markerInk = pinnedError.slice(0, pinnedError.indexOf("!!")), tab = p.errorView(" View ", 1);
	const messageInk = pinnedError.slice(mark.length, pinnedError.indexOf(tab));
	assert.ok(markerInk.includes(foregroundAnsi(paletteFor(theme).danger, mode)));
	assert.ok(markerInk.includes(backgroundAnsi(paletteFor(theme).button, mode)), "the red attention mark shares View's neutral background");
	assert.ok(pinnedError.endsWith(tab), "View uses a trailing neutral tab with a red mnemonic");
	assert.ok(!mark.includes(backgroundAnsi(paletteFor(theme).danger, mode)) && !tab.includes(backgroundAnsi(paletteFor(theme).danger, mode)), "only the message has a red background");
	assert.ok(messageInk.includes(foregroundAnsi(rgbColor(255, 255, 255), mode))); assert.ok(messageInk.includes(backgroundAnsi(paletteFor(theme).danger, mode)));
	for (const width of [12, 38, 130]) for (const key of ["v", "e", "!"]) {
		const label = key === "!" ? " ! View " : " View ", reader = p.errorView(label, label.toLowerCase().indexOf(key));
		const clipped = warningLine(p, width, `read ${"nested/".repeat(24)}modal.ts:180-279 failed`, key);
		assert.equal(visibleWidth(clipped), width); assert.ok(stripTerminalSequences(clipped).endsWith(`…${label}`));
		assert.ok(clipped.endsWith(reader), "truncation leaves the reader's shortcut at the right edge");
		const beforeEllipsis = clipped.slice(mark.length, clipped.indexOf("…"));
		assert.ok(beforeEllipsis.includes(foregroundAnsi(rgbColor(255, 255, 255), mode)));
		assert.ok(beforeEllipsis.includes(backgroundAnsi(paletteFor(theme).danger, mode)));
		assert.doesNotMatch(beforeEllipsis, /\x1b\[(?:0|39|49)m/, "the ellipsis keeps the message's white text and red background");
	}
	for (const now of [7000, 9000, 120000]) {
		const retained = fade(now);
		assert.equal(retained.length, held.length);
		assert.equal(retained[fading.warningRow], held[fading.warningRow], "the warning never fades or loses its reader target");
	}
	const later = [...failed, ...Array.from({ length: 8 }, (_, i) => ({ id: `later-${i}`, text: `read later-${i}.txt`, state: "success" as const }))];
	for (let i = 0; i < later.length; i++) fading.render({ theme, p, width: 64, maxRows: 8, active: true, items: later, now: 9200 + i * 140 });
	assert.doesNotMatch(fading.render({ theme, p, width: 64, maxRows: 8, active: true, items: later, now: 11000 }).map(stripTerminalSequences).join("\n"), /timed.txt/, "failed entries scroll away like any other feed event");
	for (const width of [1, 12, 38, 130]) for (const maxRows of [0, 1, 2, 8]) {
		assert.deepEqual(render(5000, false, items, width, maxRows), [], "no idle dotted rules without Next guidance");
	}
	for (const maxRows of [0, 1, 2, 3, 4, 6, 8, 40]) {
		const arriving = new ActivityRegion(), warning = "read timed.txt failed";
		arriving.render({ theme, p, width: 64, maxRows, active: true, items: failed, now: 0 });
		const before = arriving.render({ theme, p, width: 64, maxRows, active: true, items: failed, now: 120 });
		for (const now of [140, 160, 200, 260, 5140, 6140, 7139, 7140, 7160, 7260]) {
			const rows = arriving.render({ theme, p, width: 64, maxRows, active: true, items: failed, warning, now });
			assert.equal(rows.length, before.length, `retaining the warning keeps Activity height at ${maxRows} rows, ${now} ms`);
			if (arriving.warningRow >= 0) assert.match(stripTerminalSequences(rows[arriving.warningRow]), /^!!  read timed\.txt failed\s+View $/, "warning hit geometry stays on its displayed row");
		}
	}
	const pinned = new ActivityRegion(), status = { title: "Next", text: "Send a prompt." };
	const withStatus = (now: number, active: boolean) => pinned.render({ theme, p, width: 38, maxRows: 8, active, items: many, status, now }).map(stripTerminalSequences);
	assert.equal(withStatus(0, false).length, 3); assert.match(withStatus(0, false).join("\n"), /Next[\s\S]*Send a prompt\.[\s\S]*╌/);
	assert.match(withStatus(100, true).join("\n"), /Activity[\s\S]*Send a prompt\./, "live Activity retains its heading and never clips pinned guidance");
	assert.equal(withStatus(220, true).length, 8, "five feed rows fit beside the pinned status and borders");
	assert.match(withStatus(240, false).join("\n"), /Send a prompt\./);
	const closed = withStatus(360, false); assert.equal(closed.length, 3); assert.match(closed.join("\n"), /Next[\s\S]*Send a prompt\./); assert.doesNotMatch(closed.join("\n"), /Reading/);
	for (const width of [1, 12, 38, 130]) for (const maxRows of [0, 1, 2, 3, 8]) {
		const warned = new ActivityRegion(), warning = "Asking questions failed";
		const show = (now: number, active: boolean) => warned.render({ theme, p, width, maxRows, active, items: many, status, warning, now });
		show(0, true); show(120, true); show(240, false);
		const idle = show(360, false); assert.ok(idle.length <= maxRows); assert.ok(idle.every((row) => visibleWidth(row) === width));
		if (maxRows) assert.match(stripTerminalSequences(idle[warned.warningRow]), /^(?:!!|v)/, "even a single cell keeps the error shortcut");
		else assert.equal(warned.warningRow, -1);
		if (width >= 38 && maxRows === 8) assert.match(stripTerminalSequences(idle[warned.layout.status]), /Send a prompt\./, "Next hit geometry accounts for pinned warning");
		assert.deepEqual(warned.render({ theme, p, width, maxRows, active: false, items: [], now: 480 }), []);
		assert.deepEqual(warned.layout, { status: -1, details: -1, detailRows: 0 }, "hidden Activity leaves no hit geometry");
	}
	const hints = ["Try a fresh session.", "If it differs, ask here.", "Otherwise, finish the work."];
	for (const width of [12, 38, 130]) for (const maxRows of [1, 3, 6, 8]) {
		const rows = new ActivityRegion().render({ theme, p, width, maxRows, active: false, items: [], status: { ...status, nextSteps: hints }, now: 0 });
		assert.ok(rows.length <= maxRows); assert.ok(rows.every((row) => visibleWidth(row) === width));
		const text = rows.map(stripTerminalSequences).join("\n"); assert.doesNotMatch(text, /Now:|Paused/);
		if (width >= 38 && maxRows >= 6) for (const hint of hints) assert.ok(text.includes(hint), text);
	}
	assert.equal(liveActivity(c), "bash echo hello there");
	c.s.place = "learn"; assert.equal(liveActivity(c), "bash echo hello there", "the task page in Learning shows the same activity");
	for (const place of ["home", "talk", "plan", "task"] as const) { c.s.place = place; assert.equal(liveActivity(c), undefined); }
	c.s.place = "work"; c.s.workTask = undefined; assert.equal(liveActivity(c), "bash echo hello there", "the overview shares its current task's Activity");
	c.s.workTask = true; run.open = false; assert.equal(liveActivity(c), undefined);
	run.open = true; run.scope.task = "2"; assert.equal(liveActivity(c), undefined);
	run.scope.task = "1"; run.scope.workId = "other"; assert.equal(liveActivity(c), undefined);
	run.scope.workId = "flow"; run.scope.contextId = "second"; assert.equal(liveActivity(c), undefined);
	run.scope.contextId = "first"; run.scope.subject = "other"; assert.equal(liveActivity(c), undefined);
	c.shell.runs.pending = [run as any]; c.shell.runs.serving = undefined; assert.equal(liveActivity(c), undefined);
});

test("Plan and task share live drafting activity, not other tasks or stale scopes", () => {
	const { c, log, run } = fixture(); log.settle(); run.purpose = "plan"; run.scope = { subject: "flow", planId: "flow", step: "discuss" };
	Object.assign(c.shell, { entry: () => ({ id: "flow", kind: "plan", onPlan: true }) });
	for (const [place, key] of [["plan", "plan"], ["task", "task:1"]] as const) {
		c.s.place = place; run.scope.task = place === "task" ? "1" : undefined; Object.assign(run.home, { key, place });
		assert.equal(liveActivity(c), "Working…");
		log.toolStart(start(key, "pair_plan_write", { op: "task" }), run.home, run.scope);
		assert.equal(liveActivity(c), "Updating plan…"); log.settle();
	}
	c.s.task = "2"; assert.equal(liveActivity(c), undefined);
});

test("real Pi retains whole-Plan failures alongside the native prompt loader before any task is drafted", async (t) => {
	const h = await harness(t, { seed: false });
	const plan = (await h.edit((store) => store.createPlan({ title: "Flow", goal: "Read context before drafting.", initialOutline: "drafting", tasks: [] }))).value;
	await h.command(`/pair:start ${plan.id}`); h.key("i");
	const gate = waiting(), finish = h.block("release", [{ type: "text", text: "Context checked." }]);
	let reading = false;
	const errorCommand = `node -e 'console.error("**literal error**"); for (let i = 0; i < 180; i++) console.error("ERROR line " + i); process.exit(1)'`;
	h.state.gate = async (name, input) => { if (name === "read" && input.path === "a.txt") { reading = true; await gate.gate(); } };
	const running = h.say("Read the context", [call("missing", "read", { path: "missing.txt" })], [call("context", "read", { path: "a.txt" })],
		[call("missing-again", "read", { path: "missing-again.txt" })], [call("long-error", "bash", { command: errorCommand })], finish.step);
	try {
		await until(() => reading || h.text().includes("Which Pi session"), "explicit outline request");
		if (h.text().includes("Which Pi session")) h.click("Keep current session");
		await gate.ready; await until(() => h.text().includes("read a.txt"), "activity opening"); assert.equal(h.state.workingMessage, undefined);
		assert.equal(h.text().split("read a.txt").length - 1, 1);
		for (let fold = 0; fold < 2; fold++) {
			h.draw(); await new Promise((resolve) => setTimeout(resolve, 320)); // Let the overflowing feed settle after each width change.
			const rows = h.draw().map(stripTerminalSequences), row = rows.find((line) => line.includes("read a.txt"))!;
			assert.equal(activityBodyRows(rows), 6, "the outline warning shares the six content rows");
			assert.equal(rows.join("\n").split("read a.txt").length - 1, 1, rows.join("\n"));
			assert.doesNotMatch(rows.join("\n"), /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]|▁▂▃/);
			if (row.split("┆").length > 2) assert.ok(row.indexOf("read") < row.lastIndexOf("┆"), "activity stays in the centre, left of the conversation divider");
			h.key("]");
		}
		assert.doesNotMatch(h.nativeDock(), /read a.txt/); assert.match(h.nativeDock(), /working/);
		for (const width of [38, 64, 130]) {
			assert.ok(h.text(width).split("\n").every((line) => visibleWidth(line) <= width));
			assert.equal(h.draw(width).filter((line) => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(stripTerminalSequences(line))).length, 0);
		}
		h.key("h"); assert.doesNotMatch(h.text(), /read a.txt/, "Home never borrows the activity");
		h.key("p"); if (h.text().includes("Opening starts nothing")) h.click("Flow");
		await until(() => h.text().includes("read a.txt"), "activity after navigation");
		assert.match(h.text(), /!!\s+Outline hit a problem[^\n]*View/, "ordinary navigation preserves the readable warning without claiming the running outline ended");
		const requests = h.state.contracts.length;
		h.key("π"); h.key("p"); if (h.text().includes("Opening starts nothing")) h.click("Flow");
		h.key(KEY.toggle); assert.equal(h.shown(), false); h.key(KEY.toggle);
		assert.match(h.text(), /!!\s+Outline hit a problem[^\n]*View/, "neither Pi nor Pair Off acknowledges warnings");
		await until(() => h.text().includes("read a.txt"), "activity after acknowledging the warning");
		assert.equal(h.state.contracts.length, requests, "acknowledging a warning does not stop or restart the request");
		gate.release(); await finish.entered;
		assert.match(h.text(), /!!\s+Outline hit a problem[^\n]*View/, "a later failure keeps a readable warning");
		h.state.editorText = "Keep this unsent draft";
		h.key("!"); assert.match(h.text(), /Tool error[\s\S]*ERROR line 0/);
		assert.match(h.text(), /\*\*literal error\*\*/, "Pi-style tool output keeps Markdown markers literal");
		const output = h.draw().find((line) => stripTerminalSequences(line).includes("ERROR line 0"))!;
		assert.ok(output.includes(h.theme.getFgAnsi("toolOutput")), "error output uses Pi's tool-output foreground");
		assert.ok(output.includes(h.theme.getBgAnsi("toolErrorBg")), "the error body uses Pi's tool-error background");
		assert.ok(h.draw().some((line) => stripTerminalSequences(line).includes("bash node") && line.includes(h.theme.getFgAnsi("toolTitle"))), "the command uses Pi's tool-title colour");
		for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width), "the themed reader wraps on resize");
		const firstPage = h.text(); h.key(KEY.down); assert.notEqual(h.text(), firstPage, "arrow keys scroll the error body"); h.key(KEY.up);
		assert.doesNotMatch(h.text(), /ERROR line 179/);
		h.key("\x1b[6~"); assert.doesNotMatch(h.text(), /ERROR line 0\s/);
		h.key("\x1b[F"); assert.match(h.text(), /ERROR line 179/); assert.match(h.text(), /Close/);
		h.mouse({ type: "wheel", x: 60, y: 12, wheelDelta: -15 }); assert.doesNotMatch(h.text(), /ERROR line 179/);
		h.key("\x1b[H"); assert.match(h.text(), /ERROR line 0/);
		h.key(KEY.esc); assert.match(h.text(), /!!\s+Outline hit a problem[^\n]*View/);
		await until(() => h.draw().map(stripTerminalSequences).some((line) => line.includes("bash node")), "the paced failed row is visible beside the readable pinned warning");
		h.click("bash node"); assert.doesNotMatch(h.text(), /Tool error/, "failed feed rows do not open the warning's modal");
		const lines = h.draw().map(stripTerminalSequences), y = lines.findIndex((line) => /!!\s+Outline hit a problem[^\n]*View/.test(line));
		h.mouse({ type: "click", button: "left", x: lines[y].indexOf("!!"), y });
		assert.match(h.text(), /Tool error[\s\S]*ERROR line 0/, "clicking the icon itself opens the same reader as !");
		h.click("Close"); assert.doesNotMatch(h.text(), /Tool error/);
		assert.equal(h.state.editorText, "Keep this unsent draft"); assert.equal(h.state.contracts.length, requests + 3, "reading details creates no model request");
	} finally { gate.release(); finish.release(); await running; }
	assert.equal(h.state.workingMessage, undefined); await until(() => !h.text().includes("read a.txt"), "activity closing");
	assert.match(h.text(), /Details\s+Try again/); assert.doesNotMatch(h.text(), /╌╌ Activity/);
	h.key("d"); assert.match(h.text(), /ERROR line 0/, "the unfinished outline keeps its recovery details, not a stale tool banner"); h.click("Dismiss", true);
	assert.doesNotMatch(h.text(), /Details\s+Try again/, "dismissing the latest error cannot reveal earlier errors");
	await until(() => !h.draw().map(stripTerminalSequences).join("\n").includes("╌"), "idle Activity borders fully disappear");
	assert.equal(Object.keys(h.snapshot().works).length, 0, "Plan-only activity creates no Work or semantic history");
	if (!h.text().includes("Context checked")) h.key("]"); // Pair Off resets the conversation fold.
	assert.match(h.text(), /Context checked/); assert.deepEqual(h.errors, []);
});

test("Plan task Activity has six content rows while drafting and releases them on failure; Details and retry stay available", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	const gate = h.block("release", [call("wrong-task", "pair_plan_write", { kind: "task", id: "2", text: "Not this task." })]);
	const before = h.plan(), running = h.say("Refine task one", [call("inspect", "read", { path: "a.txt" })], gate.step, [{ type: "text", text: "All done." }]);
	const panel = () => { const lines = h.draw().map(stripTerminalSequences); return { lines, top: lines.findIndex((line) => /╌╌ Activity ╌+/.test(line)) }; };
	try {
		await gate.entered; const { lines, top } = panel(); assert.ok(top > 0);
		assert.equal(activityBodyRows(lines), 6, "the rules are outside the six content rows"); assert.doesNotMatch(lines[top], /Details/, "no visible Details label");
		assert.match(lines.slice(top + 1, top + 7).join("\n"), /steps? so far/);
		h.key("\x1b[6~"); assert.equal(panel().top, top, "paging scrolls the task, never Activity");
		h.key("d"); assert.match(h.text(), /Request details · Task 1[\s\S]*read a.txt/); h.key(KEY.esc);
		const x = lines[top].indexOf("╌╌ Activity") + 4;
		for (const y of [top, top + 2, top + 7]) { h.mouse({ type: "click", button: "left", x, y }); assert.match(h.text(), /Request details · Task 1/); h.key(KEY.esc); }
	} finally { gate.release(); await running; }
	assert.ok(h.result("wrong-task").isError); assert.deepEqual(h.plan().tasks, before.tasks);
	assert.equal(panel().top, -1); assert.match(h.text(), /Details\s+Try again/);
	const requests = h.state.contracts.length;
	h.click("Details"); assert.match(h.text(), /read a\.txt[\s\S]*What the model was told/);
	assert.match(h.text(), /Try again\s+Dismiss\s+Close/); h.key(KEY.esc);
	h.key("d"); h.key(KEY.esc); assert.match(h.text(), /Details\s+Try again/, "Esc closes Details without acknowledging the failure");
	assert.equal(h.state.contracts.length, requests);
	h.click("Try again", true); await h.turn(); assert.equal(h.state.contracts.length, requests + 1); assert.match(h.state.contracts.at(-1)!, /Continue drafting task 1 from its current saved text/);
	assert.equal(panel().top, -1); assert.doesNotMatch(h.text(), /Details\s+Try again/, "the retry's success clears the failure"); assert.deepEqual(h.errors, []);
});

test("Work restores the active feed on detours and clears its failure warning after settlement", async (t) => {
	const inspected = t.mock.method(Conversation.prototype, "inspectFailure");
	const h = await harness(t, { editor: true }), block = h.block("abort"), paused = h.block("release", [call("abort-warning", "read", { path: "missing.txt" })]), edited = h.block("release", [
		call("again", "write", { path: "a.txt", content: "second live snapshot\n" }),
	]);
	// Separate turns: concurrent guarded mutations correctly refuse an overlapping effect.
	h.state.script = [[call("read", "read", { path: "a.txt" })], [call("first", "write", { path: "a.txt", content: "first live snapshot\n" })], edited.step,
		[call("new-file", "write", { path: "b.txt", content: "new live file\n" })], paused.step, block.step];
	const running = h.session.prompt("Take a look");
	try {
		await edited.entered;
		assert.equal(h.result("first").isError, false); assert.equal(h.result("again"), undefined);
		assert.equal(activityBodyRows(h.draw().map(stripTerminalSequences)), 6, "Build reserves six content rows even before its feed fills");
		assert.match(h.text(), /Changes in progress\.[\s\S]*~ a\.txt/);
		assert.equal(h.snapshot().reviews?.[h.workId]?.length ?? 0, 0, "live publication does not persist an unsettled receipt");
		assert.equal(h.state.views.filter(([method]) => method === "diff").length, 0, "completed edits do not open previews");
		// Enter retains editor-first opening, with a local saved comparison when the editor refuses it.
		h.state.bridgeGate = async (method, args) => { if (method === "diff" && args.phase === "review") throw new Error("Use the saved local reader"); };
		h.draw(); h.key(KEY.left); h.key(KEY.right); h.key(KEY.right); h.key(KEY.enter);
		await until(() => /first live snapshot/.test(h.text()), "first saved comparison");
		edited.release(); await paused.entered;
		assert.equal(h.result("again").isError, false); assert.equal(h.result("new-file").isError, false);
		assert.match(h.text(), /first live snapshot/); assert.doesNotMatch(h.text(), /\+second live snapshot/, "new edits do not replace the open reader");
		h.key(KEY.esc);
		assert.match(h.text(), /~ a\.txt/); assert.match(h.text(), /\+ b\.txt/);
		assert.doesNotMatch(h.text(), /a\.txt[^\n]*✓/, "reviewing the earlier snapshot does not review the later edit");
		h.key(KEY.enter); await until(() => /second live snapshot/.test(h.text()), "updated saved comparison"); assert.doesNotMatch(h.text(), /\+first live snapshot/);
		assert.equal(h.state.views.filter(([method, args]) => method === "diff" && args.phase === "review").length, 2);
		h.key(KEY.esc); h.key(KEY.left);
		const before = h.snapshot(), requests = h.state.contracts.length, footer = foreground(h.draw().at(-1)!);
		assert.doesNotMatch(footer, /Continue|More/);
		h.key("n"); h.click("Manage Work");
		assert.ok(h.draw().map(stripTerminalSequences).some((line) => line.includes("Leave") && line.includes("Finish…") && line.includes("Delete…")), "Manage Work uses one button row");
		h.click("Leave", true); h.click("Finish…", true); h.click("Delete…", true);
		const confirmingDelete = h.text().includes("Delete this Work"); h.key(KEY.enter);
		if (confirmingDelete) {
			// If Manage offered Delete, its refusal must arrive before we return to the Activity panel.
			await until(() => h.text().includes("Stop and drain this Work"), "held Work deletion is refused"); h.key(KEY.esc);
		}
		h.key("m"); h.key(KEY.esc);
		assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.snapshot(), before);
		assert.match(h.text(), /Working…/); assert.match(h.nativeDock(), /working/);
		h.key(KEY.toggle); assert.equal(h.shown(), false); assert.match(h.nativeDock(), /working/);
		h.key(KEY.toggle); assert.match(h.text(), /Working…/); assert.match(h.nativeDock(), /working/);
		h.key("h"); assert.doesNotMatch(h.text(), /Working…/);
		h.key("w"); assert.match(h.text(), /Working…/);
		paused.release(); await block.entered; assert.match(h.text(), /!!  read missing\.txt failed\s+View/);
		const redV = foregroundAnsi(paletteFor(h.theme).key, h.theme.getColorMode()) + "V";
		h.click("~ a.txt");
		for (const folded of [false, true]) {
			if (folded) h.key("]");
			assert.ok(h.draw().some((line) => stripTerminalSequences(line).includes("read missing.txt failed") && line.includes(redV)), "View always highlights V");
			h.key("v"); assert.match(h.text(), /Tool error[\s\S]*missing.txt/, "v opens the warning, including from Interval"); h.key(KEY.esc);
		}
		h.key("]");
		h.resize(16); const compact = h.draw().map(stripTerminalSequences), body = activityBodyRows(compact);
		assert.ok(body > 0 && body < 6, compact.join("\n")); assert.match(compact.join("\n"), /!!  read missing\.txt failed\s+View/);
		assert.ok(h.draw().some((line) => stripTerminalSequences(line).includes("read missing.txt failed") && line.includes(redV)), "resizing keeps the red V");
		h.resize(48); assert.equal(activityBodyRows(h.draw().map(stripTerminalSequences)), 6);
		h.key("i"); assert.equal(h.key("v"), false, "the native prompt keeps v"); assert.equal(h.key("!"), false, "the native prompt keeps punctuation");
		const rows = h.draw().map(stripTerminalSequences), y = rows.findIndex(line => /!!  read missing\.txt failed\s+View/.test(line));
		h.mouse({ type: "click", button: "left", x: rows[y].indexOf("View", rows[y].indexOf("read missing.txt failed")), y });
		assert.equal(inspected.mock.calls.length, 3, "keyboard and trailing View click reach the visible error"); assert.ok(inspected.mock.calls[0].result, "the captured failure is readable"); assert.match(h.text(), /Tool error[\s\S]*missing.txt/);
	} finally { edited.release(); paused.release(); await h.session.abort(); await running; await h.turn(); }
	assert.match(h.text(), /Tool error[\s\S]*missing.txt/, "settlement does not remove the open error snapshot");
	h.key(KEY.esc); assert.doesNotMatch(h.text(), /╌╌ Activity|Changes in progress\./);
	assert.doesNotMatch(h.text(), /!!  read missing\.txt failed\s+View/, "the warning ends with Activity");
	h.key(KEY.esc); // Leave the restored native composer before navigating again.
	h.key("!"); assert.doesNotMatch(h.text(), /Tool error/, "the finished request has no stale warning action");
	assert.equal(h.result("abort-warning").isError, true, "clearing the banner preserves the failed call in Pi's history");
	assert.equal(h.snapshot().reviews?.[h.workId].length, 1);
	assert.equal(h.snapshot().reviews?.[h.workId][0].files.length, 2, "settlement saves the live slice once");
	assert.ok(h.snapshot().reviews?.[h.workId][0].files.every((file) => file.requests?.length === 1));
	await until(() => !h.text().includes("Working…"), "Work activity closing"); assert.doesNotMatch(h.text(), /╌╌ Next|Choose Continue or send another prompt/, "an abort without a handback adds no repetitive Next reminder");
	assert.doesNotMatch(h.nativeDock(), /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
	assert.equal(h.state.workingMessage, undefined); assert.deepEqual(h.errors, []);
	// The same Work switches to the requested user-driven host, independently of its Cards pane.
	await h.setSettings({ driver: "user" });
	await h.say("Earlier context", [{ type: "text", text: Array.from({ length: 80 }, (_, i) => `Earlier note ${String(i).padStart(3, "0")}`).join("\n\n") }]);
	await new Promise((resolve) => setTimeout(resolve, 140));
	h.state.editorText = "Keep this unsent draft";
	const gate = waiting(), finish = h.block("release", [{ type: "text", text: "User context checked." }]);
	h.state.gate = async (name, input) => { if (name === "read" && input.path === "a.txt") await gate.gate(); };
	const guided = h.say("Explain the saved context", [call("user-read", "read", { path: "a.txt" })],
		Array.from({ length: 8 }, (_, i) => call(`user-context-${i}`, "read", { path: "b.txt" })), finish.step);
	// Only the conversation lane: the task list beside it shows the task's changing state.
	const topNote = () => h.draw().map(stripTerminalSequences).find((line) => line.includes("Earlier note"))?.split("┆").slice(1).join("┆");
	const viewport = () => {
		const frame = { root: { children: [] as { rect: { height: number }; scrollView: ScrollView; scrollContentLines: string[] }[] } };
		h.screen.applySelection(h.draw(), frame);
		const box = frame.root.children.find((part) => part.scrollContentLines.some((line) => line.includes("Earlier note")))!;
		return { top: box.scrollView.scrollTop, height: box.rect.height, total: box.scrollContentLines.length };
	};
	let reading: string | undefined, readingTop: number | undefined;
	try {
		await gate.ready; const anchor = topNote(), before = viewport(); assert.ok(anchor, h.text());
		await until(() => h.text().includes("read a.txt"), "user Work activity opening");
		const footer = stripTerminalSequences(h.draw().at(-1)!);
		assert.doesNotMatch(footer, /Continue|More/);
		assert.ok(footer.indexOf("Complete task") >= 0 && footer.indexOf("Complete task") < footer.indexOf("Manage Work") && !/\bBack\b|See changes/.test(footer), footer);
		const requests = h.state.contracts.length; h.click("Complete task", true); h.key("n");
		assert.equal(h.state.contracts.length, requests, "a grey footer shortcut cannot queue a second request");
		await new Promise((resolve) => setTimeout(resolve, 140));
		// Once open, the live feed keeps a fixed height even as its rows animate.
		const opened = topNote(); assert.ok(opened);
		assert.match(h.text(), /Earlier note 079/, "the latest saved chat remains visible above Activity");
		const active = viewport(); assert.equal(active.height, before.height, "the chat viewport stays stable within the running request");
		assert.doesNotMatch(h.text(), /read missing\.txt failed/, "a new run does not revive the old failure");
		h.key("d"); assert.match(h.text(), /Request details · First[\s\S]*read a\.txt/); assert.doesNotMatch(h.text(), /missing\.txt|Tool error/); h.key(KEY.esc);
		assert.equal(active.top, active.total - active.height, "the native selection viewport follows the last chat row");
		for (let fold = 0; fold < 2; fold++) {
			const rows = h.draw().map(stripTerminalSequences), row = rows.find((line) => line.includes("read a.txt"))!;
			assert.equal(rows.join("\n").split("read a.txt").length - 1, 1);
			assert.doesNotMatch(rows.map((line) => line.split("┆")[1] ?? line).join("\n"), /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/, "the centre Activity does not duplicate Pi's native loader");
			if (row.split("┆").length > 2) assert.ok(row.indexOf("read") < row.lastIndexOf("┆"), "user Work activity is in the centre, not Changes"); h.key("]");
		}
		gate.release(); await finish.entered;
		assert.equal(h.result("user-context-7").isError, false, "all reads have already executed while their display is paced");
		await until(() => h.text().includes("read b.txt"), "paced burst reaches the first completed read");
		assert.match(h.text(), /read b.txt/); assert.equal(topNote(), opened, "feed overflow keeps the chat viewport height stable");
		h.mouse({ type: "wheel", x: 50, y: 12, wheelDelta: -5 }); reading = topNote(); readingTop = viewport().top; assert.ok(reading); assert.notEqual(reading, opened);
	} finally { gate.release(); finish.release(); await guided; }
	// Settlement returns the feed's rows to chat without moving the explicit reading position.
	await until(() => !h.text().includes("read b.txt"), "user Work activity settling");
	assert.doesNotMatch(h.text(), /╌╌ Activity/);
	assert.equal(topNote(), reading, "new replies and settling preserve an explicit wheel reading position");
	assert.equal(viewport().top, readingTop, "settling does not move an explicit row anchor");
	// Scroll back to the newest reply explicitly.
	h.mouse({ type: "wheel", x: 50, y: 12, wheelDelta: 10_000 }); assert.match(h.text(), /User context checked/);
	await h.setSettings({ driver: "model" });
	await h.say("Hand back the context", [call("handback-missing", "read", { path: "missing.txt" })],
		[call("viewport-report", "pair_report", { status: "implemented", summary: "Context reviewed.", checks: "No source changes.", commitMessage: "docs: record context review" })]);
	assert.equal(h.result("viewport-report")?.isError, false, `${JSON.stringify(h.result("viewport-report"))}\n${h.text()}`);
	assert.equal(h.result("handback-missing").isError, true);
	assert.doesNotMatch(h.text(), /!!  read missing\.txt failed\s+View/, "a completed handback clears its tool warning too");
	assert.doesNotMatch(h.text(), /╌╌ Next/); assert.match(h.text(), /Complete task/);
	const next = viewport(); assert.equal(next.top, next.total - next.height, "the handback and its short chat note share the conversation viewport");
	const release = h.block("release", [{ type: "text", text: "Viewport tail marker." }]);
	const followup = h.say("Continue the conversation", release.step);
	try {
		await release.entered;
		assert.match(h.text(), /╌╌ Activity/); assert.doesNotMatch(h.text(), /╌╌ Next/);
		assert.ok(viewport().height < next.height, "the visible request borrows rows from the chat");
	} finally { release.release(); await followup; }
	await until(() => h.text().includes("Viewport tail marker"), "followup settles");
	const closed = viewport(); assert.equal(closed.height, next.height, "all chat rows are available again");
	assert.equal(closed.top, closed.total - closed.height, "the chat follows its tail");
	assert.match(h.text(), /Viewport tail marker/);
	assert.equal(h.state.editorText, "Keep this unsent draft");
	await h.say("Try the interrupted provider", async () => { throw new Error("FIXTURE_PROVIDER_STOP"); });
	assert.match(h.text(), /!!\s+Request failed\s+View/, "a provider error that stops Activity keeps a reader");
	h.key("!"); assert.match(h.text(), /Activity details[\s\S]*FIXTURE_PROVIDER_STOP/);
	h.click("Close", true); assert.match(h.text(), /!!\s+Request failed\s+View/);
	assert.doesNotMatch(JSON.stringify(h.record().history), /FIXTURE_PROVIDER_STOP/);
	assert.ok(h.session.messages.some((message: any) => message.role === "assistant" && message.errorMessage?.includes("FIXTURE_PROVIDER_STOP")), "Pi keeps the original error");
	await h.say("Continue after the failure", [{ type: "text", text: "Explicit retry completed." }]);
	assert.doesNotMatch(h.text(), /Request failed|FIXTURE_PROVIDER_STOP/);
	assert.deepEqual(h.errors, []);
});

test("live Changes survives an external write, resize and Escape, and still reviews project files", async (t) => {
	const h = await harness(t), outside = mkdtempSync(join(tmpdir(), "pair-changes-external-"));
	t.after(() => rmSync(outside, { recursive: true, force: true }));
	const more = h.block("release", [call("inside", "write", { path: "inside.txt", content: "project result\n" })]);
	const finish = h.block("release", [{ type: "text", text: "Finished." }]);
	const running = h.say("Check the changes panel", [call("outside", "write", { path: join(outside, "external.txt"), content: "external result\n" })], more.step, finish.step);
	try {
		await more.entered; assert.equal(h.result("outside").isError, false, JSON.stringify(h.result("outside")));
		assert.match(h.text(150), /Some changes aren't shown/);
		for (const [width, rows] of [[95, 30], [72, 22], [140, 46]]) {
			h.resize(rows); assert.doesNotMatch(h.text(width), /Pair error|No file changes were recorded/);
		}
		h.key("s"); assert.match(h.text(), /Sections/); h.key(KEY.esc);
		assert.doesNotMatch(h.text(), /Pair error|Everywhere/);
		more.release(); await finish.entered; assert.equal(h.result("inside").isError, false);
		assert.match(h.text(), /Some changes aren't shown[\s\S]*\+ inside\.txt/);
		h.click("+ inside.txt"); h.key(KEY.enter); await until(() => /project result/.test(h.text()), "project saved comparison"); h.key(KEY.esc);
		assert.doesNotMatch(h.text(), /Pair error/);
	} finally { more.release(); finish.release(); await running; }
	const [receipt] = h.snapshot().reviews![h.workId];
	assert.equal(receipt.omittedFiles, true); assert.deepEqual(receipt.recorded, ["inside.txt"]);
	const chat = h.record().history.filter((entry) => entry.kind === "file-change");
	assert.deepEqual(chat.map((entry) => entry.change?.path), ["inside.txt"]); assert.doesNotMatch(JSON.stringify(chat), /external(?:\.txt| result)/);
	assert.deepEqual(receipt.files.map((file) => file.path), ["inside.txt"]); assert.doesNotMatch(JSON.stringify(receipt), /external(?:\.txt| result)/);
	assert.doesNotMatch(h.notices.join("\n"), /snapshots remain available only in this session/); assert.deepEqual(h.errors, []);
});

test("answering a live question and revisiting Work never replay consumed activity", async (t) => {
	const h = await harness(t), question = h.block("release", [call("activity-question", "pair_ask", {
		questions: [{ label: "Choice", question: "Which direction?", options: ["Left", "Right"] }],
	})]), finish = h.block("release", [{ type: "text", text: "Question answered." }]);
	for (let i = 0; i < 8; i++) h.write(`replay-${i}.txt`, "Context\n");
	const running = h.say("Check the context, then ask", Array.from({ length: 8 }, (_, i) => call(`replay-${i}`, "read", { path: `replay-${i}.txt` })), question.step, finish.step);
	const retired = /read replay-[0-2]\.txt/;
	try {
		await question.entered;
		for (let i = 0; i < 20; i++) { h.draw(); await new Promise((resolve) => setTimeout(resolve, 145)); }
		assert.doesNotMatch(h.text(), retired, "the earlier reads have left the feed");
		question.release(); await until(() => h.text().includes("Which direction?"), "live question");
		h.click("Left"); h.click("Submit answers"); await finish.entered;
		for (const [width, rows] of [[120, 40], [80, 30], [120, 40]]) {
			h.resize(rows);
			for (let i = 0; i < 4; i++) {
				assert.doesNotMatch(h.text(width), retired, "answering or resizing cannot requeue old reads");
				await new Promise((resolve) => setTimeout(resolve, 145));
			}
		}
		h.key("h"); h.key("w");
		for (let i = 0; i < 4; i++) {
			assert.doesNotMatch(h.text(), retired, "the same request keeps its consumed cursor across navigation");
			await new Promise((resolve) => setTimeout(resolve, 145));
		}
		assert.equal(h.result("activity-question").isError, false);
	} finally { question.release(); finish.release(); await running; }
	assert.deepEqual(h.errors, []);
});

test("Learning describes what Pair is doing, like Work, and the native status stays generic", async (t) => {
	const h = await harness(t); await h.setSettings({ learning: "explain" });
	h.click("1  First");
	const gate = waiting(); h.state.gate = async (name) => { if (name === "read") await gate.gate(); };
	const running = h.say("Explain this", [{ type: "thinking", thinking: "Private analysis must never appear" }, { type: "text", text: "I will inspect the first line." }, call("look", "read", { path: join(h.cwd, "a.txt"), offset: 1, limit: 1 })], [{ type: "text", text: "Explained." }]);
	try {
		await gate.ready; await until(() => /read \/a\.txt:1/.test(h.text()) && activityBodyRows(h.draw().map(stripTerminalSequences)) === 6, "Learning activity fully opening");
		const rows = h.draw().map(stripTerminalSequences).join("\n"), feed = rows.slice(rows.lastIndexOf("╌╌ Activity"));
		assert.match(feed, /read \/a\.txt:1/); assert.ok(feed.split("\n").filter((row) => /Thinking…|I will inspect|read \/a\.txt:1/.test(row)).length <= 6, "Learning uses the shared six-row feed");
		assert.doesNotMatch(rows, /╌╌ Next|Pair is working|Private analysis|How learning works here|Choose task/);
		assert.doesNotMatch(feed, /Task conversation/, "Activity describes the actual operation, not a generic task label");
		assert.equal(h.state.workingMessage, undefined); assert.doesNotMatch(h.nativeDock(), /read \/a.txt/);
	} finally { gate.release(); await running; }
	await until(() => !h.text().includes("read /a.txt:1"), "Learning activity closing"); assert.doesNotMatch(h.text(), /╌╌ Next/); assert.deepEqual(h.errors, []);
});
