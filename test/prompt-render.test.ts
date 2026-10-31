/** Editor-only input must stay on Pi's immediate-render path, not rebuild static Pair history. */
import assert from "node:assert/strict";
import test from "node:test";
import { writeFileSync } from "node:fs";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import * as store from "../src/core/store.ts";
import { harness, KEY } from "./fixtures/shell.ts";

const pause = () => new Promise((resolve) => setTimeout(resolve, 30));

test("typing and repeated cursor keys do not schedule extra deferred Pair redraws", async (t) => {
	const h = await harness(t); h.key("i"); h.draw(); await pause();
	const before = h.state.renders;
	for (const key of ["a", "b", "c", ...Array(40).fill(KEY.left), ...Array(40).fill(KEY.right)]) assert.equal(h.key(key), false, "Pi's editor owns the key");
	await pause(); assert.equal(h.state.renders, before);
	assert.deepEqual(h.errors, []);
});

test("editor-only frames reuse Pair's page but geometry, external saves, invalidation and navigation refresh it", async (t) => {
	const h = await harness(t);
	await h.say("Long conversation", [{ type: "text", text: Array.from({ length: 100 }, (_, i) => `Paragraph ${i} keeps its literal | and formatting.`).join("\n\n") }]);
	h.key("i"); h.draw();
	const render = (width = 130) => h.pair!.render(width), first = render();
	for (let i = 0; i < 20; i++) {
		h.state.editorText = `Draft ${i}`; h.key(KEY.left); assert.equal(render(), first);
	}
	const narrow = render(60); assert.notEqual(narrow, first); assert.ok(narrow.every((line: string) => visibleWidth(line) <= 60));
	h.resize(24); h.draw(); const shorter = render(); assert.notEqual(shorter, first); assert.equal(shorter, render());
	h.setSettings({ driver: "user" }); const work = render(); assert.notEqual(work, shorter); assert.equal(work, render());
	// A direct editor save need not touch the index or emit shell.changed.
	writeFileSync(store.planFile(h.cwd, "plan:flow"), JSON.stringify({ ...h.plan(), goal: "Externally edited goal" }));
	const plan = render(); assert.notEqual(plan, work); assert.equal(plan, render());
	store.updateEntry(h.cwd, "plan:flow", { title: "Renamed externally" }); const index = render(); assert.notEqual(index, plan); assert.equal(index, render());
	h.pair!.invalidate(); const invalidated = render(); assert.notEqual(invalidated, index); assert.equal(invalidated, render());
	h.key(KEY.esc); const navigation = render(); assert.notEqual(navigation, invalidated);
	h.key("i"); assert.notEqual(render(), navigation); assert.equal(h.state.editorText, "Draft 19");
	assert.ok(render().map(stripTerminalSequences).join("\n").includes("Paragraph")); assert.deepEqual(h.errors, []);
});
