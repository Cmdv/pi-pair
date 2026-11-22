/** Completion and acknowledgement use captured conversation identities, never the current execution owner. */
import type { Run } from "../../app/requests/run.ts";
import { unreadKey, type Home } from "../../app/requests/routing.ts";
import type { State } from "./state.ts";
import type { Workspace } from "../../core/storage/model.ts";
import { stepOfCard } from "../../core/learning/lesson.ts";

export function replyHome({ home, scope }: Pick<Run, "home" | "scope">): Home {
	if (home.key === "talk") return home;
	return { ...home, subject: scope.subject, contextId: scope.contextId, card: scope.card ?? scope.workCard };
}

/** Questions may open at their destination, never over a different task or a draft elsewhere. */
export function atQuestion(s: State, target: Home, home: Home) {
	if (s.previewProject) return false;
	if (target.key === "route") return s.place === "work" && !s.listing.work && !s.workTask && s.routes?.work?.workId === target.subject;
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
	if (home.key === "route") return work.profile.learning.enabled && work.route?.status !== "accepted" && work.route?.status !== "skipped";
	const context = home.contextId && work.contexts[home.contextId];
	return !!context && (!home.card || (home.key === "learn" ? stepOfCard(context.path, home.card) >= 0 : work.cards[home.card]?.contextId === context.id));
}

/** Work and Learning render both channels in the same task/card conversation. */
export function acknowledgeReply(unread: Set<string>, home: Home, replyHomes?: Map<string, Home>) {
	const keys = [unreadKey(home)];
	if (home.key === "work" || home.key === "learn") keys.push(unreadKey({ ...home, key: home.key === "work" ? "learn" : "work" }));
	for (const key of keys) { unread.delete(key); replyHomes?.delete(key); }
}
