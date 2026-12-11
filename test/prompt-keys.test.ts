import assert from "node:assert/strict";
import { test } from "node:test";
import { getEditorTheme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { KeybindingsManager } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { harness, KEY } from "./fixtures/shell.ts";

test("Ctrl+C stops the model from either focus and returns to the prompt without clearing its draft", async (t) => {
	for (const composing of [false, true]) await t.test(composing ? "prompt" : "Pair", async (t) => {
		const h = await harness(t, { seed: false });
		if (composing) h.key("i");
		h.state.editorText = "keep this draft";
		const blocked = h.block("abort"); h.state.script = [blocked.step];
		const running = h.session.prompt("Wait until cancelled");
		try {
			await blocked.entered;
			assert.equal(h.key(composing ? "\x1b[99;5u" : "\x03"), true);
			await running; await h.turn();
			assert.equal(h.session.isIdle, true);
			assert.equal(h.state.editorText, "keep this draft");
			assert.equal(h.shown(), true);
			assert.equal(h.key("z"), false, "stopping leaves the cursor in the prompt");
			for (const key of ["\x03", "\x1b[99;5u"]) {
				h.key(KEY.esc); assert.equal(h.key("z"), true);
				assert.equal(h.key(key), true);
				assert.equal(h.key("z"), false, "idle Ctrl+C also returns from Pair to the prompt");
				assert.equal(h.key(key), true, "repeated Ctrl+C stays handled in the prompt");
			}
			assert.equal(h.state.editorText, "keep this draft", "idle Ctrl+C cannot clear the editor or exit");
			assert.deepEqual(h.errors, []);
		} finally { await h.session.abort(); await running; }
	});
});

test("Ctrl+C copies a fullscreen selection instead of stopping the model", async (t) => {
	const h = await harness(t, { seed: false });
	let copies = 0;
	h.screen.hasActiveSelection = () => true;
	h.screen.copyActiveSelectionToClipboard = async () => { copies++; return true; };
	const blocked = h.block("release"); h.state.script = [blocked.step];
	const running = h.session.prompt("Keep working while I copy");
	try {
		await blocked.entered;
		for (const composing of [false, true]) {
			if (composing) h.key("i");
			assert.equal(h.key("\x03"), true);
			assert.equal(h.session.isIdle, false, "copying must not cancel work");
			assert.equal(h.key("z"), !composing, "copying must not change focus");
		}
		assert.equal(copies, 2); assert.deepEqual(h.errors, []);
	} finally { blocked.release(); await running; await h.turn(); }
});

test("Ctrl+C leaves a Pair filter for the prompt without bypassing a modal", async (t) => {
	const h = await harness(t, { seed: false });
	await h.edit(storage => storage.createPlan({ title: "Filter fixture", goal: "Browse the saved list" })); h.draw();
	h.key("h"); h.key("f"); h.key("x");
	h.state.editorText = "retained draft";
	assert.equal(h.key("\x03"), true);
	assert.equal(h.key("z"), false, "Ctrl+C opens the prompt even while filtering");
	h.key(KEY.esc); h.key("i");
	assert.equal(h.key("z"), false, "returning to Pair must not resume filter typing");
	h.key(KEY.esc); h.key("s");
	assert.equal(h.key("\x03"), true);
	assert.equal(h.key("z"), true, "a modal still owns its input");
	assert.match(h.text(), /Everywhere/);
	assert.equal(h.state.editorText, "retained draft"); assert.deepEqual(h.errors, []);
});

test("Esc dismisses native autocomplete before leaving the prompt", async (t) => {
	const h = await harness(t, { seed: false });
	const factory = h.session.extensionRunner!.getUIContext().getEditorComponent()!;
	const editor = factory(h.screen, getEditorTheme(), new KeybindingsManager());
	let completing = true;
	Object.assign(editor, { isShowingAutocomplete: () => completing });
	h.key("i"); h.state.editorText = "/a draft";
	assert.equal(h.key(KEY.esc), false, "the completion list gets Escape, not Pair");
	assert.equal(h.key("z"), false, "completion dismissal leaves prompt focus alone");
	completing = false;
	assert.equal(h.key(KEY.esc), true, "without a completion, Escape returns to Pair");
	assert.equal(h.key("z"), true);
	assert.equal(h.state.editorText, "/a draft"); assert.deepEqual(h.errors, []);
});
