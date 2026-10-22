import assert from "node:assert/strict";
import { test } from "node:test";
import { pairContract, type Request } from "../src/requests.ts";
import { authority } from "../src/lifecycle.ts";
import type { Profile } from "../src/settings.ts";

const profile = (driver: Profile["driver"], assistance: Profile["assistance"] = "hints", checkpoint: Profile["checkpoint"] = "each_step", learning: Profile["learning"] = "off", testing: Profile["testing"] = { tests: "asked", running: "handback" }): Profile =>
	({ driver, assistance, checkpoint, learning, testing });
const request: Request = { authority: authority(), id: 7, generation: 3, text: "Explain first, then let me try.", task: "1: Backoff" };
const ALWAYS = [/^Request 7; this contract is for this request only\.$/m, /Do only what the user asked: no other changes or actions, even small or helpful-looking ones/,
	/mention anything else worth doing in one line and ask/, /The user's instructions for the current work take precedence over the profile.*if the user says not to edit yet, don't/,
	/Propose a profile change with pair_profile when one would help; never assume it/,
	/Web tools are unavailable/, /Never bypass a refusal/,
	/For changes or correctness claims, report actual checks and material verification gaps; never imply unrun checks passed/,
	/Omit routine no-edits\/no-checks footers for ordinary explanations/,
	/Summarise the work once; don't repeat Pair bookkeeping or invent a model-self-review activity/,
	/User-review notices ask the user to inspect changes, not certify correctness/,
	/If blocked, state the cause and next safe user action/,
	/Use user\/model to identify actors instead of ambiguous you\/I\/we/,
	/Describe concrete actions and next steps, not internal request numbers, slices, settlement or grants/,
	/Preserve user-authored text and quotations\. The user marks tasks done/];

test("contracts retain the developer's scope and explicit instructions under either driver", () => {
	for (const driver of ["human", "model"] as const) {
		const text = pairContract(request, profile(driver), false, true);
		for (const pattern of ALWAYS) assert.match(text, pattern, driver);
		assert.match(text, /^Task: 1: Backoff\.$/m);
	}
});

test("decisions use Pair questions without expanding scope or duplicating Learn's chooser", () => {
	for (const driver of ["human", "model"] as const) {
		const text = pairContract(request, profile(driver, "solution", "after_slice", "off", { tests: "asked", running: "never" }), false, true);
		assert.match(text, /Use pair_ask for real user decisions or explicit authorization/);
		assert.match(text, /Wait for a required answer before dependent work/);
		assert.match(text, /Inspect code instead of asking what it can answer/);
		assert.match(text, /Do not re-ask settled decisions, manufacture filler options/);
		assert.match(text, /On skip\/cancel, do not reopen the question in chat or another Pair call/);
		assert.match(text, /does not approve a task, grant tool permissions, switch a profile/);
		assert.match(text, /Without an interactive question surface.*clearly labelled Pair question in text/);
		assert.match(text, /use pair_ask for explicit user authorization.*wait for the answer; it does not change the testing style/);
		assert.doesNotMatch(text, /answer in chat/);
	}
});

test("while the developer drives, assistance covers code, investigation and debugging, and each checkpoint is defined", () => {
	const human = (assistance: Profile["assistance"], checkpoint: Profile["checkpoint"] = "each_step", show = true) =>
		pairContract(request, profile("human", assistance, checkpoint), false, show);
	assert.match(human("hints"), /^Profile: user drives · hints · After each small change · tests: Light\.$/m);
	assert.match(human("hints"), /The user drives: don't edit files\./);
	assert.match(human("hints"), /Assistance covers code, investigation and debugging\./);
	assert.match(human("hints", "each_step", false), /Annotated presentation is unavailable: explain the relevant code with path:line in text\./);
	assert.match(human("hints"), /Hints: point to where to look and ask for the user's hypothesis, without code that completes the step\./);
	assert.match(human("examples"), /Examples: show one small next step, or how to find the problem \(what to inspect or run\); ask before an example that would be the whole solution\./);
	assert.match(human("solution"), /Solution: show the code for the user to type, or give the diagnosis, and explain it\./);
	assert.match(human("hints"), /Then stop and let the user try\. Read the user's saved changes before commenting.*Never switch to model editing without the user's choice\./s);
	assert.match(human("hints"), /After each small change: help with one step of this request, then pause/);
	assert.match(human("hints", "after_slice"), /After finishing the requested work: cover the current user request within the assistance level, then pause; never start another task/);
	assert.doesNotMatch(human("solution"), /pair_files/);
});

test("while the model drives, permissions own approvals; it annotates, reports and stops at its checkpoint", () => {
	const model = (checkpoint: Profile["checkpoint"], show = true) =>
		pairContract(request, profile("model", "solution", checkpoint), false, show);
	assert.doesNotMatch(model("each_step"), /pair_files|confirmed files/i);
	assert.match(model("each_step"), /file approvals belong to the user's permission policy/);
	assert.match(model("each_step"), /When presenting changes for user review, annotate consequential changes with pair_show_code in annotate mode, only on lines the model changed: what changed, why, and how it connects/);
	assert.match(model("each_step", false), /When presenting changes for user review, cite consequential changes as path:line: what changed, why, and how it connects/);
	assert.match(model("each_step"), /For changes or correctness claims, report actual checks and material verification gaps/);
	assert.match(model("each_step"), /After each small change: make one small change for this request, then pause, even if the task has more work/);
	assert.match(model("after_slice"), /After finishing the requested work: finish only the current user request, then pause; never start another task/);
	for (const checkpoint of ["each_step", "after_slice"] as const) {
		const text = model(checkpoint);
		assert.match(text, /Both edit and write may change existing files after Pair's safety checks; no permission package is required/);
		assert.match(text, /ordinary tool-input error.*may be corrected within the same active request after reading the current file/);
		assert.match(text, /permission denial, user stop, file-version conflict or failed\/unsaved editor check requires the model to stop editing and explain why/);
		assert.match(text, /never bypass it through another tool, a shell command or an automatic retry/);
		assert.match(text, /Rereading a file does not reset a tracked version conflict; the user must check the file and use Options > Start work/);
		assert.match(text, /Unsupported permission integrations remain unavailable, including their YOLO\/allow modes/);
		assert.doesNotMatch(text, /If a write is refused, stop/);
		assert.match(text, /After the model finishes responding to this user request, it cannot make more edits without a new user request/);
		assert.match(text, /Keep interim summaries brief; present a combined explanation for user review.*finished or blocked task work.*user explicitly requests it/);
		assert.match(text, /trivial prose\/documentation changes.*without unsolicited annotations or a user-review banner/);
		assert.match(text, /review=false only if all returned work is trivial and the user did not request a full presentation of changes/);
		assert.match(text, /No effective changes means no user-review banner/);
		assert.match(text, /Immediately report failures, interruptions, later external changes and material verification gaps/);
		assert.match(text, /not for every interim pause/);
		assert.match(text, /presenting\/annotating existing code changes nothing, so it is not reportable work; never call pair_report/);
		assert.match(text, /Pausing, presenting changes for user review and the user marking a task complete are separate events\. Testing, Light:/);
		assert.doesNotMatch(text, /Testing cadence is separate|implemented and checked/);
	}
	assert.match(pairContract({ ...request, task: undefined }, profile("model"), false, true), /Without a spec, present the current user request's changes for user review/);
	// Q1: assistance is for the developer driving; the model driving is not told how much help to give.
	assert.doesNotMatch(model("each_step"), /Hints:|Examples:|Solution:/);
});

test("learning is a separate preference: it adds concept guidance without compulsory assessment, on both drivers", () => {
	const learn = (driver: Profile["driver"], assistance: Profile["assistance"] = "hints") =>
		pairContract(request, profile(driver, assistance, "each_step", "on"), false, true);
	// It is an independent dimension in the status line.
	assert.match(learn("human"), /^Profile: user drives \u00b7 hints \u00b7 After each small change \u00b7 learning \u00b7 tests: Light\.$/m);
	// Learning-on hints drop the mandatory hypothesis so assessment stays opt-in; non-learning hints keep it.
	assert.match(learn("human"), /Hints: point to where to look, without code that completes the step\./);
	assert.doesNotMatch(learn("human"), /ask for the user's hypothesis/);
	assert.match(pairContract(request, profile("human"), false, true), /ask for the user's hypothesis/);
	// Concept guidance is grounded and does not quiz unbidden.
	assert.match(learn("human"), /Learning is on: explain the concept this step needs, tied to a concrete path:line or observed behaviour, and leave the reasoning and code to the user\./);
	assert.match(learn("human"), /Don't quiz the user or re-ask a skipped question; knowledge questions require an explicit user request\./);
	// Q1: learning also covers the model's hand-back, favouring explanation over more edits, without quizzing.
	assert.match(learn("model", "solution"), /Learning is on: when returning work to the user, explain the concepts behind the model's changes rather than making further edits\. Don't quiz the user unless the user asks\./);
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
		assert.match(text, /Then stop and return control to the user; don't start or continue implementation/);
		assert.match(text, /without code that completes the step/);
		assert.match(text, /latest step, annotation or finding from request 6\. Original scope: Add backoff/);
		assert.match(text, /Never approve, complete or start another task/);
		assert.match(text, /If there is no further step, say so; completion belongs to the user/);
		assert.match(text, /Code owns the Learn response chooser; do not recreate it with pair_ask or a list of choices/);
		assert.match(text, /Use pair_ask for legitimate unrelated user decisions, within this response's existing scope/);
		assert.doesNotMatch(text, /The model drives: use edit\/write|call pair_report|allowed for this response/);
	}
	assert.match(guide("continue"), /Continue from the latest explanation with the next bounded guidance step within the current task\/request/);
	assert.match(guide("continue"), /No edit is being submitted for review: don't require a saved change or claim an edit was checked/);
	assert.match(guide("continue"), /If the next step needs an edit, explain it and pause for the user/);
	assert.doesNotMatch(guide("continue"), /Inspect the relevant saved user changes before judging the edit/);
	assert.match(guide("review"), /Inspect the relevant saved user changes before judging the edit/);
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
					assert.equal(text.includes('say "The model cannot edit files while User is driving,"'), driver === "human");
					if (driver === "human") assert.match(text, /then offer guidance within the assistance level; never change driver without the user submitting a profile change/);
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
	for (const text of [stale, paused]) assert.doesNotMatch(text, /Testing, |When running tests/);
});

type Testing = Profile["testing"];
const STYLES: Record<string, Testing> = {
	Light: { tests: "asked", running: "handback" }, "Hands-off": { tests: "asked", running: "never" },
	"With changes": { tests: "with", running: "handback" }, TDD: { tests: "first", running: "each" },
};

test("each driver and style carries exactly one testing sentence naming its style", () => {
	for (const driver of ["human", "model", "guide"] as const) for (const [name, testing] of Object.entries(STYLES)) {
		const text = pairContract(driver === "guide" ? { ...request, guide: "hint" } : request, profile(driver === "human" ? "human" : "model", "solution", "each_step", "off", testing), false, true);
		assert.equal(text.split("Testing, ").length - 1, 1, `${driver} ${name}: one testing sentence`);
		assert.ok(text.includes(`Testing, ${name}:`), `${driver} ${name}`);
		assert.match(text, new RegExp(`^Profile: .* · tests: ${name}\\.$`, "m"));
		// How to run, and what not to do, comes with every style; pair_profile no longer touches testing, so nothing forbids proposing it.
		assert.match(text, /When suggesting a check, use the project's own documented command.*never install a test framework or invent a command.*say so and report it as a verification gap/s);
		assert.doesNotMatch(text, /pair_profile to justify writing tests/);
		assert.match(text, /Model commands\/checks are unavailable: no isolated execution boundary is configured/);
		assert.match(text, /only disposable isolated artifacts/);
		assert.match(text, /Isolation never grants authorization or bypasses permissions/);
		assert.doesNotMatch(text, /Run the project's tests|run only that test|ask the model to run it/);
		for (const pattern of ALWAYS) assert.match(text, pattern, `${driver} ${name}`);
	}
	// Two parts that match no style are named custom.
	assert.match(pairContract(request, profile("model", "hints", "each_step", "off", { tests: "with", running: "each" }), false, true), /Testing, custom:/);
});

test("model driving: when tests are written and when they are run", () => {
	const model = (testing: Testing, checkpoint: Profile["checkpoint"] = "after_slice") =>
		pairContract(request, profile("model", "solution", checkpoint, "off", testing), false, true);
	// New tests: only when asked, with the change, or first.
	assert.match(model(STYLES.Light), /Write no new tests unless this user message asks/);
	assert.match(model(STYLES["With changes"]), /Add or update tests for the requested change, nothing broader/);
	assert.match(model(STYLES.TDD), /write one failing test for the next behaviour\. Model execution is unavailable: ask the user to run the documented test command and wait for its result before changing implementation/);
	assert.match(model(STYLES.TDD, "each_step"), /Under After each small change, pause after the failing test and again after the change/);
	// Saved cadence stays visible, but cannot enable an unavailable execution capability.
	assert.match(model(STYLES["Hands-off"]), /Saved running preference: only when explicitly requested/);
	assert.match(model(STYLES.Light), /Saved running preference: once at hand-back, not at interim pauses/);
	assert.match(model(STYLES.TDD), /Saved running preference: after each change/);
	assert.doesNotMatch(model(STYLES.Light), /once at each pause/);
	// The pause choice decides the stop; the testing sentence does not replace it.
	assert.match(model(STYLES.TDD, "each_step"), /After each small change: make one small change for this request, then pause/);
	assert.match(model(STYLES.Light), /Call pair_report when returning task work as implemented with the checks the testing method calls for, or blocked/);
	// Only a style that writes no tests needs the authorization route for a Check that wants one.
	assert.match(model(STYLES.Light), /use pair_ask for explicit user authorization/);
	assert.doesNotMatch(model(STYLES["With changes"]), /use pair_ask for explicit user authorization/);
});

test("user driving: the model guides tests and never writes them, at every assistance level", () => {
	for (const assistance of ["hints", "examples", "solution"] as const) {
		const human = (testing: Testing) => pairContract(request, profile("human", assistance, "each_step", "off", testing), false, true);
		assert.match(human(STYLES.Light), /Suggest no new tests unless this user message asks/);
		assert.match(human(STYLES.Light), /Saved running preference: once at hand-back, not at interim pauses/);
		assert.match(human(STYLES["Hands-off"]), /Saved running preference: only when explicitly requested/);
		assert.match(human(STYLES["With changes"]), /say which test would cover it and where it goes, within the assistance level; the user writes the test files/);
		// What to assert and where is bounded by the assistance level already in the contract.
		assert.match(human(STYLES.TDD), /guide a failing test before the change, saying what it should assert and where it goes within the assistance level; wait for the user to write and run it, and say a failing run is expected/);
		assert.match(human(STYLES.TDD), /The user writes the test files/);
		assert.match(human(STYLES.TDD), new RegExp({ hints: "Hints:", examples: "Examples:", solution: "Solution:" }[assistance]));
	}
	// Learning adds no testing quiz, and its sentence is unchanged.
	const learning = pairContract(request, profile("human", "hints", "each_step", "on", STYLES.TDD), false, true);
	assert.match(learning, /Learning is on: explain the concept this step needs/);
	assert.doesNotMatch(learning.match(/Testing, TDD:(.*?)Learning is on/s)?.[1] ?? "quiz", /quiz/i);
});
