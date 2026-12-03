/** Portable source-presentation paths; absolute targets are restricted to buffer checks and proposed snapshots. */
export function isProjectPath(value: unknown): value is string {
	return typeof value === "string" && !/[\\:\u0000-\u001f]/.test(value)
		&& value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/** Drive-relative, device and root-relative Windows spellings are not absolute file identities. */
export function isBufferPath(value: unknown, platform = process.platform): value is string {
	if (isProjectPath(value)) return true;
	if (typeof value !== "string" || /[\u0000-\u001f]/.test(value)) return false;
	return platform === "win32"
		? /^(?:[a-z]:[/\\]|[/\\]{2}[^/\\]+[/\\][^/\\]+)/i.test(value) && !/^[/\\]{2}[?.][/\\]/.test(value)
		: value.startsWith("/");
}
