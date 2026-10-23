/** Pair questions, each with likely answers and a typed Other. */
import { Type, type Static } from "typebox";
import type { ExtensionUIContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import { Input, Key, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type TUI } from "@earendil-works/pi-tui";
import { OPTIONS, pageFrame, type PagePresentation } from "./menu.ts";

export const QUESTION_TITLE = "Pair question";
export const QUESTION_GUIDANCE = "Use pair_ask for real user decisions or explicit authorization while Pair's interactive question UI is available, including authorization needed under the testing style. "
	+ "Wait for a required answer before dependent work; never infer agreement from silence or hide a required question at the end of a reply. "
	+ "Inspect code instead of asking what it can answer. Do not re-ask settled decisions, manufacture filler options or open dialogs for rhetorical questions. "
	+ "Give distinct options with the model's recommendation first; the user can also type an answer or skip. "
	+ "An answer covers only the stated decision: it does not approve a task, grant tool permissions, switch a profile or authorize unrelated edits or tests. "
	+ "On skip/cancel, do not reopen the question in chat or another Pair call. If essential, state the specific blocked action and wait for fresh user instructions; "
	+ "otherwise state only a low-risk assumption within existing authority. Without an interactive question surface, explain the limitation and ask one clearly labelled Pair question in text; "
	+ "do not claim a dialog or banner appeared.";
export const OTHER = "Other…";
const RECOMMENDED = " (recommended)";

/** Options as the developer sees them: the first is the model's recommendation, so it says so. */
export const labelled = (options: string[]) =>
	options.map((text, i) => i === 0 && !/recommend|\((current|proposed)\)$/i.test(text) ? text + RECOMMENDED : text);
/** The option behind a label, so an answer reads back as the model wrote it. */
export const chosen = (text: string) => text.endsWith(RECOMMENDED) ? text.slice(0, -RECOMMENDED.length) : text;

export const askParameters = Type.Object({
	questions: Type.Array(
		Type.Object({
			label: Type.String({ minLength: 1, maxLength: 16, description: "A word or two naming the question, shown on its tab" }),
			question: Type.String({ minLength: 1, description: "One short question" }),
			// Short enough to read on one line in a dialog, where each option is one row.
			options: Type.Array(Type.String({ minLength: 1, maxLength: 80 }), { minItems: 2, maxItems: 5, description: "Real, distinct answers (no filler) of a few words each, the model's recommendation first; the user can also type an answer" }),
		}, { additionalProperties: false }),
		{ minItems: 1, maxItems: 5 },
	),
}, { additionalProperties: false });

export type Question = Static<typeof askParameters>["questions"][number] & { closed?: boolean };
export type Answer = { answer: string; typed: boolean };
/** One entry per question, in order: null when the developer skipped it. */
export type Answers = (Answer | null)[];

/** Ask each question in turn, stopping at the first one the developer dismisses: for frontends without tabs. */
export async function askEach(ui: Pick<ExtensionUIContext, "select" | "input">, questions: Question[], signal?: AbortSignal, title?: string): Promise<Answers> {
	const answers: Answers = questions.map(() => null);
	for (const [i, { question, options, closed }] of questions.entries()) {
		if (signal?.aborted) return questions.map(() => null);
		if (closed && !options.length) continue;
		const heading = title ? `${title}\n${question}` : question;
		const choice = options.length ? await ui.select(heading, [...labelled(options), ...(closed ? [] : [OTHER])], { signal }) : OTHER;
		if (signal?.aborted) return questions.map(() => null);
		if (choice === OPTIONS) break; // An editor asking for Options over a menu is not an answer.
		const typed = !closed && choice === OTHER;
		const answer = typed ? (await ui.input(heading, "User answer", { signal }))?.trim() : choice && chosen(choice);
		if (signal?.aborted) return questions.map(() => null);
		if (!answer) break;
		answers[i] = { answer, typed };
	}
	return answers;
}

const SUBMIT = ["Submit answers", "Cancel"];

/** Ask in Pi's terminal UI: a tab per question, then a Submit tab; Esc or SIGNAL skips them all. */
export function askTabs(ui: Pick<ExtensionUIContext, "custom">, questions: Question[], signal?: AbortSignal, title?: string, page?: PagePresentation): Promise<Answers> {
	const build = (tui: TUI, theme: Theme, _keybindings: KeybindingsManager, done: (answers: Answers) => void) => {
		// A choice-only tab opens on its first option, so Submit keeps what is shown rather than skipping it.
		const answers: Answers = questions.map(({ closed, options }) => closed && options.length ? { answer: options[0], typed: false } : null);
		const tabbed = questions.length > 1;
		let tab = 0, row = 0;
		let typing: Input | undefined;
		let focused = false, finished = false;
		const finish = (result: Answers) => { if (finished) return; finished = true; signal?.removeEventListener("abort", cancel); done(result); };
		const cancel = () => finish(questions.map(() => null));
		signal?.addEventListener("abort", cancel, { once: true });
		if (signal?.aborted) queueMicrotask(cancel);
		const rows = () => tab < questions.length ? [...labelled(questions[tab].options), ...(questions[tab].closed ? [] : [OTHER])] : SUBMIT;
		const go = (next: number) => {
			tab = (next + questions.length + 1) % (questions.length + 1);
			const answer = answers[tab];
			row = !answer ? 0 : answer.typed ? questions[tab].options.length : questions[tab].options.indexOf(answer.answer);
		};
		const answer = (text: string, typed: boolean) => {
			answers[tab] = { answer: text, typed };
			if (tabbed) go(tab + 1);
			else finish(answers);
		};
		return {
			get focused() { return focused; },
			set focused(value: boolean) { focused = value; if (typing) typing.focused = value; },
			invalidate() { typing?.invalidate(); },
			dispose() { finished = true; signal?.removeEventListener("abort", cancel); if (typing) typing.focused = false; },
			handleInput(data: string) {
				if (finished) return;
				if (typing) typing.handleInput(data);
				else if (matchesKey(data, Key.escape)) return cancel();
				else if (tabbed && (matchesKey(data, Key.tab) || matchesKey(data, Key.right))) go(tab + 1);
				else if (tabbed && (matchesKey(data, Key.shift("tab")) || matchesKey(data, Key.left))) go(tab - 1);
				else if (matchesKey(data, Key.up)) row = (row + Math.max(1, rows().length) - 1) % Math.max(1, rows().length);
				else if (matchesKey(data, Key.down)) row = (row + 1) % Math.max(1, rows().length);
				else if (matchesKey(data, Key.enter)) {
					if (tab === questions.length) return row === 0 ? finish(answers) : cancel();
					if (row < questions[tab].options.length) answer(questions[tab].options[row], false);
					else if (!questions[tab].closed) {
						typing = new Input({ prompt: "User answer: " });
						typing.focused = focused;
						const previous = answers[tab];
						// Typed in, not setValue, so the cursor ends up after it.
						if (previous?.typed) typing.handleInput(previous.answer);
						typing.onEscape = () => { typing = undefined; };
						typing.onSubmit = (text) => { typing = undefined; if (text.trim()) answer(text.trim(), true); };
					}
				}
				tui.requestRender();
			},
			render(width: number) {
				const question = questions[tab];
				const tabs = [...questions.map(({ label }, i) => `${answers[i] ? "☒" : "☐"} ${label}`), "✔ Submit"].map((text, i) => i === tab
					? theme.bg("selectedBg", theme.fg("text", ` ${text} `))
					: theme.fg(answers[i] || i === questions.length ? "text" : "muted", ` ${text} `));
				const review = question ? [] : [...questions.map(({ label }, i) =>
					`${theme.fg("muted", `${label}:`)} ${answers[i]?.answer ?? theme.fg("warning", "skipped")}`), ""];
				const current = answers[tab];
				const options = rows().map((text, i) => {
					const typed = current?.typed && i === question.options.length ? ` ${current.answer}` : "";
					return i === row ? theme.fg("accent", `❯ ${i + 1}. ${text}${typed}`) : `  ${i + 1}. ${text}${typed}`;
				});
				const hint = typing ? "Enter to answer · Esc to go back" : `Enter to select · ${tabbed ? "Tab/←→ to navigate · " : ""}Esc to cancel`;
				if (page) {
					const tabLine = `← ${tabs.join(" ")} →`;
					const heading = [...(title ? [theme.bold(truncateToWidth(title.replace(/^Pair(?= ›|$)/, "Home"), width))] : []),
						...(tabbed ? [visibleWidth(tabLine) <= width ? tabLine : `← ${tabs[tab]} →`] : []),
						theme.bold(question?.question ?? "Check user answers"), ""].flatMap((line) => wrapTextWithAnsi(line, width));
					const body = [...review, ...options, "", ...(typing?.render(width) ?? [])].flatMap((line) => wrapTextWithAnsi(line, width));
					const selected = typing ? body.length - 1 : [...review, ...options.slice(0, row)].flatMap((line) => wrapTextWithAnsi(line, width)).length;
					return pageFrame(width, tui.terminal.rows, theme, heading, body, selected, theme.fg("dim", hint));
				}
				const lines = [...(title ? [theme.bold(title), ""] : []), ...(tabbed ? [`← ${tabs.join(" ")} →`, ""] : []),
					theme.bold(question?.question ?? "Check user answers"), "", ...review, ...options, ""];
				return [...lines.flatMap((line) => wrapTextWithAnsi(line, width)), ...(typing?.render(width) ?? []),
					...wrapTextWithAnsi(theme.fg("dim", hint), width)];
			},
		};
	};
	return page ? page.pages.custom(page.ctx, build, page.live, questions.map(() => null), signal)
		: ui.custom<Answers>(build, { overlay: true });
}

/** What Pi reads back: each answer under its question, then the questions the developer skipped. */
export function answerText(questions: Question[], answers: Answers): string {
	const lines = questions.flatMap(({ question }, i) => {
		const answer = answers[i];
		return answer ? [`${question}\n→ ${answer.answer}${answer.typed ? " (typed by the user)" : ""}`] : [];
	});
	const skipped = questions.filter((_, i) => !answers[i]).map(({ question }) => `- ${question}`);
	if (skipped.length) lines.push(`The user skipped ${skipped.length > 1 ? "these questions" : "this question"}; do not ask again in chat or another Pair call. ` +
		"No decision or authorization was given for the skipped questions. If an answer is essential, state the specific blocked action and wait for fresh user instructions; " +
		"otherwise state only a low-risk assumption within existing authority.\n" +
		skipped.join("\n"));
	return lines.join("\n\n");
}
