/** A repaint must not keep the frame it replaces. Each frame lays its page out on new Sheets and its click targets hold them, so a frame that stays reachable shows as Sheets a full collection cannot free. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { queryObjects } from "node:v8";
import { Shell } from "../src/app/session.ts";
import { Sheet } from "../src/view/components/sheet.ts";
import { harness, KEY, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const REPAINTS = 50;
/** Sheets still reachable after a full collection. Node provides queryObjects for leak regression tests, and warns once that it is experimental. */
const liveSheets = () => queryObjects(Sheet, { format: "count" });
/** Sheets gained per repaint of the screen as it stands: none when each frame is freed, one or more when it is kept. */
function keptPerRepaint(h: Harness) {
	for (let i = 0; i < 5; i++) h.draw(); // Whatever is built once is built before the first count.
	const before = liveSheets();
	for (let i = 0; i < REPAINTS; i++) h.draw();
	return (liveSheets() - before) / REPAINTS;
}
/** Under half a Sheet per repaint. A kept frame keeps at least one every time; a stray difference between two counts does not grow with the repaints. */
function freesFrames(h: Harness) {
	const kept = keptPerRepaint(h);
	assert.ok(kept < 0.5, `each repaint kept ${kept} Sheets of the frame before it`); assert.deepEqual(h.errors, []);
}
/** Hold a request open, as a model that has not answered yet does. */
async function whileRunning(h: Harness, message: string, check: () => void) {
	const block = h.block("release"); h.state.script = [block.step]; const request = h.session.prompt(message);
	try { await block.entered; check(); } finally { block.release(); await h.session.abort(); await request; }
}

test("the count sees Sheets that outlive their repaint", async (t) => {
	const h = await harness(t, {}), held: Sheet[] = [], add = Sheet.prototype.add;
	t.mock.method(Sheet.prototype, "add", function (this: Sheet, ...args: Parameters<Sheet["add"]>) { held.push(this); return add.apply(this, args); });
	assert.ok(keptPerRepaint(h) >= 1, "holding every Sheet a repaint builds did not raise the count");
});

test("a Plan task with questions frees each frame at the next repaint", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	assert.match(h.text(), /── Questions ─+ 1 of 1 answered/); freesFrames(h);
});

test("a Plan task with questions frees each frame while its request runs", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await whileRunning(h, "Continue drafting the task", () => { assert.match(h.text(), /Questions[─ ]+1 of 1 answered/); assert.match(h.text(), /╌╌ Activity ╌+/); freesFrames(h); });
});

test("a Pair error dialog frees each frame of the page under it", async (t) => {
	const h = await harness(t, {});
	t.mock.method(Shell.prototype, "newRun", async () => { throw new Error("The request could not start."); });
	h.click("begin task"); await until(() => /╭─ Pair error/.test(h.text()), "the error dialog");
	freesFrames(h);
});

test("an open dropdown frees each frame of the Settings form under it", async (t) => {
	const h = await harness(t, {}); h.key("s"); await h.turn(); h.key(KEY.enter); await h.turn(); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /╭─ Settings[\s\S]*│ ○ Human/); freesFrames(h);
});

test("an open dropdown frees each frame of the New work form under it", async (t) => {
	const h = await harness(t, {}); h.key("h"); await h.turn(); h.key("W"); await h.turn();
	h.click("With a plan"); await h.turn(); h.click(`[ ${h.plan().title}`); await h.turn();
	assert.match(h.text(), /╭─ New work/); assert.ok(h.text().includes(`│ ● ${h.plan().title}`)); freesFrames(h);
});

// The pages that never kept a frame stay that way.
const pages: [name: string, open: (h: Harness) => void, shows: RegExp][] = [
	["a Work task", () => {}, /begin task/],
	["Home", (h) => h.key("h"), /^ Home\s/m],
	["Settings", (h) => h.key("s"), /╭─ Settings/],
];
for (const [name, open, shows] of pages) test(`${name} frees each frame at the next repaint`, async (t) => {
	const h = await harness(t, {}); open(h); await h.turn();
	assert.match(h.text(), shows); freesFrames(h);
});

test("a Work task frees each frame while its request runs", async (t) => {
	const h = await harness(t, {});
	await whileRunning(h, "Do the task", () => { assert.match(h.text(), /Running/); freesFrames(h); });
});
