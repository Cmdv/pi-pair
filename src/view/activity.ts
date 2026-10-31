/** Description for the conversation's one transient trailing activity row; never stored as history. */
import { safeText } from "./paint.ts";
import { pageKey } from "./routing.ts";
import { showsItem, workDetail, type Ctx } from "./state.ts";

export function liveActivity(c: Ctx): string | undefined {
	const { s, shell, ctx } = c, run = shell.runs.serving;
	const key = s.place === "work" && workDetail(c) ? "work"
		: (s.place === "plan" && showsItem(c) || s.place === "task") ? pageKey(s.place, s.task) : undefined;
	if (!key || !run?.open || run.home.key !== key || run.scope.subject !== shell.subject) return;
	if (key === "work" && run.scope.task !== shell.selectedTask(ctx.cwd)?.id) return;
	const text = shell.conversation.activity(run.home, run.scope)?.text
		?? (run.purpose === "plan" && run.scope.step === "approve" ? "Building task…" : "Working…");
	// Tool arguments may contain terminal controls or multiline commands; display only one safe line.
	return safeText(text).replace(/\s+/g, " ").trim();
}
