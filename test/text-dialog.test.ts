import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, type Component, type TUI } from "@earendil-works/pi-tui";
import { textDialog } from "../src/view/components/text-input.ts";
import { harness, KEY } from "./fixtures/shell.ts";

test("native text dialogs keep typed k, offer contextual Keys from actions, and retain the draft", async (t) => {
	const h = await harness(t), controller = new AbortController(); let component!: Component & { dispose?(): void };
	type Factory = (tui: TUI, theme: Theme, keys: unknown, done: (value?: string) => void) => Component;
	const ctx = { mode: "tui", ui: { custom(factory: Factory) { return new Promise<string | undefined>((resolve) => { component = factory(h.screen, h.theme, undefined, resolve); }); } } } as unknown as ExtensionContext;
	t.after(() => { controller.abort(); component.dispose?.(); });
	let settled = false; const result = textDialog(ctx, "Backup file", controller.signal).then((value) => { settled = true; return value; });
	const text = () => component.render(80).map(stripTerminalSequences).join("\n");
	assert.match(text(), /k keys · esc cancels/); assert.doesNotMatch(text(), /Enter submits|Shift\+Enter new line/);
	component.handleInput!("k"); assert.doesNotMatch(text(), /Next field or action/);
	component.handleInput!(KEY.tab); component.handleInput!("k"); assert.match(text(), /Next field or action/);
	component.handleInput!(KEY.esc); assert.match(text(), /Backup file/); assert.equal(settled, false);
	component.handleInput!(KEY.enter); assert.equal(await result, "k");
});
