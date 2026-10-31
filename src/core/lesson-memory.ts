/** Compact proposals from real local lesson evidence. No raw evidence is written globally. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { sha256 } from "./hash.ts";
import { journeyFor, reasoningFor } from "./lesson.ts";
import { validateObservationDraft, type ObservationDraft } from "./memory.ts";
import type { Work } from "./work.ts";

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
	const history = work.history ?? [], result: LessonEvidence[] = [];
	for (const entry of reasoningFor(work, task).filter((entry) => !entry.check)) result.push({ id: entry.id, kind: "reasoning", observedAt: new Date(entry.time).toISOString(), fingerprint: digest(entry), text: entry.text });
	for (const step of journeyFor(work, task)?.steps ?? []) {
		const check = step.check, answer = check?.attempt && history.find((entry) => entry.id === `${check.id}:answer` && entry.channel === "learn" && entry.task === task && entry.step === step.id && entry.check === check.id && entry.who === "You" && !entry.action);
		if (check?.attempt && answer) result.push({ id: answer.id, kind: "question", outcome: check.attempt.correct ? "demonstrated" : "difficulty", observedAt: new Date(answer.time).toISOString(), fingerprint: digest([answer, check.attempt, check.options, check.correct]), text: answer.text });
		for (const attempt of step.code?.attempts ?? []) {
			const entry = history.find((entry) => entry.id === `${attempt.id}:result` && entry.channel === "learn" && entry.task === task && entry.step === step.id && entry.check === attempt.id && entry.note === step.code!.note);
			if (!entry || !work.notes[step.code!.note] || !["passed", "failed"].includes(attempt.state) || !attempt.result) continue;
			result.push({ id: entry.id, kind: "code", outcome: attempt.state === "passed" ? "demonstrated" : "difficulty", observedAt: new Date(entry.time).toISOString(), fingerprint: digest([entry, attempt]), text: `${step.title}\n${entry.text}` });
		}
	}
	return result;
}
export function proposeObservation(work: Work, task: string | undefined, lessonIdentity: string, proposal: MemoryProposal) {
	if (!Value.Check(memoryProposalSchema, proposal)) throw new Error("Invalid compact memory proposal.");
	const evidence = memoryEvidence(work, task).find((entry) => entry.id === proposal.evidence);
	if (!evidence) throw new Error("Use real saved user reasoning, a submitted question or a settled code result in this lesson task.");
	if (evidence.kind === "reasoning" ? !["reasoning", "self-report"].includes(proposal.kind) : evidence.kind !== proposal.kind || evidence.outcome !== proposal.outcome) throw new Error("The proposal must preserve the actual evidence kind and assessment outcome.");
	const draft: ObservationDraft = { concept: proposal.concept, context: proposal.context, summary: proposal.summary, kind: proposal.kind, outcome: proposal.outcome,
		assistance: "unknown", observedAt: evidence.observedAt, source: { lesson: digest([lessonIdentity, task ?? null]), evidence: digest(evidence.id) } };
	validateObservationDraft(draft);
	return { draft, evidence };
}
