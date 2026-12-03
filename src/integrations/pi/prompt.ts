import { CustomEditor, type ExtensionUIContext, type KeybindingsManager } from "@earendil-works/pi-coding-agent";
import { compositeTuiLine, foregroundAnsi, rgbColor, stripTerminalSequences, truncateToWidth, visibleWidth, type EditorComponent } from "@earendil-works/pi-tui";
import { fitTo, painter, safeText, type Tone } from "../../view/theme/paint.ts";
import { allowPromptCollapse } from "./layout.ts";
import { paletteFor } from "../../view/theme/palette.ts";

/** TONE colours an idle Work state from the rulebook's state table; other notices keep the warning colour. */
export type PromptDock = { label: string; destination?: string; status?: string; tone?: Tone; hint: boolean };
type NativeEditor = EditorComponent & {
	isShowingAutocomplete?: () => boolean;
	renderTopBorder?: (width: number, hiddenLineCount: number) => string;
	borderColor?: (text: string) => string;
};

/** Collapse the real editor, not its state: native status, drafts and completions stay native. */
export function pairPrompt(ui: ExtensionUIContext, inactive: () => boolean, visible: () => boolean, describe: () => PromptDock) {
	const previous = ui.getEditorComponent();
	let current: (EditorComponent & { isShowingAutocomplete?: () => boolean }) | undefined;
	let keybindings: KeybindingsManager | undefined;
	let stopAnimation = () => {}, reset = () => {}, height: number | undefined;
	const factory: Parameters<ExtensionUIContext["setEditorComponent"]>[0] = (tui, theme, keys) => {
		stopAnimation(); keybindings = keys;
		const editor = (previous ? previous(tui, theme, keys) : new CustomEditor(tui, theme, keys, { embedWorkingStatus: true })) as NativeEditor;
		current = editor;
		const original = editor.render, render = original.bind(editor);
		let live = true, closed: boolean | undefined, rows = 0, from = 0, started: number | undefined;
		height = undefined;
		let timer: ReturnType<typeof setTimeout> | undefined, restoreDock: (() => void) | undefined;
		const stop = () => { if (timer) clearTimeout(timer); timer = undefined; };
		const native = () => { stop(); restoreDock?.(); restoreDock = undefined; closed = undefined; started = undefined; };
		reset = native;
		let restoreBorder = () => {};
		const originalTop = editor.renderTopBorder;
		if (originalTop) {
			// Native working/retry/compaction indicators always retain their border slot.
			const border = (width: number, hiddenLineCount: number) => originalTop.call(editor, width, hiddenLineCount);
			// CustomEditor's border hook reserves room without narrowing the actual input or completions.
			const top = (width: number, hiddenLineCount: number) => {
				if (!live || !visible() || width < 16) return border(width, hiddenLineCount);
				const dock = describe(), th = ui.theme, key = inactive() ? "i" : "Esc", verb = inactive() ? "Write" : "Back";
				const budget = Math.max(0, width - 11); // Keep eight columns for native status, plus spaces and the final rule.
				const keyText = th.bold(th.style(key, { fg: paletteFor(th).key }));
				let cue = dock.hint ? `${keyText}${th.fg("muted", ` ${verb}`)}` : "";
				if (visibleWidth(cue) > budget) cue = keyText;
				const room = budget - (cue ? visibleWidth(cue) + 3 : 0), prefix = safeText(dock.label);
				const text = room > 0 ? truncateToWidth(prefix + (dock.destination ? ` ${safeText(dock.destination)}` : ""), room, "...") : "";
				const label = dock.destination && text.startsWith(`${prefix} `) ? th.fg("muted", `${prefix} `) + th.fg("text", text.slice(prefix.length + 1)) : th.fg("muted", text);
				const right = ` ${[cue, text ? label : ""].filter(Boolean).join(th.fg("muted", " · "))} `;
				const leftWidth = width - visibleWidth(right) - 1;
				let left = fitTo(border(leftWidth, hiddenLineCount), leftWidth);
				// Native retry/compaction and editor overflow take precedence over the idle Work label.
				if (dock.status && /^[─ ]*$/u.test(stripTerminalSequences(left))) {
					const status = truncateToWidth(safeText(dock.status), Math.max(0, leftWidth - 4), "...");
					const text = ` ${dock.tone ? painter(th, true).fg(dock.tone, status) : th.fg("warning", status)} `;
					left = compositeTuiLine(left, text, 1, visibleWidth(text), leftWidth);
				}
				return left + right + (editor.borderColor?.("─") ?? theme.borderColor("─"));
			};
			editor.renderTopBorder = top;
			restoreBorder = () => {
				if (editor.renderTopBorder === top) editor.renderTopBorder = originalTop;
			};
		}
		const layout = (width: number) => {
			if (!live) return render(width);
			if (!visible()) { native(); return render(width); }
			const next = inactive();
			if (next || closed === true || started !== undefined) restoreDock ??= allowPromptCollapse(tui, editor);
			// A mouse/Shift+Esc focus change must not leave a hidden completion list open.
			if (next && current?.isShowingAutocomplete?.()) editor.handleInput("\x1b");
			const lines = render(width);
			if (lines.length < 2) return lines;
			const body = lines.slice(1, -1), goal = next ? 0 : body.length;
			if (closed === undefined) rows = goal;
			else if (closed !== next) { from = rows; started = Date.now(); }
			closed = next;
			if (!next && current?.isShowingAutocomplete?.()) { started = undefined; stop(); }
			if (started !== undefined) {
				const progress = Math.min(1, (Date.now() - started) / 100);
				rows = Math.round(from + (goal - from) * (1 - (1 - progress) ** 2));
				if (progress === 1) { started = undefined; stop(); }
				else if (!timer) { timer = setTimeout(() => { timer = undefined; tui.requestRender(); }, 16); timer.unref(); }
			} else rows = goal;
			rows = Math.max(0, Math.min(body.length, rows));
			if (!next && rows === body.length) { restoreDock?.(); restoreDock = undefined; return lines; }
			let bottom = lines.at(-1)!;
			if (next && !rows && editor.getText().length && width > 2) {
				const size = Math.min(4, width - 2);
				const marker = foregroundAnsi(rgbColor(232, 151, 64), ui.theme.getColorMode()) + "═".repeat(size) + "\x1b[39m";
				bottom = compositeTuiLine(bottom, marker, 2, size, width);
			}
			// Keep native border colours and retry/compaction indicators on every frame.
			return [lines[0], ...(rows ? body.slice(-rows).map((line) => next ? stripTerminalSequences(line) : line) : []), bottom];
		};
		const wrapped = (width: number) => {
			const lines = layout(width);
			if (live) height = lines.length;
			// A non-capturing Pair overlay leaves Pi's editor focused for input routing.
			// Its hardware AND fake cursor belong only to the active composer, not to
			// navigation or a modal's text field. Preserve all other native styling.
			return live && visible() && inactive() ? lines.map((line) => line.replace(/\x1b_pi:(?:c|\/?fc)\x07/g, "")) : lines;
		};
		editor.render = wrapped;
		stopAnimation = () => { live = false; native(); restoreBorder(); if (editor.render === wrapped) editor.render = original; };
		return editor;
	};
	ui.setEditorComponent(factory);
	return {
		keybindings: () => keybindings,
		isCompleting: () => current?.isShowingAutocomplete?.() ?? false,
		height: () => height,
		native: () => reset(),
		dispose() { stopAnimation(); current = undefined; height = undefined; if (ui.getEditorComponent() === factory) ui.setEditorComponent(previous); },
	};
}
