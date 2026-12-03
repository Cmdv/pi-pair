/** Compact proposals from real local lesson evidence. No raw evidence is written globally. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { sha256 } from "../files/hash.ts";
import { journeyFor, reasoningFor } from "../learning/lesson.ts";
import { validateObservationDraft, type ObservationDraft } from "./memory.ts";
import type { Work } from "../work/work.ts";
import type { WorkView } from "../work/presentation.ts";

export const memoryProposalSchema = Type.Object({
	evidence: Type.String({ minLength: 1 }),
	concept: Type.String({ minLength: 1, maxLength: 100 }),
	context: Type.String({ minLength: 1, maxLength: 200 }),
	summary: Type.String({ minLength: 1, maxLength: 600 }),
	kind: Type.Union([Type.Literal("self-report"), Type.Literal("reasoning"), Type.Literal("question"), Type.Literal("code")]),
	outcome: Type.Union([Type.Literal("reported"), Type.Literal("demonstrated"), Type.Literal("difficulty")]),
}, { additionalProperties: false });
export type MemoryProposal = Static<typeof memoryProposalSchema>;
export type LessonEvidence = { id: string; kind: "reasoning" | "question" | "code"; outcome?: "demonstrated" | "difficulty"; observedAt: string; fingerprint: string; text: string };
const digest = (value: unknown) => sha256(Buffer.from(JSON.stringify(value)));
export function memoryEvidence(work: Work, task?: string): LessonEvidence[] {
	const origin = (work as WorkView).origin;
	if (origin) {
		const { record, contextId } = origin;
		return Object.values(record.evidence).filter((evidence) => evidence.contextId === contextId && (evidence.kind === "reasoning" || evidence.kind === "question" || evidence.kind === "code" && (evidence.authorship === "user" || evidence.authorship === "mixed" && !!evidence.contribution?.trim()))).flatMap((evidence): LessonEvidence[] => {
			const entry = record.history.find((entry) => entry.id === evidence.historyId && entry.contextId === contextId);
			if (!entry) return [];
			const step = record.contexts[contextId].path?.steps.find((step) => step.id === evidence.step), attempt = step?.code?.attempts.find((attempt) => attempt.id === evidence.check);
			if (evidence.kind === "code" && (!attempt || !["passed", "failed"].includes(attempt.state) || !record.cards[step!.code!.card])) return [];
			return [{ id: evidence.id, kind: evidence.kind as LessonEvidence["kind"], ...(evidence.kind !== "reasoning" ? { outcome: evidence.outcome as "demonstrated" | "difficulty" } : {}), observedAt: new Date(entry.time).toISOString(), fingerprint: digest([evidence, entry, attempt ?? step?.check?.attempt]), text: evidence.kind === "code" ? `Saved code assessment · ${evidence.authorship}-attributed · assistance ${evidence.assistance}\n${evidence.contribution ? `Identified learner contribution: ${evidence.contribution}\n` : ""}${entry.text}` : entry.text }];
		});
	}
	// Pure engine callers have genuine reasoning/questions, but no captured artifact attribution.
	const history = work.history ?? [], result: LessonEvidence[] = [];
	for (const entry of reasoningFor(work, task).filter((entry) => !entry.check)) result.push({ id: entry.id, kind: "reasoning", observedAt: new Date(entry.time).toISOString(), fingerprint: digest(entry), text: entry.text });
	for (const step of journeyFor(work, task)?.steps ?? []) {
		const check = step.check, answer = check?.attempt && history.find((entry) => entry.id === `${check.id}:answer` && entry.channel === "learn" && entry.task === task && entry.step === step.id && entry.check === check.id && entry.who === "You" && !entry.action);
		if (check?.attempt && answer) result.push({ id: answer.id, kind: "question", outcome: check.attempt.correct ? "demonstrated" : "difficulty", observedAt: new Date(answer.time).toISOString(), fingerprint: digest([answer, check.attempt, check.options, check.correct]), text: answer.text });

	}
	return result;
}
export function proposeObservation(work: Work, task: string | undefined, lessonIdentity: string, proposal: MemoryProposal) {
	if (!Value.Check(memoryProposalSchema, proposal)) throw new Error("Invalid compact memory proposal.");
	const evidence = memoryEvidence(work, task).find((entry) => entry.id === proposal.evidence);
	if (!evidence) throw new Error("Use real saved user reasoning, a submitted question or an attributed settled learner-code result in this Work/context.");
	if (evidence.kind === "reasoning" ? !["reasoning", "self-report"].includes(proposal.kind) : evidence.kind !== proposal.kind || evidence.outcome !== proposal.outcome) throw new Error("The proposal must preserve the actual evidence kind and assessment outcome.");
	const draft: ObservationDraft = { concept: proposal.concept, context: proposal.context, summary: proposal.summary, kind: proposal.kind, outcome: proposal.outcome,
		assistance: "unknown", observedAt: evidence.observedAt, source: { lesson: digest([lessonIdentity, task ?? null]), evidence: digest(evidence.id) } };
	validateObservationDraft(draft);
	return { draft, evidence };
}
