/** Match Settings' displayed Work without borrowing an unrelated owner for a stale or foreign view. */
import { snapshot } from "../../../app/workspace/queries.ts";
import { showsItem, subjectOf, viewSnapshot, type Ctx } from "../../shell/state.ts";

export function settingsWork(c: Pick<Ctx, "s" | "ctx" | "shell">) {
	if (["work", "learn", "tasks"].includes(c.s.place)) {
		const selected = showsItem(c) ? subjectOf(c) : undefined;
		return selected?.kind === "work" ? viewSnapshot(c)?.works[selected.id] : undefined;
	}
	if (c.s.previewProject || c.s.place === "plan" || c.s.place === "task") return undefined;
	return snapshot(c.ctx.cwd)?.works[c.shell.subject ?? ""];
}
