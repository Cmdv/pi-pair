/** Shared, actionable copy at user-facing boundaries. Detailed tool diagnostics stay with the request. */
export const changedMessage = () => "This changed while you were looking at it. Please review it and try again.";
export const busyMessage = () => "Pi is still working. Wait for it to finish, or press Ctrl+C to stop it, then try again.";
export function userMessage(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	if (/^(?:VS Code|Emacs|Your editor):/.test(message)) return message;
	if (/^Finish or stop\b|^Wait for .*finish changing\b/.test(message)) return busyMessage();
	if (message.startsWith("This Work's selected task changed.")) return "The active task changed in this Work. Reopen the Work from Home, then choose the task and send again.";
	if (/\bchanged\b/.test(message)) return changedMessage();
	if (/^(?:The |This )?(?:selected |chosen |current )?(?:Plan|Work|task|item|learning card|Work card)\b.*no longer (?:exists|available|here)/i.test(message))
		return "This was deleted or moved. Choose it again from Home.";
	return message;
}
