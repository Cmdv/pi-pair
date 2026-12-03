/** What a request is told of saved conversation, and what pair_read hands over when the model asks.
 * A request gets the last few messages and an index; the rest stays on file until it is needed.
 * Everything here is plain historical data, never instructions or tool authority. */
import { feedbackFor, taught, type Journey } from "../learning/lesson.ts";
import type { Work } from "./work.ts";

export type Message = { who: "You" | "Model"; text: string; time: number; action?: true; step?: string; card?: string; workCard?: string };
/** Messages a brief shows; the most a pair_read page holds; the longest message a brief shows whole; the longest pair_read result. */
export const RECENT = 8, PAGE = 20, CUT = 1200, LIMIT = 16_000;

const speaker = (message: Message) => message.who === "You" ? message.action ? "User (pressed)" : "User" : "Model";
const line = (message: Message, n: number, cut = true) => `#${n} ${speaker(message)}: ${cut && message.text.length > CUT ? `${message.text.slice(0, CUT)}… (cut: pair_read the messages to see it whole)` : message.text}`;
const capped = (text: string) => text.length > LIMIT ? `${text.slice(0, LIMIT)}\n… (cut at ${LIMIT} characters)` : text;

/** The last few messages, numbered so pair_read can page back from them. */
export function recent(messages: Message[]): string {
	if (!messages.length) return "";
	const from = Math.max(0, messages.length - RECENT);
	return [...from ? [`${from} earlier message${from === 1 ? " is" : "s are"} saved but not shown: pair_read what "messages" with before ${from + 1} reads them.`] : [],
		...messages.slice(from).map((message, i) => line(message, from + i + 1))].join("\n");
}

/** Whole messages, oldest first, ending just before message number `before` (default: the latest). */
export function page(messages: Message[], before = messages.length + 1): string {
	const end = Math.min(Math.max(1, before), messages.length + 1) - 1;
	let start = Math.max(0, end - PAGE);
	const lines = messages.slice(start, end).map((message, i) => line(message, start + i + 1, false));
	while (lines.length > 1 && lines.join("\n").length > LIMIT) { lines.shift(); start++; }
	if (!lines.length) return "No saved messages there.";
	return capped([...lines, start ? `Older: pair_read what "messages" with before ${start + 1}.` : "That is the start of this conversation."].join("\n"));
}

const code = (text?: string) => text ? `\n\`\`\`\n${text}\n\`\`\`` : "";
const thread = (messages: Message[], about: (message: Message) => boolean) => {
	const lines = messages.flatMap((message) => about(message) ? [`${speaker(message)}: ${message.text}`] : []);
	return lines.length ? `\nConversation about it:\n${lines.join("\n")}` : "";
};

/** One whole step: its cards, its question and the user's answer, its code checks and what was said on its cards. */
export function stepText(work: Work, journey: Journey, index: number, messages: Message[]): string {
	const step = journey.steps[index];
	if (!step) return `This task's path has ${journey.steps.length} steps.`;
	const state = index < journey.position ? "done" : index === journey.position ? "current" : "not reached yet";
	const parts = [`Step ${index + 1} of ${journey.steps.length}: ${step.title} · ${step.expectation} · ${state}`];
	if (!taught(step) && !step.check && !step.code) parts.push("Not written yet.");
	for (const lesson of step.lessons ?? []) parts.push(`Lesson ${lesson.id}: ${lesson.title}${lesson.body ? `\n${lesson.body}` : ""}\nIts cards: ${lesson.cards.join(", ") || "none"}${lesson.arrived ? ` (added later: ${lesson.arrived.join(", ")})` : ""}`);
	for (const card of step.cards ?? []) parts.push(`Card ${card.id}: ${card.title}${card.at ? ` · ${card.at.path}:${card.at.start_line}-${card.at.end_line}` : ""}\n${card.body}`);
	if (step.check) {
		const chosen = step.check.options.find((option) => option.id === step.check!.attempt?.choice);
		parts.push(`Question ${step.check.id}: ${step.check.text}\n${step.check.options.map((option) => `- ${option.text}${option.id === step.check!.correct ? " (the right answer)" : ""}`).join("\n")}\n${chosen ? `The user chose: ${chosen.text}. ${feedbackFor(step.check)}` : "Not answered yet."}`);
	}
	if (step.code) {
		const guidance = work.cards[step.code.card];
		parts.push([`The user writes (card ${step.code.card})${guidance ? ` · ${guidance.path}:${guidance.start_line}-${guidance.end_line}\n${guidance.text}` : ""}`,
			...step.code.expect ? [`Answer key: ${step.code.expect.join("; ")}`] : [],
			...step.code.attempts.map((attempt, i) => `Check ${i + 1}: ${attempt.state}${attempt.result ? `. ${attempt.result.feedback}` : ""}`)].join("\n"));
	}
	return capped(parts.join("\n\n") + thread(messages, (message) => message.step === step.id));
}

/** One whole card, with the code it is pinned to, its earlier versions and what was said about it. */
export function cardText(work: Work, journey: Journey | undefined, id: string, messages: Message[]): string {
	const about = (message: Message) => message.card === id || message.workCard === id;
	const read = journey?.steps.flatMap((step, i) => (step.cards ?? []).map((card) => ({ card, i }))).find((item) => item.card.id === id);
	if (read) return capped(`Card ${id} in step ${read.i + 1}: ${read.card.title}${read.card.at ? ` · ${read.card.at.path}:${read.card.at.start_line}-${read.card.at.end_line}` : ""}\n${read.card.body}${thread(messages, about)}`);
	const card = work.cards[id];
	if (!card) return `There is no card ${id} in this task.`;
	// Revisions end with the current version.
	const earlier = card.revisions?.at(-1)?.text === card.text ? card.revisions.slice(0, -1) : card.revisions ?? [];
	return capped(`Card ${id} · ${card.kind} · ${card.path}:${card.start_line}-${card.end_line} · ${card.done ? "done" : "open"}\n${card.text}`
		+ `\nPinned on this code when it was written:${code(card.code.text) || " (not available)"}`
		+ (earlier.length ? `\nEarlier versions: ${earlier.length}; the latest before this one said:\n${earlier.at(-1)!.text}` : "")
		+ thread(messages, about));
}
