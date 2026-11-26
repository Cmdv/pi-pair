/** Display names come only from the authenticated handshake, never launch hints. */
export function editorName(editor?: string): string {
	return /^VS Code(?:\s|$)/i.test(editor ?? "") ? "VS Code" : /^emacs(?:\s|$)/i.test(editor ?? "") ? "Emacs" : "your editor";
}

export function reconnectEditor(editor?: string): string {
	const name = editorName(editor);
	return name === "VS Code" ? 'Run "Pi Pair: Start" in VS Code to reconnect.'
		: name === "Emacs" ? "Run M-x pi-pair in Emacs to reconnect."
		: "Restart Pi from your editor's Pair command to reconnect.";
}

export function editorProblem(editor: string | undefined, message: string): string {
	if (/^(?:VS Code|Emacs|Your editor):/.test(message)) return message;
	const detail = message.replace(/ Restart Pi from your editor's Pair command to reconnect\./g, "").replace(/, then restart Pi from your editor's Pair command\./g, ".");
	return `${editorName(editor) === "your editor" ? "Your editor" : editorName(editor)}: ${detail} ${reconnectEditor(editor)}`;
}
