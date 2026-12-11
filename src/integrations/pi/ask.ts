/** Pair questions, each with likely answers and a typed Other. */
import { Type, type Static } from "typebox";
import type { ExtensionUIContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, type Editor, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";

import { inputField, textEditor } from "../../view/components/text-input.ts";
import { filledChip } from "../../view/components/chip.ts";
import { dialogRow } from "../../view/components/dialog.ts";
import { painter, safeText, wrap } from "../../view/theme/paint.ts";
import { Sheet } from "../../view/components/sheet.ts";
import { modalBox, modalViewport, viewportKey, viewportState, scrollViewport } from "../../view/components/modal-frame.ts";
import { Scrollbar } from "../../view/shell/scrollbar.ts";
import type { Rect } from "../../view/shell/state.ts";

export const QUESTION_TITLE = "Pair question";
/** Always on, and repeated in each fresh brief so long conversations do not bury it. */
export const UNCERTAINTY_GUIDANCE = "Investigate technical uncertainty within the agreed scope and continue when you can resolve it. When requirements, scope or a consequential choice need the user's decision after inspecting available context, ask before dependent work: use pair_ask when available, otherwise ask clearly in text and wait. Asking or waiting for an answer is not a blocked handback. Never silently guess or treat silence, skip or cancel as agreement.";
/** When to ask; the tool's own description says how, and a skipped answer says what follows. */
export const QUESTION_GUIDANCE = `${UNCERTAINTY_GUIDANCE} Use pair_ask only for real decisions the user must make, or ungraded initial probes in an active Work learning request (purpose: probe, no recommended answers). `
	+ "Do not ask what inspecting code can answer, re-ask settled decisions or seek confirmation for routine implementation choices within the agreed scope. Wait for an essential answer before work that depends on it; never bury a question at the end of a reply. An answer covers only the decision asked.";
export const OTHER = "Other…";
const RECOMMENDED = " (recommended)";

/** A recommendation is explicit: a question without one marks no option. */
export const labelled = (options: string[], recommended?: number) =>
	options.map((text, i) => i === recommended && !/recommend|\((current|proposed)\)$/i.test(text) ? text + RECOMMENDED : text);
/** The option behind a label, so an answer reads back as the model wrote it. */
export const chosen = (text: string) => text.endsWith(RECOMMENDED) ? text.slice(0, -RECOMMENDED.length) : text;

export const askParameters = Type.Object({
	purpose: Type.Optional(Type.Literal("probe", { description: "Ungraded initial probe in active Work learning under either driver; omit for ordinary decisions." })),
	questions: Type.Array(
		Type.Object({
			label: Type.String({ minLength: 1, maxLength: 16, description: "A word or two naming the question, shown on its tab" }),
			question: Type.String({ minLength: 1, description: "One short question" }),
			context: Type.Optional(Type.String({ minLength: 1, description: "Brief background or trade-offs needed to answer, shown with the question instead of in a separate message. For probes, do not reveal the answer." })),
			recommended: Type.Optional(Type.Integer({ minimum: 0, maximum: 4, description: "Index of the recommended option, if there is one. Omit to mark none." })),
			// Short enough to read on one line in a dialog, where each option is one row.
			options: Type.Array(Type.String({ minLength: 1, maxLength: 80 }), { minItems: 2, maxItems: 5, description: "Real, distinct answers (no filler) of a few words each; the user can also type an answer" }),
		}, { additionalProperties: false }),
		{ minItems: 1, maxItems: 5 },
	),
}, { additionalProperties: false });

/** ID names a saved Plan question; its LABEL is only what the index shows. */
export type Question = Static<typeof askParameters>["questions"][number] & { closed?: boolean; id?: string };
export type Answer = { answer: string; typed: boolean };
/** One entry per question, in order: null when the developer skipped it. */
export type Answers = (Answer | null)[];

/** Ask each question in turn, stopping at the first one the developer dismisses: for frontends without tabs. */
export async function askEach(ui: Pick<ExtensionUIContext, "select" | "input">, questions: Question[], signal?: AbortSignal, title?: string): Promise<Answers> {
	const answers: Answers = questions.map(() => null);
	for (const [i, { question, context, options, closed, recommended }] of questions.entries()) {
		if (signal?.aborted) return questions.map(() => null);
		if (closed && !options.length) continue;
		const prompt = [context, question].filter(Boolean).join("\n\n"), heading = title ? `${title}\n${prompt}` : prompt;
		const choice = options.length ? await ui.select(heading, [...labelled(options, recommended), ...(closed ? [] : [OTHER])], { signal }) : OTHER;
		if (signal?.aborted) return questions.map(() => null);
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
export function askTabs(ui: Pick<ExtensionUIContext, "custom">, questions: Question[], signal?: AbortSignal, title?: string): Promise<Answers> {
	const build = (tui: TUI, theme: Theme, _keybindings: KeybindingsManager, done: (answers: Answers) => void) => {
		// A choice-only tab opens on its first option, so Submit keeps what is shown rather than skipping it.
		const answers: Answers = questions.map(({ closed, options }) => closed && options.length ? { answer: options[0], typed: false } : null);
		const tabbed = questions.length > 1;
		let tab = 0, row = 0;
		let typing: Editor | undefined;
		let focused = false, finished = false, reveal = false, rects: Rect[] = [];
		const view = viewportState(), bar = new Scrollbar();
		const finish = (result: Answers) => { if (finished) return; finished = true; bar.dispose(); signal?.removeEventListener("abort", cancel); done(result); };
		const cancel = () => finish(questions.map(() => null));
		signal?.addEventListener("abort", cancel, { once: true });
		if (signal?.aborted) queueMicrotask(cancel);
		const rows = () => tab < questions.length ? [...labelled(questions[tab].options, questions[tab].recommended), ...(questions[tab].closed ? [] : [OTHER])] : SUBMIT;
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
			dispose() { finished = true; bar.dispose(); signal?.removeEventListener("abort", cancel); if (typing) typing.focused = false; },
			handleInput(data: string) {
				if (finished) return;
				if (viewportKey(view, data, bar)) { reveal = false; tui.requestRender(); return; }
				reveal = true;
				if (typing) { if (matchesKey(data, Key.escape)) typing = undefined; else typing.handleInput(data); }
				else if (matchesKey(data, Key.escape)) return cancel();
				else if (tabbed && (matchesKey(data, Key.tab) || matchesKey(data, Key.right))) go(tab + 1);
				else if (tabbed && (matchesKey(data, Key.shift("tab")) || matchesKey(data, Key.left))) go(tab - 1);
				else if (matchesKey(data, Key.up)) row = (row + Math.max(1, rows().length) - 1) % Math.max(1, rows().length);
				else if (matchesKey(data, Key.down)) row = (row + 1) % Math.max(1, rows().length);
				else if (matchesKey(data, Key.enter)) {
					if (tab === questions.length) return row === 0 ? finish(answers) : cancel();
					if (row < questions[tab].options.length) answer(questions[tab].options[row], false);
					else if (!questions[tab].closed) {
						typing = textEditor(tui, theme);
						typing.focused = focused;
						const previous = answers[tab];
						// Restore the local answer without touching the native chat draft.
						if (previous?.typed) typing.setText(previous.answer);
						typing.onSubmit = (text) => { typing = undefined; if (text.trim()) answer(text.trim(), true); };
					}
				}
				tui.requestRender();
			},
			handleMouse(event: TuiMouseEvent) {
				if (finished) return { handled: true };
				if (event.type === "wheel") { scrollViewport(view, event.wheelDelta ?? 0, bar); reveal = false; tui.requestRender(); }
				else if (event.type === "click" && event.button === "left") {
					const hit = rects.find((r) => event.x >= r.x && event.x < r.x + r.w && event.y >= r.y && event.y < r.y + r.h);
					if (hit?.act) hit.act();
					else if (!typing && hit?.id.startsWith("opt:")) { row = Number(hit.id.slice(4)); this.handleInput("\r"); }
				}
				return { handled: true };
			},
			render(width: number) {
				const p = painter(theme, true), body = new Sheet(), inner = Math.max(1, width - 4), question = questions[tab];
				const tabs = [...questions.map(({ label }, i) => `${answers[i] ? "✓" : "○"} ${safeText(label)}`), "Submit"].map((text, i) => i === tab
					? theme.bg("selectedBg", theme.fg("text", ` ${text} `))
					: theme.fg(answers[i] || i === questions.length ? "text" : "muted", ` ${text} `));
				const review = question ? [] : [...questions.map(({ label }, i) =>
					`${theme.fg("muted", `${safeText(label)}:`)} ${answers[i] ? safeText(answers[i].answer) : theme.fg("warning", "skipped")}`), ""];
				const current = answers[tab];
				if (tabbed) body.sticky = wrap(`← ${tabs.join(" ")} →`, width - 2);
				body.add([...(question?.context ? [...safeText(question.context).split("\n").map((line) => p.fg("muted", line)), ""] : []),
					p.bold(safeText(question?.question ?? "Check user answers")), "", ...review].flatMap((line) => wrap(line, inner)).map((line) => ` ${line}`));
				if (typing) body.add([p.fg("muted", "Your answer"), ...inputField(theme, typing, inner, focused, "", { box: true })].map((line) => ` ${line}`));
				else if (question) for (const [i, text] of rows().entries()) {
					const own = i === question.options.length, typed = current?.typed && own ? ` ${current.answer}` : "";
					const picked = !!current && (current.typed ? own : current.answer === question.options[i]);
					// The rulebook's filled answer chips: ○/●, focus on the amber ▏, a long answer wrapping onto a second row.
					if (i) body.add([""]);
					body.add(filledChip(p, { label: `${i + 1}. ${safeText((own ? text.toLowerCase() : text) + typed)}`, verbatim: true, selected: picked, focused: i === row }, inner, 2).map((line) => ` ${line}`), `opt:${i}`);
				}
				const hint = typing ? "Enter to answer · Shift+Enter new line · Esc to go back" : `↑↓ row · Enter select · ${tabbed ? "Tab/←→ question · " : ""}Esc cancel`;
				body.aboveFooter = new Sheet(); body.aboveFooter.add(wrap(p.fg("dim", hint), inner).map((line) => ` ${line}`));
				const ready = !question && answers.every(Boolean) ? SUBMIT[0] : undefined;
				body.fixed = dialogRow({ p }, question ? [typing ? "Answer" : "Cancel"] : SUBMIT, question ? -1 : row, width - 2, [], 0, ready);
				// Submit-tab buttons keep their normal option indices. On answer tabs the footer mirrors Enter/Esc.
				if (question) {
					const action = body.fixed.rects[0]; action.id = "ask-action:0";
					action.act = typing ? () => this.handleInput("\r") : () => this.handleInput("\x1b");
				}
				const height = Math.max(1, Math.floor(tui.terminal.rows * .55));
				const shown = modalViewport(p, modalBox(p, body, width, { title: ` ${safeText(title ?? "Question")} ` }), width, height, view,
					{ choice: row, target: `opt:${row}`, tab, reveal, caret: !!typing && reveal, minBodyRows: height, bar, redraw: () => tui.requestRender() });
				rects = shown.rects; reveal = false; return shown.lines;
			},
		};
	};
	return ui.custom<Answers>(build, { overlay: true, overlayOptions: { width: "80%", maxHeight: "100%" } });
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
