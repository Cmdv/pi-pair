import assert from "node:assert/strict";
import { test } from "node:test";
import { pairContract, type Request } from "../src/requests.ts";
import type { Profile } from "../src/settings.ts";

const profile = (driver: Profile["driver"], assistance: Profile["assistance"] = "hints", checkpoint: Profile["checkpoint"] = "each_step", learning: Profile["learning"] = "off"): Profile =>
	({ driver, assistance, checkpoint, learning });
const request: Request = { id: 7, generation: 3, text: "Explain first, then let me try.", task: "1: Backoff" };
const ALWAYS = [/^Request 7; this contract is for this request only\.$/m, /Do only what the developer asked: no other changes or actions, even small or helpful-looking ones/,
	/mention anything else worth doing in one line and ask/, /Their words for this turn win over the profile, within what the tools allow: if they say not to edit yet, don't/,
	/Propose a profile change with pair_profile when one would help; never assume it/,
	/Shell is for non-destructive inspection and checks only; obey the permission policy/, /Never use it to edit files or bypass a refusal/,
	/For changes or correctness claims, report actual checks and material verification gaps; never imply unrun checks passed/,
	/Omit routine no-edits\/no-checks footers for ordinary explanations\. The developer marks tasks done/];

test("contracts retain the developer's scope and explicit instructions under either driver", () => {
	for (const driver of ["human", "model"] as const) {
		const text = pairContract(request, profile(driver), false, true);
		for (const pattern of ALWAYS) assert.match(text, pattern, driver);
		assert.match(text, /^Task: 1: Backoff\.$/m);
	}
});

test("while the developer drives, assistance covers code, investigation and debugging, and each checkpoint is defined", () => {
	const human = (assistance: Profile["assistance"], checkpoint: Profile["checkpoint"] = "each_step", show = true) =>
		pairContract(request, profile("human", assistance, checkpoint), false, show);
	assert.match(human("hints"), /^Profile: human drives · hints · After each small change\.$/m);
	assert.match(human("hints"), /The developer drives: don't edit files\./);
	assert.match(human("hints"), /Assistance covers code, investigation and debugging\./);
	assert.match(human("hints", "each_step", false), /Annotated presentation is unavailable: explain the relevant code with path:line in text\./);
	assert.match(human("hints"), /Hints: point to where to look and ask for their hypothesis, without code that completes the step\./);
	assert.match(human("examples"), /Examples: show one small next step, or how to find the problem \(what to inspect or run\); ask before an example that would be the whole solution\./);
	assert.match(human("solution"), /Solution: show the code for them to type, or give the diagnosis, and explain it\./);
	assert.match(human("hints"), /Then stop and let them try\. Read their saved changes before commenting.*Never escalate on your own\./s);
	assert.match(human("hints"), /After each small change: help with one step of this request, then pause/);
	assert.match(human("hints", "after_slice"), /After completing this request: cover this request within the assistance level, then pause; never start another task/);
	assert.doesNotMatch(human("solution"), /pair_files/);
});

test("while the model drives, permissions own approvals; it annotates, reports and stops at its checkpoint", () => {
	const model = (checkpoint: Profile["checkpoint"], show = true) =>
		pairContract(request, profile("model", "solution", checkpoint), false, show);
	assert.doesNotMatch(model("each_step"), /pair_files|confirmed files/i);
	assert.match(model("each_step"), /file approvals belong to the permission policy/);
	assert.match(model("each_step"), /At full review, annotate consequential changes with pair_show_code in annotate mode, only on lines the model changed: what changed, why, and how it connects/);
	assert.match(model("each_step", false), /At full review, cite consequential changes as path:line: what changed, why, and how it connects/);
	assert.match(model("each_step"), /For changes or correctness claims, report actual checks and material verification gaps/);
	assert.match(model("each_step"), /After each small change: make one small change for this request, then pause, even if the task has more work/);
	assert.match(model("after_slice"), /After completing this request: finish only this request, then pause; never start another task/);
	for (const checkpoint of ["each_step", "after_slice"] as const) {
		const text = model(checkpoint);
		assert.match(text, /Request settlement ends edit access, whether or not full review is presented/);
		assert.match(text, /brief interim summaries; full review normally waits for task hand-back, or an explicit review request/);
		assert.match(text, /trivial prose\/documentation changes.*without unsolicited annotations or a full review banner/);
		assert.match(text, /review=false only if all work being handed back is trivial and full review was not requested/);
		assert.match(text, /No effective changes means no full review/);
		assert.match(text, /Immediately report failures, interruptions, later external changes and material verification gaps/);
		assert.match(text, /not for every interim pause/);
		assert.match(text, /Pausing, presenting review and developer task completion are separate events\. Testing cadence is separate/);
	}
	assert.match(pairContract({ ...request, task: undefined }, profile("model"), false, true), /Without a spec, this request is the review boundary/);
	// Q1: assistance is for the developer driving; the model driving is not told how much help to give.
	assert.doesNotMatch(model("each_step"), /Hints:|Examples:|Solution:/);
});

test("learning is a separate preference: it adds concept guidance without compulsory assessment, on both drivers", () => {
	const learn = (driver: Profile["driver"], assistance: Profile["assistance"] = "hints") =>
		pairContract(request, profile(driver, assistance, "each_step", "on"), false, true);
	// It is an independent dimension in the status line.
	assert.match(learn("human"), /^Profile: human drives \u00b7 hints \u00b7 After each small change \u00b7 learning\.$/m);
	// Learning-on hints drop the mandatory hypothesis so assessment stays opt-in; non-learning hints keep it.
	assert.match(learn("human"), /Hints: point to where to look, without code that completes the step\./);
	assert.doesNotMatch(learn("human"), /ask for their hypothesis/);
	assert.match(pairContract(request, profile("human"), false, true), /ask for their hypothesis/);
	// Concept guidance is grounded and does not quiz unbidden.
	assert.match(learn("human"), /Learning is on: explain the concept this step needs, tied to a concrete path:line or observed behaviour, and leave the reasoning and code to the developer\./);
	assert.match(learn("human"), /Don't quiz them or re-ask a skipped question; wait for an explicit request such as Ask me a question before posing one\./);
	// Q1: learning also covers the model's hand-back, favouring explanation over more edits, without quizzing.
	assert.match(learn("model", "solution"), /Learning is on: when you hand back, explain the concepts behind what you changed rather than making further edits, and don't quiz the developer unless they ask\./);
	// Learning does not change the checkpoint.
	assert.match(learn("human"), /After each small change: help with one step of this request, then pause/);
	// Learning off keeps the plain contract untouched.
	assert.doesNotMatch(pairContract(request, profile("human"), false, true), /Learning is on/);
});

test("response gate actions stay guidance-only under either driver and retain assistance and task boundaries", () => {
	const guide = (g: "continue" | "review" | "explain" | "hint", driver: Profile["driver"] = "model") =>
		pairContract({ ...request, guide: g, response: { request: 6, text: "Add backoff." } }, profile(driver), false, true);
	for (const driver of ["human", "model"] as const) for (const g of ["continue", "review", "explain", "hint"] as const) {
		const text = guide(g, driver);
		assert.match(text, /guidance-only response, whatever the profile says: don't edit or write files/);
		assert.match(text, /Then stop and return control to the developer; don't start or continue implementation/);
		assert.match(text, /without code that completes the step/);
		assert.match(text, /latest step, annotation or finding from request 6\. Original scope: Add backoff/);
		assert.match(text, /Never approve, complete or start another task/);
		assert.match(text, /If there is no further step, say so; completion belongs to the developer/);
		assert.match(text, /Code owns the response chooser; do not call pair_ask or list choices/);
		assert.doesNotMatch(text, /The model drives: use edit\/write|call pair_report|allowed for this response/);
	}
	assert.match(guide("continue"), /Continue from the latest explanation with the next bounded guidance step within the current task\/request/);
	assert.match(guide("continue"), /No edit is being submitted for review: don't require a saved change or claim an edit was checked/);
	assert.match(guide("continue"), /If the next step needs an edit, explain it and pause for the developer/);
	assert.doesNotMatch(guide("continue"), /Inspect the relevant saved changes before judging the edit/);
	assert.match(guide("review"), /Inspect the relevant saved changes before judging the edit/);
	assert.match(guide("review"), /If correct, give the next bounded guidance step within the current task\/request/);
	assert.match(guide("review"), /If incorrect, explain the finding and stay on this step; never fix it automatically/);
	assert.match(guide("review"), /unsaved, unchanged or cannot be checked.*do not claim success/);
	assert.match(guide("explain"), /Re-explain the latest guidance, annotation or review finding.*without extra solution disclosure/);
	assert.match(guide("hint"), /smaller actionable hint.*without completing the solution or editing/);
});

test("human and guided explanations pair complete notes with code, or fall back to text, within assistance limits", () => {
	for (const driver of ["human", "model"] as const) {
		for (const guide of [undefined, "continue", "review", "explain", "hint"] as const) {
			if (driver === "model" && !guide) continue; // Ordinary model hand-back has its own changed-line rule.
			for (const assistance of ["hints", "examples", "solution"] as const) {
				for (const learning of ["off", "on"] as const) {
					const current = { ...request, guide };
					const saved = profile(driver, assistance, "each_step", learning);
					const text = pairContract(current, saved, false, true);
					assert.match(text, /use one pair_show_code call in annotate mode with every range and its full note, within the assistance limits/);
					assert.match(text, /Never show bare highlights before the explanation/);
					assert.match(text, /Keep chat to context not in the notes; show is only for deliberate note-free pointing/);
					assert.match(text, /If presentation fails, explain with path:line in text; don't claim notes appeared/);
					assert.equal(text.includes('say "I can’t edit files in user-driving mode,"'), driver === "human");
					if (driver === "human") assert.match(text, /then offer guidance within the assistance level; never change driver yourself/);
					if (assistance === "hints") assert.match(text, /without code that completes the step/);
					const fallback = pairContract(current, saved, false, false);
					assert.match(fallback, /Annotated presentation is unavailable: explain the relevant code with path:line in text/);
					assert.doesNotMatch(fallback, /pair_show_code/);
					for (const pattern of ALWAYS) assert.match(text, pattern);
				}
			}
		}
	}
});

test("stale or paused requests read only, whatever the profile", () => {
	const stale = pairContract(request, profile("model"), true, true);
	assert.match(stale, /made before Pair changed.*Do not edit files or run commands or use web tools/s);
	assert.doesNotMatch(stale, /pair_files|No files confirmed/);
	const paused = pairContract({ ...request, paused: "The developer is driving now." }, profile("model"), false, true);
	assert.match(paused, /Changes are paused: The developer is driving now\. Do not edit files or run commands or use web tools/);
});
