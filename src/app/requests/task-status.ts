/** Display only. Match both the saved task and its request owner, never the cursor. */
import type { WorkRecord } from "../../core/storage/model.ts";
import { contextTask, taskProgressOf } from "../../core/work/presentation.ts";
import { labelOf } from "../../core/work/status.ts";
import type { Run, Runs } from "./run.ts";

export function taskLabel(record: WorkRecord, task?: { id: string; done?: boolean }, runs?: Pick<Runs, "serving" | "pending">, next = false) {
	const context = Object.values(record.contexts).find((item) => contextTask(item) === task?.id && item.binding.kind !== "historical-task");
	const matches = (run?: Run) => !!context && !!run?.open && !run.controller.signal.aborted && !run.scope.route
		&& run.scope.workId === record.id && run.scope.task === task?.id && run.scope.contextId === context.id;
	const running = matches(runs?.serving);
	return labelOf({ progress: taskProgressOf(context?.progress), completed: !!task?.done || context?.progress === "finished" || !task && record.status === "finished",
		running, waiting: running && runs?.serving?.waitingForAnswer, queued: runs?.pending.some(matches), next });
}
