/** Task text and brief read inline without duplicate links; Plan meter counts accepted tasks. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { sliceByColumn, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { addTasks, approveTask, writeTask } from "../src/core/plans/plan.ts";
import { savePlan } from "./fixtures/records.ts";
import { harness, KEY } from "./fixtures/shell.ts";

const pageUp = "\x1b[5~", pageDown = "\x1b[6~";
type Harness = Awaited<ReturnType<typeof harness>>;
const rows = (h: Harness) => h.draw().map(stripTerminalSequences);
const footerAt = (h: Harness) => rows(h).findIndex((line) => line.includes("manage plan"));
const withoutBars = (text: string) => text.replace(/[┃│]/g, " ");
test("Brief and Research share a read-only reader while task text stays inline", async (t) => {
	const h = await harness(t, { place: "plan" });
	await savePlan(h, (plan) => writeTask(writeTask(plan, "1", {
		text: Array.from({ length: 90 }, (_, i) => `Task paragraph ${i}.`).join("\n\n"),
		research: "## Saved finding\n\nUse **measured feedback** and `process()`.\n\n- Check the feedback path.\n- Source: café 界🙂\n\n```rust\nlet feedback = 0.5;\n```\n\n" + "Saved finding: café 界🙂 ".repeat(80) + "\n\nLast research paragraph.",
		brief: "## Implementation steps\n\n1. **Build** the adapter.\n2. Run `cargo test`.\n\n" + "Implementation steps: verify the adapter. ".repeat(70),
	}), "2", { research: "", brief: "" }));
	h.click("1  First"); h.resize(24);
	const footer = footerAt(h);
	assert.ok(footer > 4); assert.match(h.text(), /Task paragraph 0\./);
	assert.doesNotMatch(rows(h)[footer], /Research|Implementation brief|Accept|Activity/);
	assert.doesNotMatch(h.text(), /Saved finding|Implementation steps|none saved|pending approval|⇥ expand|⇥ collapse/);
	h.key("b"); h.key(KEY.right); assert.match(h.text(), /Saved finding/); assert.doesNotMatch(h.text(), /Implementation steps/);
	assert.match(h.text(), /measured feedback/); assert.doesNotMatch(h.text(), /\*\*measured feedback\*\*|`process\(\)`/);
	assert.doesNotMatch(rows(h).find((line) => line.includes("measured feedback"))!, /\.\.\./, "the inside scrollbar must not add truncation markers");
	const codeStyle = getMarkdownTheme().code("process()").match(/^\x1b\[[\d;]*m/)?.[0];
	assert.ok(codeStyle && h.draw().find((line) => stripTerminalSequences(line).includes("measured feedback"))?.includes(codeStyle), "inline code uses native Markdown styling");
	const first = withoutBars(h.text()); h.key(KEY.down); assert.notEqual(withoutBars(h.text()), first); h.key(KEY.up);
	h.key(KEY.esc); assert.doesNotMatch(h.text(), /Saved finding|esc Close/);
	h.key("b"); assert.match(h.text(), /Implementation steps/); assert.doesNotMatch(h.text(), /Saved finding/); h.key(KEY.esc);
	h.resize(48); h.draw(); const pairFooter = footerAt(h); h.key("b"); h.key(KEY.right);
	const top = rows(h).findIndex((line) => line.includes("╭") && line.includes("Task 1"));
	const bottom = rows(h).findIndex((line, i) => i > top && line.includes("╰"));
	assert.equal(top, 5); assert.equal(bottom, pairFooter - 2, "the reader stops above the page bar's spacer");
	assert.equal(rows(h)[pairFooter - 1].trim(), "");
	const title = rows(h)[top], divider = rows(h)[bottom - 2], firstBody = withoutBars(rows(h)[top + 2]);
	assert.match(divider, /│ ─+ │/); assert.match(rows(h)[bottom - 1], /close/);
	h.mouse({ type: "wheel", x: 65, y: top + 3, wheelDelta: 1000 });
	assert.match(h.text(), /Last research paragraph/); assert.equal(rows(h)[top], title); assert.equal(rows(h)[bottom - 2], divider); assert.match(rows(h)[bottom - 1], /close.*100%/);
	const right = visibleWidth(title.slice(0, title.indexOf("╮") + 1)) - 1, lastBody = rows(h)[bottom - 3];
	assert.equal(sliceByColumn(lastBody, right - 1, 1), "┃", "scrollbar is in the last cell inside the border");
	assert.equal(sliceByColumn(lastBody, right, 1), "│", "right border remains intact");
	h.mouse({ type: "click", button: "left", x: right - 1, y: top + 2 });
	assert.equal(withoutBars(rows(h)[top + 2]), firstBody, "the inside-border scrollbar is clickable");
	h.click("Close"); assert.doesNotMatch(h.text(), /Last research paragraph|measured feedback/);
	for (const width of [38, 42, 64, 80, 130]) for (const height of [12, 16, 30]) {
		h.resize(height); h.draw(width); h.mouse({ type: "wheel", x: Math.max(32, Math.floor(width / 2)), y: 6, wheelDelta: -1000 });
		let lines = h.draw(width), text = lines.map(stripTerminalSequences).join("\n");
		// A one-row body starts with the fresh-text cue; the task remains reachable by scrolling.
		for (let i = 0; i < 6 && !text.includes("Task paragraph"); i++) { h.mouse({ type: "wheel", x: Math.max(32, Math.floor(width / 2)), y: 5, wheelDelta: 1 }); lines = h.draw(width); text = lines.map(stripTerminalSequences).join("\n"); }
		assert.ok(lines.length <= height); assert.ok(lines.every((line) => visibleWidth(line) <= width), `${width}×${height}`);
		assert.match(text, /Task paragraph/, `task text remains visible at ${width}×${height}:\n${text}`);
		assert.match(text, /manage plan/); assert.doesNotMatch(rows(h)[footerAt(h)], /Research|Implementation brief|Activity|Next task|\bAsk\b|Accept/, "only Plan actions are pinned");
		h.key("b"); h.key(KEY.right); const modal = h.draw(width), modalRows = modal.map(stripTerminalSequences); assert.match(modalRows.join("\n"), /Saved finding/);
		assert.deepEqual(modalRows.slice(0, 3), lines.slice(0, 3).map(stripTerminalSequences), `Pair header remains visible at ${width}×${height}`);
		assert.equal(modalRows.at(-1), lines.map(stripTerminalSequences).at(-1), `Pair footer remains visible at ${width}×${height}`);
		assert.ok(modal.length <= height); assert.ok(modal.every((line) => visibleWidth(line) <= width), `modal at ${width}×${height}`); h.key(KEY.esc);
	}
	h.resize(24); h.draw(); h.click("2  Second"); assert.doesNotMatch(h.text(), /Saved finding|Implementation steps|none saved|pending approval/);
	assert.equal(h.state.contracts.length, 0, "reference links only display saved content"); assert.deepEqual(h.errors, []);
});

test("Plan and task meters count valid acceptances, never delivery completion", async (t) => {
	const h = await harness(t, { place: "plan", approved: ["1"] });
	let plan = addTasks(h.plan(), ["Third", "Fourth"]);
	for (const id of ["3", "4"]) plan = writeTask(plan, id, { text: `Draft ${id}.`, brief: `Brief ${id}.` });
	plan = await savePlan(h, () => plan);
	assert.match(h.text(), /1 of 4 tasks accepted/); assert.doesNotMatch(h.text(), /canonical tasks|ready to work|\d+ completed|\d+ drafted/);
	h.click("1  First"); assert.match(rows(h)[2], /^ Plan → Task\s*$/); assert.match(rows(h)[4], /Flow  Plan/); assert.doesNotMatch(h.text(), /›/);
	assert.equal((h.text().match(/1 of 4 tasks accepted/g) ?? []).length, 1, "acceptance totals appear once in the item title");
	assert.match(h.text(), /✓ Accepted/); assert.doesNotMatch(h.text(), /╌╌ Activity|Task draft saved/, "the saved status doesn't hold an idle panel open");
	plan = await savePlan(h, (current) => approveTask(current, "2"));
	assert.match(h.text(), /2 of 4 tasks accepted/);
	plan = await savePlan(h, (current) => writeTask(current, "2", { text: "Changed since approval." }));
	assert.match(h.text(), /1 of 4 tasks accepted/);
	h.click("1  First"); assert.equal((h.text().match(/1 of 4 tasks accepted/g) ?? []).length, 1); assert.match(h.text(), /✓ Accepted/); assert.doesNotMatch(h.text(), /completed task/);
	h.resize(12); const title = rows(h)[2], heading = rows(h)[3], before = rows(h).slice(4, 8).map((line) => line.split("┆")[0]);
	h.mouse({ type: "wheel", x: 5, y: 6, wheelDelta: 1000 });
	assert.equal(rows(h)[2], title); assert.equal(rows(h)[3], heading);
	assert.notDeepEqual(rows(h).slice(4, 8).map((line) => line.split("┆")[0]), before, "the task list scrolls independently of the selected task's title"); assert.match(h.text(), /✓ Accepted/);
	assert.deepEqual(h.errors, []);
});
