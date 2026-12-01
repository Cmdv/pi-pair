/** Author a single example in its own context with Pair's normal card/history engine. */
import { randomUUID } from "node:crypto";
import { localDelta } from "../../../src/app/workspace/delta.ts";
import type { WorkRecord, LocalContext, PlanRecord } from "../../../src/core/storage/model.ts";
import { addCard, type Card } from "../../../src/core/work/cards.ts";
import { appendHistory, type HistoryEntry } from "../../../src/core/work/history.ts";
import { projectWork } from "../../../src/core/work/presentation.ts";
import type { Work } from "../../../src/core/work/work.ts";
import type { Pin } from "./source.ts";

export function scene(record: WorkRecord, context: LocalContext, plan?: PlanRecord) {
	const before = projectWork(record, context.id, plan);
	const task = before.selection;
	let work: Work = before;
	function say(entry: Omit<HistoryEntry, "id" | "time" | "task"> & { id?: string }) {
		const id = entry.id ?? randomUUID();
		work = appendHistory(work, { ...entry, id, time: Date.now(), task });
		return id;
	}
	function card(kind: Card["kind"], pin: Pin, text: string, step?: string) {
		const added = addCard(work.cards, { task, kind, ...pin.at, text, code: pin.code,
			...(kind === "guidance" ? { files: [pin.at.path], baselines: { [pin.at.path]: pin.digest } } : {}) });
		work = { ...work, cards: added.cards };
		say({ kind: "card", who: "Model", channel: step ? "learn" : "work", step, workCard: added.card.id, text });
		return added.card.id;
	}
	return { task, get work() { return work; }, set work(next: Work) { work = next; }, say, card,
		save() {
			const delta = localDelta(before, work);
			if (delta.path) context.path = delta.path;
			record.history.push(...delta.history ?? []);
			for (const { value } of delta.cards ?? []) record.cards[value.id] = value;
			for (const item of delta.evidence ?? []) record.evidence[item.id] = item;
			context.participates = true; context.progress = "active";
		} };
}
export type Scene = ReturnType<typeof scene>;
