/** Description for the conversation's one transient trailing activity row; never stored as history. */
import { safeText } from "../theme/paint.ts";
import { pageKey } from "../../app/requests/routing.ts";
import { showsItem, workDetail, type Ctx } from "../shell/state.ts";

export function liveActivity(c: Ctx): string | undefined {
	const { s, shell, ctx } = c, run = shell.runs.serving;
	// A Work task's page shows its Work and Learning conversations together, in either mode.
	const keys = s.place === "learn" || s.place === "work" && workDetail(c) ? ["work", "learn"]
		: (s.place === "plan" && showsItem(c) || s.place === "task") ? [pageKey(s.place, s.task)] : [];
	if (!run?.open || !keys.includes(run.home.key) || run.scope.subject !== shell.subject) return;
	if ((run.home.key === "work" || run.home.key === "learn") && run.scope.task !== shell.selectedTask(ctx.cwd)?.id) return;
	const text = shell.conversation.activity(run.home, run.scope)?.text
		?? (run.purpose === "plan" && run.scope.step === "approve" ? "Building task…" : run.codeCheck ? "Checking your saved code…" : run.scope.write ? "Writing the next step…" : "Working…");
	// Tool arguments may contain terminal controls or multiline commands; display only one safe line.
	return safeText(text).replace(/\s+/g, " ").trim();
}
