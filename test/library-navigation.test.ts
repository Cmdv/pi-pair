/** Box focus goes straight to rows; plan-backed work has an explicit read-only entrance. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import * as store from "../src/core/store.ts";
import { paletteFor } from "../src/view/palette.ts";
import { harness, KEY, seedPlan, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
function boxFocus(h: Harness, lines: string[], title: string, on = true) {
	const line = lines.find((line) => stripTerminalSequences(line).includes(`╭─ ${title} `));
	assert.ok(line, `Missing ${title} box`);
	assert.equal(line.includes(h.theme.style("╭─", { fg: paletteFor(h.theme).focusBorder })), on, `${title} border ${on ? "keeps" : "releases"} focus`);
}
const selected = (lines: string[], title: string) => assert.ok(lines.map(stripTerminalSequences).some((line) => line.includes("▌") && line.includes(title)), `${title} must be selected`);

for (const [key, title, kind] of [["p", "Plans", "plan"], ["w", "Work", "work"], ["l", "Lessons", "lesson"]] as const) test(`${title} opens on its first row and keeps cyan around row/group focus`, async (t) => {
	const h = await harness(t, { seed: false });
	const make = (name: string) => kind === "plan" ? store.createPlan(h.cwd, name, "A goal") : store.updateEntry(h.cwd, store.createWork(h.cwd, name).id, { kind });
	make("First item"); make("Second item"); const closed = make("Closed item"); store.updateEntry(h.cwd, closed.id, { open: false });
	const [first, second] = store.entries(h.cwd).filter((item) => item.open);
	h.key(key);
	// Check the very first paint: no extra key or repaint should be needed to show focus.
	const initial = h.draw(); selected(initial, first.title); boxFocus(h, initial, title);
	h.key(KEY.down); const next = h.draw(); selected(next, second.title); boxFocus(h, next, title);
	h.key(KEY.down); const group = h.draw(); selected(group, kind === "plan" ? "Plans" : kind === "work" ? "Work without a plan" : "Lessons without a plan"); boxFocus(h, group, title);
	h.key(KEY.up); const back = h.draw(); selected(back, second.title); boxFocus(h, back, title);
	h.key("f"); for (const ch of first.title) h.key(ch);
	const filtering = h.draw(); boxFocus(h, filtering, title);
	h.key(KEY.enter); boxFocus(h, h.draw(), title);
	h.key(KEY.esc); // Clear the query without leaving the list.
	for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	assert.deepEqual(h.errors, []);
});

test("Home moves directly from a door to Library rows, keeping the enclosing border active", async (t) => {
	const h = await harness(t, { seed: false });
	store.createWork(h.cwd, "First work"); store.createWork(h.cwd, "Second work");
	const [first, second] = store.entries(h.cwd);
	h.key("h"); boxFocus(h, h.draw(), "Library", false);
	h.key(KEY.down); const initial = h.draw(); selected(initial, first.title); boxFocus(h, initial, "Library");
	h.key(KEY.down); const next = h.draw(); selected(next, second.title); boxFocus(h, next, "Library");
	h.key(KEY.up); selected(h.draw(), first.title);
	h.key(KEY.up); boxFocus(h, h.draw(), "Library", false);
	assert.deepEqual(h.errors, []);
});

test("Plans menu defaults to View plan, preserves the active work task, and offers Open work separately", async (t) => {
	const h = await harness(t), calls = h.state.contracts.length, work = h.work();
	h.key("p"); h.key(KEY.esc); // Plans library, not the attached plan detail.
	const initial = h.draw(); selected(initial, "Flow"); boxFocus(h, initial, "Plans");
	h.key(KEY.enter); assert.match(h.text(), /View plan/); assert.match(h.text(), /Open work/);
	h.key(KEY.enter); assert.match(h.text(), /Read only/); assert.match(h.text(), /Do the flow/); assert.doesNotMatch(h.text(), /Add task/);
	h.click("Back to work"); assert.match(h.text(), /Work › Flow › Task 1/);
	assert.deepEqual(h.work(), work); assert.equal(h.state.contracts.length, calls);
	h.key("p"); h.key(KEY.esc); h.key(KEY.enter); await h.pick("Open work");
	assert.match(h.text(), /Work › Flow › Tasks/); assert.doesNotMatch(h.text(), /Read only/);
	assert.equal(h.state.contracts.length, calls); assert.deepEqual(h.errors, []);
});

test("View plan can adopt an unlinked work item without starting a task", async (t) => {
	const h = await harness(t, { seed: false }); seedPlan(h.cwd);
	h.key("p"); h.key(KEY.enter); h.key(KEY.enter);
	assert.match(h.text(), /Read only/); assert.match(h.text(), /Do the flow/);
	assert.deepEqual(h.work().progress, {}); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.errors, []);
});

test("View plan from the Library is safe during the current work run", async (t) => {
	const h = await harness(t), block = h.block("release"); h.state.script = [block.step];
	const running = h.session.prompt("Keep working"); await block.entered;
	try {
		h.key("h"); h.click("Flow", true); assert.match(h.text(), /View plan/);
		h.click("View plan"); assert.match(h.text(), /Read only/); assert.match(h.text(), /Do the flow/);
		h.click("Back to work"); assert.match(h.text(), /Work › Flow › Task 1/);
		assert.equal(h.state.contracts.length, 1);
	} finally { block.release(); await running; await h.turn(); }
	assert.deepEqual(h.errors, []);
});

for (const last of [false, true]) test(`View plan in ${last ? "its last" : "a new"} session opens the plan, not Work or Home`, async (t) => {
	const h = await harness(t); await h.say("Save the original conversation");
	const first = h.session.sessionFile, other = store.createWork(h.cwd, "Other work");
	await h.command(`/pair:start --session ${JSON.stringify({ id: other.id })}`);
	const away = h.session.sessionFile, calls = h.state.contracts.length;
	h.key(KEY.focus); h.key("p"); h.key(KEY.enter); h.click("View plan");
	h.click(last ? "Its last session" : "New session, from where it left off");
	await until(() => h.session.sessionFile !== away && h.text().includes("Read only"), "read-only plan session"); await h.turn();
	assert.equal(h.session.sessionFile === first, last); assert.match(h.text(), /Plans › Flow/); assert.match(h.text(), /Do the flow/);
	assert.equal(h.state.contracts.length, calls); assert.deepEqual(h.errors, []);
});
