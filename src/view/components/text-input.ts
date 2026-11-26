/** Dialog text stays local: shared prompt-style fields, never Pi's unsent chat draft. */
import { getSelectListTheme, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, Editor, Key, matchesKey, truncateToWidth, sliceByColumn, type TUI } from "@earendil-works/pi-tui";
import { painter, safeText, W, wrap } from "../theme/paint.ts";
import { Sheet } from "./sheet.ts";
import { chipRow } from "./chip.ts";
import { modalBox, modalViewport, viewportKey, viewportState, scrollViewport } from "./modal-frame.ts";
import { Scrollbar } from "../shell/scrollbar.ts";

export const textEditor = (tui: TUI, theme: Theme) => new Editor(tui, { borderColor: (text) => theme.fg("accent", text), selectList: getSelectListTheme() }, { paddingX: 0 });
/** Let the editor move through wrapped/multiline text first; only an arrow at its edge leaves the field. */
export function fieldKey(input: Editor, data: string): "up" | "down" | undefined {
	const dir = matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : undefined;
	if (!dir) { input.handleInput(data); return; }
	const before = input.getCursor(), text = input.getText(), completing = input.isShowingAutocomplete();
	input.handleInput(data);
	const after = input.getCursor();
	if (!completing && before.line === after.line && before.col === after.col && text === input.getText()) return dir;
}
/** Fields grow with wrapped text, then use the native editor's cursor-following viewport. */
export function inputField(theme: Pick<Theme, "fg">, input: Editor, width: number, focused: boolean, placeholder = "", maxRows = Infinity): string[] {
	width = Math.max(1, width); input.focused = focused;
	const edge = (text: string) => theme.fg(focused ? "accent" : "borderMuted", text), rule = edge("─".repeat(width));
	input.borderColor = edge;
	const text = input.getExpandedText(), lines = focused ? input.render(width) : [rule, ...wrap(theme.fg(text ? "text" : "dim", safeText(text || placeholder)), width), rule];
	if (focused && !text && placeholder && lines.length >= 3) {
		// Keep Pi's actual cursor cell/marker, not a second fake cursor in the tip.
		lines[1] = sliceByColumn(lines[1], 0, 1, true) + theme.fg("dim", truncateToWidth(safeText(placeholder), width - 1, "…"));
	}
	if (lines.length <= maxRows) return lines;
	const rows = Math.max(1, maxRows - 2), cursor = lines.findIndex((line) => line.includes(CURSOR_MARKER));
	const top = Math.max(1, Math.min(cursor - rows + 1, lines.length - 1 - rows));
	return [top > 1 ? edge(`↑${"─".repeat(width - 1)}`) : lines[0], ...lines.slice(top, top + rows),
		top + rows < lines.length - 1 ? edge(`↓${"─".repeat(width - 1)}`) : lines.at(-1)!];
}

/** Native custom dialogs own their keys and lifetime; initial text stays in the local TUI editor. */
export function textDialog(ctx: ExtensionContext, label: string, signal: AbortSignal, maxHeight?: () => number, initial = "", title = label): Promise<string | undefined> {
	if (signal.aborted) return Promise.resolve(undefined);
	if (ctx.mode !== "tui") return ctx.ui.input(label, "", { signal });
	return ctx.ui.custom<string | undefined>((tui, theme, _keys, done) => {
		const editor = textEditor(tui, theme), view = viewportState(), bar = new Scrollbar(); let finished = false, focused = true, reveal = true, control = -1, help = false;
		let rects: ReturnType<typeof modalViewport>["rects"] = [];
		const showHelp = (value: boolean) => { help = value; view.top = 0; tui.requestRender(); };
		if (initial) editor.setText(initial);
		const finish = (value?: string) => { if (finished) return; finished = true; bar.dispose(); editor.focused = false; signal.removeEventListener("abort", cancel); done(value); };
		const cancel = () => finish();
		editor.onSubmit = (text) => finish(text);
		signal.addEventListener("abort", cancel, { once: true }); if (signal.aborted) queueMicrotask(cancel);
		return {
			get focused() { return focused; }, set focused(value: boolean) { focused = value; editor.focused = value && control < 0 && !help; },
			invalidate() { editor.invalidate(); },
			dispose() { finished = true; bar.dispose(); editor.focused = false; signal.removeEventListener("abort", cancel); },
			handleInput(data: string) {
				if (finished) return;
				if (help) { if (matchesKey(data, "k") || matchesKey(data, Key.escape) || matchesKey(data, Key.enter)) showHelp(false); else viewportKey(view, data, bar); tui.requestRender(); return; }
				if (matchesKey(data, Key.escape)) cancel();
				else if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) control = (control + (matchesKey(data, "shift+tab") ? 3 : 2)) % 3 - 1;
				else if (control >= 0 && matchesKey(data, "k")) showHelp(true);
				else if (control >= 0 && (matchesKey(data, Key.left) || matchesKey(data, Key.right))) control = 1 - control;
				else if (control >= 0 && matchesKey(data, Key.enter)) { if (control) cancel(); else finish(editor.getText()); }
				else { reveal = !viewportKey(view, data, bar); if (reveal && control < 0) editor.handleInput(data); }
				tui.requestRender();
			},
			handleMouse(event) {
				if (event.type === "wheel") { scrollViewport(view, event.wheelDelta ?? 0, bar); reveal = false; tui.requestRender(); return { handled: true }; }
				const hit = rects.find((r) => event.x >= r.x && event.x < r.x + r.w && event.y >= r.y && event.y < r.y + r.h);
				if (event.type !== "click" || !hit) return;
				if (help) showHelp(false); else if (hit.id === "text:submit") finish(editor.getText()); else if (hit.id === "text:cancel") cancel();
				return { handled: true };
			},
			render(width: number) {
				const p = painter(theme, true), inner = Math.max(1, width - 4), body = new Sheet();
				const prompt = safeText(label), showPrompt = label !== title || W(prompt) + 2 > inner;
				if (help) for (const [key, description] of [["tab", "Next field or action"], ["enter", "Submit or choose"], ["Shift+Enter", "Add a line"], ["esc", "Cancel"], ["k", "Keys, while an action is focused"]]) body.add(wrap(` ${p.fg("key", key)}  ${description}`, inner));
				else body.add([...(showPrompt ? [...wrap(p.bold(p.fg("text", prompt)), inner), ""] : []), ...inputField(theme, editor, inner, focused && control < 0)].map((line) => ` ${line}`));
				body.fixed = new Sheet();
				const labels = help ? ["Back"] : ["Submit", "Cancel"], buttons = chipRow(p, labels.map((label, i) => ({ label, focused: help || control === i })), inner);
				body.fixed.add(buttons.lines); buttons.places.forEach((r, i) => body.fixed!.place(help ? "text:back" : i ? "text:cancel" : "text:submit", r.y, r.x, r.w, r.h));
				const shown = modalViewport(p, modalBox(p, body, width, { title: ` ${safeText(help ? "Keys" : title)} `, right: ` ${p.fg("dim", "k keys · esc cancels")} ` }), width,
					Math.min(maxHeight?.() ?? Infinity, Math.floor(tui.terminal.rows * .8)), view, { caret: reveal, bar, redraw: () => tui.requestRender() });
				rects = shown.rects; reveal = false; return shown.lines;
			},
		};
	}, { overlay: true, overlayOptions: { width: "80%", maxHeight: "100%" } });
}
