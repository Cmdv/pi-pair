/** Pair request authority is part of the permission gate, never a competing approval UI. */
import type { Settings } from "../core/work/profile.ts";
import type { Purpose, Run } from "../app/requests/run.ts";

export const PERMISSION_GUIDANCE = "Tool permissions and edit/write diff decisions are handled by the permission system. Do not ask for that authorization again in pair_ask or chat; use questions for decisions about the work.";

export const READ_TOOLS = ["read", "grep", "find", "ls"];
/** billion-context's context tools. Available everywhere except Check my changes, whose few messages have nothing to fold. */
export const CONTEXT_TOOLS = ["compress", "acp_status"];
export const PAIR_TOOLS = ["pair_ask", "pair_card", "pair_report", "pair_read_task", "pair_read", "pair_plan_write", "pair_plan_reorder", "pair_add_tasks", "pair_lesson", "pair_route"];
const EDIT_TOOLS = ["edit", "write"];
export const nativeChat = (run?: Run) => run?.purpose === "ordinary" && run.home.key === "talk";
const BY_PURPOSE: Record<Purpose, string[]> = {
	plan: ["pair_plan_write", "pair_plan_reorder", "pair_add_tasks", "pair_read_task", "pair_read", "pair_ask"],
	work: [...EDIT_TOOLS, "pair_report", "pair_read_task", "pair_read", "pair_ask", "pair_card", "pair_add_tasks"],
	guide: ["pair_card", "pair_read_task", "pair_read", "pair_ask", "pair_add_tasks", "pair_lesson", "pair_route"],
	feedback: ["pair_card", "pair_read_task", "pair_read", "pair_ask"],
	progress: ["pair_read_task", "pair_read"],
	ordinary: ["pair_ask", "pair_add_tasks"],
};

/** Rechecked after waiting and immediately before writing. A grant never revives a closed or user-driver request. */
export function refusal(run: Run | undefined, tool: string, driver: Settings["driver"], outside = false): string | undefined {
	if (tool === "pair_add_tasks" && (!run?.append || run.binding?.operation !== "append" || run.scope.step !== "append")) return "Append needs an explicit addition request bound to this operation; the current page or driver grants nothing.";
	if (run?.append && ![...READ_TOOLS, "pair_read_task", "pair_read", "pair_ask", "pair_add_tasks"].includes(tool)) return "This append-only operation cannot edit source, rewrite a Plan, change Work or start another task.";
	if (run?.codeCheck && run.purpose === "feedback" && CONTEXT_TOOLS.includes(tool)) return "Check my changes has only its own short brief; there is no context to manage. Record the verdict with pair_lesson action assess.";
	if (tool === "bash" && run?.codeCheck && run.purpose === "feedback") return "Check my changes assesses the supplied saved snapshots; shell commands are not available in this assessment.";
	if (nativeChat(run)) {
		if (!run!.open) return "This request has ended; send another message before anything more can change.";
		if (!PAIR_TOOLS.includes(tool)) return undefined;
	}
	if (outside && !run) return "This tool call does not belong to a Pair request, so only reading is available.";
	if (outside && run && !run.open) return "This request has ended; send another message before using extension tools.";
	if (READ_TOOLS.includes(tool) || outside) return undefined;
	if (!run) return "This tool call does not belong to a Pair request, so only reading is available.";
	if (!BY_PURPOSE[run.purpose].includes(tool) && !(tool === "pair_card" && run.scope.workCard) && !(tool === "pair_lesson" && run.purpose === "feedback" && run.codeCheck)) {
		return EDIT_TOOLS.includes(tool) ? "The model cannot edit files for this request; explain or suggest the change instead." : `${tool} is not available for this kind of request.`;
	}
	if (tool === "pair_route" && !run.scope.route) return "Only an explicit learning-route request can propose a route.";
	if (run.scope.route && !["pair_route", "pair_ask", "pair_read_task", "pair_read"].includes(tool)) return "A learning-route request only reads, asks and proposes the route; teaching starts inside a task.";
	if (run.scope.step === "reorder" && (tool === "pair_plan_write" || tool === "pair_add_tasks")) return "This explicit reorder request may only move existing task IDs; use pair_plan_reorder.";
	if (tool === "pair_plan_write" && run.scope.step === "append") return "This request can only append new tasks; existing plan content cannot change.";
	if (tool === "pair_add_tasks" && run.purpose === "plan" && run.scope.step !== "append") return "Add task needs its own explicit request; ordinary Plan drafting does not grant batch addition authority.";
	if (tool === "pair_read_task" || tool === "pair_read") return undefined;
	if (!run.open) return "This request has ended or its work was handed back; the user must send another before anything more can change.";
	if (EDIT_TOOLS.includes(tool) && (run.settings.driver !== "model" || driver !== "model")) return "The user is writing the code; suggest the change instead of making it.";
	return undefined;
}
