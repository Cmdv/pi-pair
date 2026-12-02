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
	const route = record.route, choices = route?.tasks.map(task => route.status === "draft" ? s.routeFocus?.[task.taskId] ?? task.focus : task.focus) ?? [];
	const reading = !stale && s.place === "learn" && context && (context.lessonPath || context.path)
		? savedReading(projectWork(record, context.id, plan), taskId, s, new Set()) : undefined;
	const selected = reading?.selected, lesson = reading?.lesson;
	const key = s.sel?.[s.place] ?? "";
	const pane = s.workCards ? "cards" : s.inPanel ? key.startsWith("cgroup:") ? "cards" : "files"
		: key.startsWith("activity:") ? "activity" : s.listFocus && tasks.length ? "tasks" : undefined;
	return { finished: record.status === "finished", linked: !!record.planId, tasks: tasks.length, stale, taskId,
		onSetup: s.place === "work" && !s.workTask && record.profile.learning.enabled, pane,
		acceptedTask: planned ? approved(planned) : undefined,
		done: taskCompleted(record, taskId), progress: context?.progress, focus: context?.focus,
		route: route && { status: route.status, stale: !!plan && route.planRevision !== plan.revision, learn: choices.filter(choice => choice === "learn").length, build: choices.filter(choice => choice === "build").length },
		savedPath: !!reading, lesson: lesson && reading && { current: reading.index === reading.position,
			remaining: reading.summary?.remaining ?? 0, taught: !!reading.summary?.taught,
			needsCheck: (context?.lessonPath ?? context?.path)?.approach === "checked" && !reading.steps.some(step => step.kind === "question" || step.kind === "try"),
			kind: selected?.kind, done: selected?.done },
	};
}
export type WorkFacts = ReturnType<typeof workFacts>;
