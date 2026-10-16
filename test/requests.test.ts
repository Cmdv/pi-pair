import assert from "node:assert/strict";
import { test } from "node:test";
import { pairContract, type Request } from "../src/requests.ts";
import type { Profile } from "../src/settings.ts";

const profile = (driver: Profile["driver"], assistance: Profile["assistance"] = "hints", checkpoint: Profile["checkpoint"] = "each_step", learning: Profile["learning"] = "off", testing: Profile["testing"] = "run_existing"): Profile =>
	({ driver, assistance, checkpoint, learning, testing });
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
	assert.match(human("hints"), /^Profile: user drives · hints · After each small change · tests: Run existing tests\.$/m);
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
		assert.match(text, /Pausing, presenting review and developer task completion are separate events\. Testing, run existing tests:/);
		assert.doesNotMatch(text, /Testing cadence is separate|implemented and checked/);
	}
	assert.match(pairContract({ ...request, task: undefined }, profile("model"), false, true), /Without a spec, this request is the review boundary/);
	// Q1: assistance is for the developer driving; the model driving is not told how much help to give.
	assert.doesNotMatch(model("each_step"), /Hints:|Examples:|Solution:/);
});

test("learning is a separate preference: it adds concept guidance without compulsory assessment, on both drivers", () => {
	const learn = (driver: Profile["driver"], assistance: Profile["assistance"] = "hints") =>
		pairContract(request, profile(driver, assistance, "each_step", "on"), false, true);
	// It is an independent dimension in the status line.
	assert.match(learn("human"), /^Profile: user drives \u00b7 hints \u00b7 After each small change \u00b7 learning \u00b7 tests: Run existing tests\.$/m);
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
	// E1: neither runs anything, so neither carries a testing instruction.
	for (const text of [stale, paused]) assert.doesNotMatch(text, /Testing, |When you run tests/);
});

const METHODS = { on_request: "only when I ask", run_existing: "run existing tests", alongside: "add tests with changes", test_first: "test first" } as const;

test("each driver and method carries exactly its own testing sentence, for create and run, and no other method's", () => {
	for (const driver of ["human", "model", "guide"] as const) for (const testing of Object.keys(METHODS) as (keyof typeof METHODS)[]) {
		const text = pairContract(driver === "guide" ? { ...request, guide: "hint" } : request, profile(driver === "human" ? "human" : "model", "solution", "each_step", "off", testing), false, true);
		const own = `Testing, ${METHODS[testing]}:`;
		assert.equal(text.split("Testing, ").length - 1, 1, `${driver} ${testing}: one testing sentence`);
		assert.ok(text.includes(own), `${driver} ${testing}`);
		assert.match(text, /^Profile: .* · tests: [^.]*(\(TDD\))?\.$/m);
		// How to run, and what not to do, comes with every method.
		assert.match(text, /When you run tests, use the project's own documented command.*never install a test framework or invent a command.*say so and report it as a verification gap/s);
		assert.match(text, /Don't propose a testing change with pair_profile to justify writing tests/);
		for (const pattern of ALWAYS) assert.match(text, pattern, `${driver} ${testing}`);
	}
});

test("model driving: when tests are created and when they are run, per method", () => {
	const model = (testing: Profile["testing"], checkpoint: Profile["checkpoint"] = "after_slice") =>
		pairContract(request, profile("model", "solution", checkpoint, "off", testing), false, true);
	// E4: only when I ask still yields to a message that asks.
	assert.match(model("on_request"), /write and run no tests unless this message asks for them; say in your hand-back what was not run/);
	assert.match(model("run_existing"), /run the project's own tests that cover your change once at each pause, not after every edit; add, edit or delete no tests unless this message asks/);
	assert.match(model("alongside"), /add or update tests for the behaviour you change in this request, nothing broader, and run them with the existing tests that cover the change once at each pause/);
	// E2: a deliberate red run is named, and each phase pauses under After each small change.
	assert.match(model("test_first"), /write one failing test for the next behaviour, run it, confirm it fails for the right reason and say the red run is expected; then make the smallest change that passes and run again; refactor only if asked/);
	assert.match(model("test_first", "each_step"), /Under After each small change, pause after the failing test and again after the change/);
	// Checkpoint still decides the stop; the testing sentence does not replace it.
	assert.match(model("test_first", "each_step"), /After each small change: make one small change for this request, then pause/);
	assert.match(model("on_request"), /Call pair_report when handing the task back as implemented with the checks the testing method calls for, or blocked/);
});

test("user driving: the model guides tests and never writes them, at every assistance level", () => {
	for (const assistance of ["hints", "examples", "solution"] as const) {
		const human = (testing: Profile["testing"]) => pairContract(request, profile("human", assistance, "each_step", "off", testing), false, true);
		assert.match(human("on_request"), /don't suggest, write or run tests unless this message asks for them/);
		assert.match(human("run_existing"), /once at each pause you may run the project's own tests that cover the developer's saved edit and report the result; suggest no new tests unless asked/);
		assert.match(human("alongside"), /say which test would cover it and where it goes, within the assistance level.*never write the test file yourself/);
		// E5: what to assert and where is bounded by the assistance level already in the contract.
		assert.match(human("test_first"), /guide a failing test before the change, saying what it should assert and where it goes within the assistance level; wait for the developer to write and run it, or to ask you to run it, and say a red run is expected/);
		assert.match(human("test_first"), /Never write the test file yourself/);
		assert.match(human("test_first"), new RegExp({ hints: "Hints:", examples: "Examples:", solution: "Solution:" }[assistance]));
	}
	// E7: learning adds no testing quiz, and its sentence is unchanged.
	const learning = pairContract(request, profile("human", "hints", "each_step", "on", "test_first"), false, true);
	assert.match(learning, /Learning is on: explain the concept this step needs/);
	assert.doesNotMatch(learning.match(/Testing, test first:(.*?)Learning is on/s)?.[1] ?? "quiz", /quiz/i);
});
