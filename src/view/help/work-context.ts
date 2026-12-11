/** Capture only facts a reader can use. No Shell, lesson answers, source bytes or actions leave this projection. */
import type { PlanRecord, WorkRecord } from "../../core/storage/model.ts";
import { approved } from "../../core/plans/plan.ts";
import { contextTask, projectWork } from "../../core/work/presentation.ts";
import { taskCompleted } from "../../core/work/status.ts";
import { savedReading } from "../pages/learning/steps.ts";
import { viewedContext } from "../shell/presentation.ts";
import type { State } from "../shell/state.ts";

export function workFacts(s: State, record: WorkRecord, plan?: PlanRecord) {
	const address = s.routes?.work, at = address?.workId === record.id ? address.contextId : undefined;
	const browse = s.browseTask?.workId === record.id ? s.browseTask.id : undefined;
	const context = viewedContext(record, at ?? record.selectedContextId, browse);
	const taskId = browse ?? (context && contextTask(context)), tasks = plan?.tasks ?? record.outline ?? [];
	const planned = plan?.tasks.find(task => task.id === taskId);
	const stale = !!(record.planId && !plan || taskId && !tasks.some(task => task.id === taskId) || !browse && !context);
	const reading = !stale && s.place === "learn" && context && (context.lessonPath || context.path)
		? savedReading(projectWork(record, context.id, plan), taskId, s, new Set()) : undefined;
	const selected = reading?.selected, lesson = reading?.lesson;
	const exercise: { approved?: true; implemented?: true; example?: "shown" | "pending" } = selected?.saved?.kind === "try"
		? selected.saved.implemented ? { implemented: true } : selected.saved.approved ? { approved: true } : selected.saved.show ? { example: selected.saved.example ? "shown" : "pending" } : {} : {};
	const key = s.sel?.[s.place] ?? "";
	const pane = s.workCards ? "cards" : s.inPanel ? key.startsWith("cgroup:") ? "cards" : "files"
		: key.startsWith("activity:") ? "activity" : s.listFocus && tasks.length ? "tasks" : undefined;
	return { finished: record.status === "finished", linked: !!record.planId, tasks: tasks.length, stale, taskId,
		pane,
		acceptedTask: planned ? approved(planned) : undefined,
		done: taskCompleted(record, taskId), progress: context?.progress, focus: context?.focus,
		savedPath: !!reading, lesson: lesson && reading && { current: reading.index === reading.position,
			...(taskId && reading.index + 1 === (reading.path?.lessons.length ?? reading.legacy.journey?.steps.length) ? { finalTaskLesson: true } : {}),
			remaining: reading.summary?.remaining ?? 0, taught: !!reading.summary?.taught,
			needsCheck: (context?.lessonPath ?? context?.path)?.approach === "checked" && !reading.steps.some(step => step.kind === "question" || step.kind === "try"),
			...(reading.native ? { native: true } : {}),
			...exercise,
			kind: selected?.kind, done: selected?.done },
	};
}
export type WorkFacts = ReturnType<typeof workFacts>;
