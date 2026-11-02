/** Local, bounded setup suggestions. No model call, assessment or prior-knowledge inference. */
import { randomUUID } from "node:crypto";
import type { Goal, PlanRecord } from "./workspace-model.ts";
export const MAX_SETUP_GOALS = 3;
export function suggestedGoals(intent: string, plan?: Pick<PlanRecord, "goal">): Goal[] {
	const topic = (intent.trim() || plan?.goal.trim() || "").replace(/\s+/g, " ");
	if (!/[\p{L}\p{N}]/u.test(topic)) return [];
	const focus = topic.length > 180 ? `${topic.slice(0, 177)}…` : topic;
	return [`Explain “${focus}” in your own words with a concrete example.`, `Apply “${focus}” to an example and explain how you would check your reasoning.`]
		.map((text) => ({ id: randomUUID(), text, origin: "suggested", status: "active", evidenceIds: [] }));
}
