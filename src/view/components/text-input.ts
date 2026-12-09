/** Dialog text stays local: shared prompt-style fields, never Pi's unsent chat draft. */
import { getSelectListTheme, type ExtensionContext, type KeybindingsManager, type Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, Editor, Key, matchesKey, renderFakeCursor, stripTerminalSequences, truncateToWidth, type TUI } from "@earendil-works/pi-tui";
import { fitTo, painter, safeText, W, wrap } from "../theme/paint.ts";
import { Sheet } from "./sheet.ts";
import { chipRow } from "./chip.ts";
import { modalBox, modalViewport, viewportKey, viewportState, scrollViewport } from "./modal-frame.ts";
import { Scrollbar } from "../shell/scrollbar.ts";
import { clipboard } from "../../integrations/pi/clipboard.ts";

type TextEditorOptions = {
	keybindings?: () => KeybindingsManager | undefined;
	isActive?: () => boolean;
	onError?: (message: string) => void;
	onPaste?: () => void;
	paste?: () => Promise<string | undefined>;
};
const editorViewports = new WeakMap<Editor, { rows?: number }>();
export function textEditor(tui: TUI, theme: Theme, options: TextEditorOptions = {}) {
	const viewport: { rows?: number } = {};
	// Pi sizes its prompt to 30% of the terminal. A bounded dialog field owns its own
	// viewport instead; adapt only this editor, never the actual terminal or chat prompt.
	const terminal = new Proxy(tui.terminal, { get(target, key) {
		return key === "rows" && viewport.rows !== undefined ? Math.ceil(viewport.rows / .3) : Reflect.get(target, key, target);
	} });
	const localTui = new Proxy(tui, { get(target, key) {
		if (key === "terminal") return terminal;
		const value = Reflect.get(target, key, target); return typeof value === "function" ? value.bind(target) : value;
	} });
	const editor = new Editor(localTui, { borderColor: (text) => theme.fg("accent", text), selectList: getSelectListTheme() }, { paddingX: 0 });
	editorViewports.set(editor, viewport);
	const handleInput = editor.handleInput.bind(editor);
	let pending = false, disposed = false, bracketed = false;
	const active = () => !disposed && (options.isActive?.() ?? true);
	const paste = async () => {
		if (pending || !active()) return;
		pending = true;
		try {
			const text = await (options.paste ?? clipboard.read)();
			if (!text || !active()) return;
			editor.insertTextAtCursor(text); options.onPaste?.(); tui.requestRender();
		} catch (error) {
			if (active()) options.onError?.(`Failed to paste from clipboard: ${error instanceof Error ? error.message : String(error)}`);
		} finally { pending = false; }
	};
	editor.handleInput = (data) => {
		// Bracketed text paste (including split packets) belongs entirely to the base editor.
		if (data.includes("\x1b[200~")) bracketed = true;
		if (bracketed) { if (data.includes("\x1b[201~")) bracketed = false; handleInput(data); return; }
		const keys = options.keybindings?.();
		if (keys ? keys.matches(data, "app.clipboard.pasteImage") : matchesKey(data, Key.ctrl("v"))) { void paste(); return; }
		handleInput(data);
	};
	return Object.assign(editor, { dispose() { disposed = true; editor.focused = false; } });
}
/** Let the editor move through wrapped/multiline text first; only an arrow at its edge leaves the field. */
export function fieldKey(input: Editor, data: string): "up" | "down" | undefined {
	const dir = matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : undefined;
	if (!dir) { input.handleInput(data); return undefined; }
	const before = input.getCursor(), text = input.getText(), completing = input.isShowingAutocomplete();
	input.handleInput(data);
	const after = input.getCursor();
	return !completing && before.line === after.line && before.col === after.col && text === input.getText() ? dir : undefined;
}
const FAKE_CURSOR = /\x1b_pi:\/?fc\x07/g;
const tipGraphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const hiddenRows = (border: string | undefined) => { const shown = stripTerminalSequences(border ?? ""); return Number(/[↑↓] (\d+) more/.exec(shown)?.[1] ?? (/[↑↓]/.test(shown) ? 1 : 0)); };
/** A one-line field is `[ text ]`; a multiline field has horizontal rules above and below, like the prompt. Both sit on the control fill and turn amber while focused.
 * MINROWS/MAXROWS bound a box's text rows; it grows with wrapped text in between, then follows the cursor. CURSOR (default: FOCUSED)
 * says whether the field is taking typed text; a field can look focused while its keys still move between controls. */
export type FieldOptions = { box?: boolean; minRows?: number; maxRows?: number; cursor?: boolean };
/** The rulebook's text field. Pi's editor still owns typing, the cursor, wrapping and multi-line keys; this only frames its
 * rows. The tip stays dim and italic while the field is empty, even in focus; the cursor marks where typing starts. */
export function inputField(theme: Theme, input: Editor, width: number, focused: boolean, tip = "", opts: FieldOptions = {}): string[] {
	const p = painter(theme, true), box = !!opts.box, textW = Math.max(1, width - (box ? 0 : 4)), caret = opts.cursor ?? focused;
	width = textW + (box ? 0 : 4); input.focused = caret; input.borderColor = (text) => text;
	const min = Math.max(1, opts.minRows ?? 1), max = Math.max(min, opts.maxRows ?? Infinity), viewport = editorViewports.get(input);
	if (viewport) viewport.rows = box && Number.isFinite(max) ? max : undefined;
	// Always lay out at the shown width, so the editor's own cursor movement wraps the way the field does.
	const rendered = input.render(textW), text = input.getExpandedText();
	const lines = rendered.slice(1, rendered.length - 1), cursor = Math.max(0, lines.findIndex((line) => line.includes("\x1b_pi:fc\x07")));
	const ink = (line: string) => p.fg("controlText", caret ? line : line.replace(FAKE_CURSOR, ""));
	const tips = tip ? wrap(safeText(tip), textW) : [""], tipRows = (rows: number) => tips.slice(0, rows).map((line, i) => {
		if (box && caret && i === 0) {
			const first = tipGraphemes.segment(line)[Symbol.iterator]().next().value?.segment ?? " ";
			line = `${CURSOR_MARKER}${renderFakeCursor(first)}${line.slice(first.length)}`;
		}
		return line && p.italic(p.fg("dim", line));
	});
	// An empty one-line field has a padding cell for the cursor; boxes start at the rule's first column.
	const lead = (first: boolean) => first && caret && !text ? `${CURSOR_MARKER}${renderFakeCursor(" ")}` : " ";
	if (!box) {
		const row = text ? caret ? ink(lines[cursor] ?? "") : p.fg("controlText", truncateToWidth(safeText(text).replace(/\s+/g, " "), textW, "…")) : tipRows(1)[0] ?? "";
		const edge = (mark: string) => focused ? p.bold(p.fg("controlFocus", mark)) : p.fg("controlBorder", mark);
		return [`${edge("[")}${p.controlFill(`${lead(true)}${fitTo(row, textW)} `, width - 2)}${edge("]")}`];
	}
	const content = text ? lines.map(ink) : tipRows(Math.min(max, tips.length));
	const rows = Math.max(min, Math.min(max, content.length)), top = text ? Math.max(0, Math.min(cursor - rows + 1, content.length - rows)) : 0;
	const above = hiddenRows(rendered[0]) + top, below = hiddenRows(rendered.at(-1)) + Math.max(0, content.length - top - rows);
	const edge = (mark: string) => p.fg(focused ? "controlFocus" : "controlBorder", mark), fill = (line: string) => p.controlFill(line, width);
	const rule = (arrow: string, hidden: number) => fill(edge(hidden ? `${arrow}${"─".repeat(width - 1)}` : "─".repeat(width)));
	const body = Array.from({ length: rows }, (_, i) => fill(fitTo(content[top + i] ?? "", textW)));
	return [rule("↑", above), ...body, rule("↓", below)];
}

/** Native custom dialogs own their keys and lifetime; initial text stays in the local TUI editor. */
export function textDialog(ctx: ExtensionContext, label: string, signal: AbortSignal, maxHeight?: () => number, initial = "", title = label): Promise<string | undefined> {
	if (signal.aborted) return Promise.resolve(undefined);
	if (ctx.mode !== "tui") return ctx.ui.input(label, "", { signal });
	return ctx.ui.custom<string | undefined>((tui, theme, keys, done) => {
		let finished = false, focused = true, reveal = true, control = -1;
		const editor = textEditor(tui, theme, { keybindings: () => keys, isActive: () => !finished && focused && control < 0, onError: (message) => ctx.ui.notify(message, "error") }), view = viewportState(), bar = new Scrollbar();
		let rects: ReturnType<typeof modalViewport>["rects"] = [];
		if (initial) editor.setText(initial);
		const finish = (value?: string) => { if (finished) return; finished = true; bar.dispose(); editor.dispose(); signal.removeEventListener("abort", cancel); done(value); };
		const cancel = () => finish();
		editor.onSubmit = (text) => finish(text);
		signal.addEventListener("abort", cancel, { once: true }); if (signal.aborted) queueMicrotask(cancel);
		return {
			get focused() { return focused; }, set focused(value: boolean) { focused = value; editor.focused = value && control < 0; },
			invalidate() { editor.invalidate(); },
			dispose() { finished = true; bar.dispose(); editor.dispose(); signal.removeEventListener("abort", cancel); },
			handleInput(data: string) {
				if (finished) return;
				if (matchesKey(data, Key.escape)) cancel();
				else if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) control = (control + (matchesKey(data, "shift+tab") ? 3 : 2)) % 3 - 1;
				else if (control >= 0 && (matchesKey(data, Key.left) || matchesKey(data, Key.right))) control = 1 - control;
				else if (control >= 0 && matchesKey(data, Key.enter)) { if (control) cancel(); else finish(editor.getExpandedText()); }
				else { reveal = !viewportKey(view, data, bar); if (reveal && control < 0) editor.handleInput(data); }
				tui.requestRender();
			},
			handleMouse(event) {
				if (event.type === "wheel") { scrollViewport(view, event.wheelDelta ?? 0, bar); reveal = false; tui.requestRender(); return { handled: true }; }
				const hit = rects.find((r) => event.x >= r.x && event.x < r.x + r.w && event.y >= r.y && event.y < r.y + r.h);
				if (event.type !== "click" || !hit) return;
				if (hit.id === "text:submit") finish(editor.getExpandedText()); else if (hit.id === "text:cancel") cancel();
				return { handled: true };
			},
			render(width: number) {
				const p = painter(theme, true), inner = Math.max(1, width - 4), body = new Sheet();
				const prompt = safeText(label), showPrompt = label !== title || W(prompt) + 2 > inner;
				body.add([...(showPrompt ? [...wrap(p.bold(p.fg("text", prompt)), inner), ""] : []), ...inputField(theme, editor, inner, focused && control < 0, "", { box: true })].map((line) => ` ${line}`));
				body.fixed = new Sheet();
				const buttons = chipRow(p, ["Submit", "Cancel"].map((label, i) => ({ label, focused: control === i })), inner);
				body.fixed.add(buttons.lines); buttons.places.forEach((r, i) => body.fixed!.place(i ? "text:cancel" : "text:submit", r.y, r.x, r.w, r.h));
				const shown = modalViewport(p, modalBox(p, body, width, { title: safeText(title), right: ` ${p.fg("dim", "esc cancels")} ` }), width,
					Math.min(maxHeight?.() ?? Infinity, Math.floor(tui.terminal.rows * .8)), view, { caret: reveal, bar, redraw: () => tui.requestRender() });
				rects = shown.rects; reveal = false; return shown.lines;
			},
		};
	}, { overlay: true, overlayOptions: { width: "80%", maxHeight: "100%" } });
}
