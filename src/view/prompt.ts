import { CustomEditor, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";

/** Keep the real editor and its geometry; only remove colour/cursor styling while Pair owns the keys. */
export function mutePrompt(ui: ExtensionUIContext, inactive: () => boolean): () => void {
	const previous = ui.getEditorComponent();
	const factory: Parameters<ExtensionUIContext["setEditorComponent"]>[0] = (tui, theme, keys) => {
		const editor = previous ? previous(tui, theme, keys) : new CustomEditor(tui, theme, keys, { embedWorkingStatus: true });
		const render = editor.render.bind(editor);
		editor.render = (width) => {
			const lines = render(width);
			return inactive() ? lines.map((line) => ui.theme.fg("dim", stripTerminalSequences(line))) : lines;
		};
		return editor;
	};
	ui.setEditorComponent(factory);
	return () => { if (ui.getEditorComponent() === factory) ui.setEditorComponent(previous); };
}
