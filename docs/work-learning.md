# Teaching and practice in Work (Task 5)

Work uses the existing journey engine with either implementation driver and either
learning approach. Setup, editable goals and profile controls remain described in
[Work setup](work-setup.md); identity, ownership and independent completion remain
in [Work runtime](work-runtime.md). There is no legacy-record loader or migration.

## One collaboration, separate authority

- **Explain as we go** gives relevant explanations without mandatory probes,
  paths or understanding gates. Practice is optional and explicitly requested.
- **Teach, practise and check** uses small saved answer/code steps, relevant
  ungraded reasoning probes, predictions, applications and diagnosis/repair.
  Skipping a probe supplies no evidence and does not cause an automatic re-ask.
- Both approaches reuse Work intent/objectives, task brief/research and genuine
  saved reasoning. Suggested goals are possibilities, not prior-knowledge claims.
- **You drive** guides and assesses your actual changes. **Model drives** permits
  implementation only in a separate explicit implementation request. Teaching
  and assessment never inherit write or shell-effect authority from that driver.
- Conceptual exercises need no source notes, editor connection, code assessment
  or task completion. A Work can mix discussion, code and conceptual practice
  without changing its activity type.

Creating/opening/restoring Work and viewing a path never start a turn. Begin,
practice requests, Submit and Next/Continue remain explicit actions. Turning
learning off retains the saved path and evidence. Changing profile, context or
relationship invalidates affected operations; turning it back on cannot revive
an old request. An originating checked path retains its answer/code gates even
when the current approach changes to Explain.

## Existing journey mechanics, owned results

Paths, dialogue, notes, attempts and evidence belong to a Work UUID and context
UUID, not merely to the canonical task number. Two Work items selecting the same
Plan task can have different drivers, paths and results. Narrow local commits
cannot replace another Work's state or overwrite unrelated newer fields.

Question choices receive stable identities and are shuffled once. The answer key
and feedback stay hidden until one genuine UI submission. The saved result and
feedback precede a separate Continue; the model cannot submit or advance for you.
An incorrect answer is difficulty calling for repair, not a score or mastery.
Repeated Submit/Continue or a reading-only Next cannot manufacture attempts or
reasoning. Reading steps are optional Explain practice, not checked assessment.

A real code step links actual guidance to saved source. Check my changes captures
the source and editor connection; the assessment tool supplies only a provisional
result. Settlement rechecks the owning request, source and guidance before saving
a result. A passing result still waits for explicit Next, which independently
revalidates source and guidance. Cancellation, dirty/changed source, lost editor
capability, changed profile/context/path/Plan or stopped ownership cannot publish
or reuse a stale pass. External waits do not hold the workspace mutation queue.

Task acceptance, Work completion, path position and Plan closure remain separate.
Learning can continue in open or finished Work after delivery acceptance and Plan
closure. This grants no further linked implementation. Paused/closed Work needs
explicit resume/reopen and a fresh request. Fresh Pi sessions retain saved
history/choices/results without the original native transcript, but restore no
live requests, queues, source-read grants or execution/check authority.

## Evidence and optional memory

Canonical local evidence distinguishes actual learner reasoning, submitted
question outcomes, settled code outcomes and model delivery. Action messages,
skipped probes, navigation and model explanations do not become learner reasoning.
A delivery report records what the model delivered, not learner understanding.
Assistance starts **unknown**; a correct answer or source pass never implies
independent understanding.

Ordinary **Check my changes** also leaves code authorship unknown. The optional
**Identify contribution and check** action captures user/model/mixed/unknown
attribution directly from you before checking. Mixed attribution needs a concrete
learner contribution. The model cannot set this through assessment parameters.
Only user-attributed code or mixed code with that contribution can support a
learner-code memory proposal; model/unknown code cannot. Attribution remains a
claim, not proof of independent assistance. Settled source outcomes remain local
regardless of memory eligibility.

[Global memory](learning-memory.md) is separately opt-in. **Learning On never
enables it.** Eligible proposals show the actual local evidence and exact compact
draft, with Reject first and explicit review/edit/Save. Question/code outcomes and
provenance cannot be relabelled. Source identity includes canonical root, Work and
context UUIDs; another Work selecting the same task supplies no personal evidence.
No transcripts, code, paths or reusable Plan material are copied into observations.

Recall is one exact normalized concept **and** context query per request, returning
at most six dated observations. Nothing is loaded eagerly; returned claims are
untrusted historical hypotheses, not current reasoning, mastery or permissions.
Forget, disable, correction, import, relocation or concurrent writes invalidate
requests that consumed the older snapshot and pending reviewed proposals. Enabling
mid-request grants no rights, and saving a reviewed observation never refreshes an
older recall/consent snapshot. Deleting Work retains the independent global record;
Forget and external backups have their own boundaries.

## Automated validation and remaining boundaries

Local Node v26.5.1, deterministic real-Pi/model/editor fixtures:

- `npm run check` passed after the source changes.
- The focused core, mixed-flow and five lifecycle suites passed **111/111**.
  The lifecycle suites are `test/lesson-path-lifecycle.test.ts`,
  `test/lesson-grade-lifecycle.test.ts`, `test/lesson-code-lifecycle.test.ts`,
  `test/lesson-memory-lifecycle.test.ts` and `test/memory-recall-lifecycle.test.ts`.
  Coverage includes both drivers/approaches, code-free practice, sibling isolation,
  hidden single-attempt questions, explicit continuation, attribution, held source
  settlement, stop/cancel/profile/context/Plan/path changes and memory invalidation.
- Refreshed `test/memory-ui.test.ts` passed **8/8**, including explicit opt-in,
  disabled inspection/correction/Forget, import/export/location review, fresh
  sessions, independent deletion and narrow/short keyboard/mouse layouts.
- The bounded broader command
  `node --test --test-timeout=90000 --test-concurrency=8 --test-reporter=tap test/*.test.ts`
  completed with **594 tests: 531 passed, 60 failed, 3 cancelled**. It is not green.
  This run preceded the two obsolete memory-UI fixture replacements above; those
  cases now pass separately. The initial unbounded `npm test` timed out at 180s.

Broader failure classification (not a claim that unrun replacements pass):

- Old combined-record/`plan:flow` routes, exclusive Lesson setup, whole-view saves
  through `core/store.ts`, implicit adoption and old Options/list expectations
  remain in acceptance, conversation, library, note, permission-render, shell and
  task-layout fixtures. They are not backward-compatibility requirements.
- Shared append and old drafting fixtures assume authority deliberately unavailable
  before the separate guarded-append work. Append, shell and drafting each hit a
  90s timeout in the bounded run. Other fixtures omit awaiting the now-async profile
  control or expect unsupported extension effects while Pair is active.
- `test/prompt-render.test.ts` independently fails its underlay reference-identity
  assertion. The existing workspace adapter recreates `readIndex`/`loadWork` projections,
  while the unchanged underlay cache compares references. Both mechanisms predate
  Task 5 (present in `d618982`); identical text is rendered, but cache reuse fails.
  This performance issue is not fixed or presented as a passing check here.

The earlier user-reported 588-test result is historical, not validation of this
implementation. No manual live Pi/editor walkthrough, native-platform acceptance
or minimum Node 22.19 run was performed. These are Task 5's validation results;
subsequent [Task 6 navigation](work-navigation.md) has its own focused results.
Subsequent [Task 7 shared append](shared-append.md) has its own focused results;
complete-journey acceptance remains Task 8.
No new frontend, dependency, journey engine or migration was added.
