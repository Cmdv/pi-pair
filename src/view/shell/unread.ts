/** Completion and acknowledgement use captured conversation identities, never the current execution owner. */
import type { Run } from "../../app/requests/run.ts";
import { pageKey, unreadKey, type Home } from "../../app/requests/routing.ts";
import type { State } from "./state.ts";
import type { Workspace } from "../../core/storage/model.ts";
import { referenceIds } from "../../core/learning/subjects.ts";
import { findLesson, stepOfCard } from "../../core/learning/lesson.ts";

export function replyHome({ home, scope }: Pick<Run, "home" | "scope">): Home {
	if (home.key === "talk") return home;
	return { ...home, subject: scope.subject, contextId: scope.contextId, pathId: scope.pathId, card: scope.card ?? scope.workCard, ...(scope.stepId ? { stepId: scope.stepId } : {}), ...(scope.lesson ? { lesson: scope.lesson } : {}) };
}

/** Questions may open at their destination, never over a different task or a draft elsewhere. */
export function atQuestion(s: State, target: Home, home: Home) {
	if (s.previewProject) return false;
	if (target.key === "route") return s.place === "work" && !s.workTask && s.routes?.work?.workId === target.subject;
	return s.place === target.place && unreadKey(target) === unreadKey(home);
}

/** A reply is no longer actionable if its saved destination is gone or its setup is settled. */
export function pendingDestination(state: Workspace, home: Home): boolean {
	if (home.key === "talk") return true;
	if (!home.subject) return false;
	if (home.place === "plan" || home.place === "task") {
		const plan = state.plans[home.subject];
		return !!plan && (home.key === "plan" || plan.tasks.some((task) => home.key === `task:${task.id}`));
	}
	const work = state.works[home.subject];
	if (!work) return false;
	if (home.key === "route") return work.profile.learning.enabled;
	const context = home.contextId && work.contexts[home.contextId];
	if (!context) return false;
	if (home.key !== "learn") return !home.card || work.cards[home.card]?.contextId === context.id;
	if (context.lessonPath) {
		if (home.pathId && home.pathId !== context.lessonPath.id) return false;
		const lessons = context.lessonPath.lessons.filter((lesson) => !home.lesson || lesson.id === home.lesson);
		if (!lessons.length) return false;
		const steps = lessons.flatMap((lesson) => lesson.steps);
		if (home.reference) return !!home.stepId && !!home.card && referenceIds(work, context.id, home.stepId).includes(home.card);
		if (home.card) return steps.some((step) => (!home.stepId || step.id === home.stepId) && step.kind === "try" && step.check.card === home.card);
		return !home.stepId || steps.some((step) => step.id === home.stepId);
	}
	if (home.reference) return !!home.stepId && !!home.card && referenceIds(work, context.id, home.stepId).includes(home.card);
	if (home.card) return stepOfCard(context.path, home.card) >= 0;
	if (home.lesson) return !!findLesson(context.path, home.lesson);
	return !home.stepId || !!context.path?.steps.some((step) => step.id === home.stepId);
}

/** The Plan chat combines the Plan-wide thread and just the displayed task, even on a passive preview. */
export function displayedReplies(s: State, home: Home, planId?: string) {
	return [...s.replyHomes.values()].filter(target => {
		if (planId) return target.subject === planId && (target.key === "plan" || target.key === `task:${s.task}`);
		if (home.key !== pageKey(s.place, s.task)) return false;
		return unreadKey(target) === unreadKey(home) || (home.key === "work" || home.key === "learn")
			&& unreadKey(target) === unreadKey({ ...home, key: home.key === "work" ? "learn" : "work" });
	});
}

/** Work and Learning render both channels in the same task/card conversation. */
export function acknowledgeReply(unread: Set<string>, home: Home, replyHomes?: Map<string, Home>) {
	const keys = [unreadKey(home)];
	if (home.key === "work" || home.key === "learn") keys.push(unreadKey({ ...home, key: home.key === "work" ? "learn" : "work" }));
	for (const key of keys) { unread.delete(key); replyHomes?.delete(key); }
}
