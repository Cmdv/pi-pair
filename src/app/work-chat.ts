/** Display projection shared by an owned Work and passive browsing. Never reconstruct tool calls or expose old inline patches. */
import type { Said } from "./conversation.ts";
import type { Home } from "./requests/routing.ts";
import { historyFor } from "../core/work/history.ts";
import type { WorkView } from "../core/work/presentation.ts";

export const fileChangeId = (request: string, call: string) => `${request}:file:${call}`;

export function savedWorkChat(work: WorkView, key: "work" | "learn" | "route"): Said[] {
	const setup = key === "route", home: Home = { key, place: setup ? "work" : key, label: setup ? "Learning setup" : key === "work" ? "Work" : "Learning" };
	const history = setup ? (work.origin?.record.history ?? work.history ?? []).filter((item) => item.channel === "route") : historyFor(work, key, work.selection);
	return history.map((item): Said => {
		const scoped = !!(item.step || item.lesson || item.card), owner = work.origin;
		const row = { id: item.id, who: item.who, text: item.text, time: item.time, home: { ...home, ...(owner ? { subject: owner.record.id, contextId: owner.contextId } : {}), ...(scoped ? { pathId: work.lessonPath?.id ?? owner?.record.contexts[owner.contextId].path?.id } : {}) }, ...(item.step ? { step: item.step } : {}), ...(item.lesson ? { lesson: item.lesson } : {}) };
		if (item.kind === "file-change" && item.change) return { ...row, kind: "tool", toolName: item.change.tool, toolState: "success", card: item.workCard };
		return { ...row, kind: "said", ...(item.kind === "question" ? { question: true } : {}), ...(item.report ? { report: item.report } : {}),
			...(item.kind === "card" ? { workCard: item.workCard } : {}),
			...(item.card ? { card: item.card } : item.workCard && item.kind !== "card" ? { card: item.workCard } : {}),
			...(item.check && item.workCard && !item.card ? { card: item.workCard } : item.check ? { check: item.check } : {}) };
	});
}
