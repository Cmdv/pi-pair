/** Display projection shared by an owned Work and passive browsing. Never reconstruct tool calls or send these diffs to the model. */
import type { Said } from "./conversation.ts";
import type { Home } from "./requests/routing.ts";
import { historyFor } from "../core/work/history.ts";
import type { Work } from "../core/work/work.ts";

export const fileChangeId = (request: string, call: string) => `${request}:file:${call}`;

export function savedWorkChat(work: Work, key: "work" | "learn"): Said[] {
	const home: Home = { key, place: key, label: key === "work" ? "Work" : "Learning" };
	return historyFor(work, key, work.selection).map((item): Said => {
		const row = { id: item.id, who: item.who, text: item.text, time: item.time, home };
		if (item.kind === "file-change" && item.change) return { ...row, kind: "tool", toolName: item.change.tool, toolState: "success", change: item.change, card: item.workCard };
		return { ...row, kind: "said", ...(item.kind === "question" ? { question: true } : {}), ...(item.report ? { report: item.report } : {}),
			...(item.kind === "card" ? { workCard: item.workCard } : {}),
			...(item.card ? { card: item.card } : key === "work" && item.workCard && item.kind !== "card" ? { card: item.workCard } : {}),
			...(item.check && item.workCard && !item.card ? { card: item.workCard } : item.check ? { check: item.check } : {}) };
	});
}
