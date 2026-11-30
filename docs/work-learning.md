# Teaching and practice in Work (Task 5)

Work uses the existing journey engine with either implementation driver and either
learning approach. Setup, editable goals and profile controls remain described in
[Work setup](work-setup.md); identity, ownership and independent completion remain
in [Work runtime](work-runtime.md). Plan-backed and standalone Work use one
reader, card, assessment, editor, evidence and memory system. Standalone learning
uses the goal itself unless you ask for a Work-local outline; linked learning uses
its Plan's tasks. Neither creates a hidden Plan or converts existing paths.

## One collaboration, separate authority

- **Guided walkthrough** uses short explanation cards, code snippets and source
  highlights for substantial walkthroughs, without knowledge probes, quizzes or
  required exercises. A reading-only path may use `evidence: []`, grounded in the
  requested topic and actual code. Short answers need no path; exercises are on request.
- **Guided practice** uses the same presentation plus small saved answer/code steps, relevant
  ungraded reasoning probes, predictions, applications and diagnosis/repair.
  Skipping a probe supplies no evidence and does not cause an automatic re-ask.
- Both approaches reuse Work intent/objectives and task brief/research. Assessed
  steps still require genuine saved reasoning. Suggested goals are possibilities,
  not prior-knowledge claims.
- **You drive** guides and assesses your actual changes. **Model drives** permits
  implementation only in a separate explicit implementation request. Teaching
  and assessment never inherit source-edit authority from that driver. Shell
  research uses the separate [command permission gate](permissions.md#commands-during-planning-and-research),
  not the driver; saved-snapshot lesson checks remain shell-free.
- Conceptual exercises need no source cards, editor connection, code assessment
  or task completion. A Work can mix discussion, code and conceptual practice
  without changing its activity type.

Creating Learning Work starts read-only learning setup automatically; creating
Learning Off Work, opening/restoring existing Work and viewing a path start no
turn. Begin, practice requests, Submit, Check my changes and Next step remain explicit
actions; finishing a step then asks for the next step's cards by itself. Turning
learning off retains the saved path and evidence. Changing profile, context or
relationship invalidates affected operations; turning it back on cannot revive
an old request. An originating checked path retains its answer/code gates even
when the current preference changes to Guided walkthrough.

## Learning setup, task order and the task page

- Completing new Learning Work setup starts its read-only learning request automatically,
  with or without a Plan, in the chosen conversation. Its overview shows the
  saved goal as wrapped text, rather than truncating it beside Tasks.
  **Set up learning** remains available for retrying unfinished learning setup;
  a standalone Work prompt can also enter this same request. It
  reads and asks only necessary goal, scope or reasoning questions with
  `pair_ask`, then saves one proposal with `pair_route`. Saved answers carry into
  task requests as historical decisions, not assessment evidence; onboarding is
  not repeated. The request cannot teach, write cards, begin participation or
  implement. `pair_route` is refused in other requests. Ungraded initial reasoning
  questions may use `purpose: probe` during this read-only setup, with no
  recommended answer. They are revalidated after the dialog; a changed learning
  scope cannot save a late answer. This is not lesson, assessment or source-edit
  authority, and Guided walkthrough still does not require knowledge probes.
- With a Plan, the proposal references its existing task IDs. Without one, review
  the goals and any code targets for the Work itself. No task is needed. If you
  want an outline, ask for one: accepting it saves local task names and outcomes.
  Drafting creates no task contexts or source authority. A later proposal cannot
  silently rewrite an existing outline or remove its progress.
- Until the learning setup is accepted tasks wait. Review shows "What Pair heard", goals
  and **Learn** (walkthrough/practice) or **Build** (delivery) for each task.
  Concrete user-written code is listed only when relevant: conceptual learning
  can have no code targets. Accept copies goals, focus and targets into the
  same owned task contexts; it never starts a task or grants implementation.
  Plan-backed Work may **Skip setup** and retain per-task scoping. A new standalone
  Work needs reviewed setup, not an outline. Accepting goal-only setup opens Steps.
  The separate **Edit learning** (`e`) footer action asks what you want to change about
  what you learn or write in these tasks. Cancel or blank input sends nothing;
  submitting uses the normal read-only setup request and explicit review. It does
  not edit Plan tasks or reset progress; started learning cannot change focus.
  A proposal against an older Plan revision cannot be accepted.
- Detailed paths are still built lazily when a task's learning starts. When the
  accepted route has you write a task and you drive, a practice path must contain
  code steps and end with one; a walkthrough may still explain that code without
  requiring an exercise. In Guided practice with Model drives, steps are **Explain
  it back** questions about the model's code; **I'll write this one** hands a single
  step to you without changing the profile. Setup and Settings show the model-driving
  nudge only for Guided practice, not Guided walkthrough.
- Learning Work follows its task source's order: later, unbegun tasks wait (preview only) until
  you **Skip ahead**. The Next card on the overview says Start learning, Start
  task for an unstarted task; open an existing task to continue through the native
  prompt. Lifecycle actions live under **Manage Work**.
- A learning task opens on its brief, numbered Steps and task conversation.
  If there is no path, start learning or send a prompt. Once started, `o`,
  Enter on a row, or a click opens the highlighted available step. Later steps
  do not unlock by browsing. A Build sibling has its own chat and Interval.

## Reading lessons and cards

The goal and task readers both show **Steps** on the left, the step title and
lesson in the centre, and a contextual conversation on the right. Select a step
for its chat; → moves into its lesson. Page lessons with `<` and `>` or the
arrows on the lesson heading. ↑↓ in the prose scrolls it without opening cards.
`[` controls the Steps list and `]` the chat. In a compact terminal they open
pickers or a transcript without replacing the passage.

- **Cards (N)** (`c`) opens the current lesson’s numbered titles and detail.
  A prose-only lesson has no Cards button. **References** opens separate pins for
  the whole step, even with chat folded. `r` follows a visible reply cue first;
  during overlap, use References on the bar. Without a cue, `r` opens References.
- Select a title or page with `<` and `>`. The card’s own chat stays on the right;
  the prompt divider names the subject even while you compose or use the bar.
  A response to a lesson belongs in its lesson chat. A response to a card belongs
  in its card chat, but a new example joins the end of its **lesson**. References
  do not imply a lesson destination.
- **New** counts distinct appended cards, not replies or edits. Reading the
  transcript or a list of titles does not clear a badge. Displaying a detail
  clears just that member, including across restarts. No read mark passes a step.
- Esc or `b` from a collection returns to its originating passage, folds and
  reading position, even from card chat. Within a linked Work, **Tasks** lets
  you visit a sibling without losing that place. The Plan and Work tabs keep
  separate bookmarks. Neither switching tabs nor reading starts a request.

- The model saves a step as 1–3 Read cards (`pair_lesson teach` with `cards`:
  title, markdown body, optional `at` for real code). Cards with a location show
  its project path and numbered saved-file lines in a filename-titled border,
  labelled **Saved file · current on disk**. The card's prose stays unframed.
  Missing, oversized or non-text files have an explanation instead.
  This display is not an assessment or proof of what the model read; Work cards'
  original saved code remains immutable. Moving through code cards highlights
  their lines in the editor in a temporary buffer/tab, released when you move on
  (in Emacs a light read-only preview that starts no LSP). Enter on the open card
  in the Cards column (the footer's **enter Edit file**) opens the real file and
  leaves it open, the cursor at the start of the range and the highlight gone.
  Without an editor, it explains how to connect one. No card's text is framed. A question's choices are
  the existing question modal's circular, bold controls embedded in the middle
  panel, not a separate modal or a different renderer. Clicking an answer or
  pressing Enter submits it once. The choices then stay as a read-only result
  with feedback. Escape before answering leaves the step without an attempt.
- **Lessons.** A step's teaching is saved as lessons, each with a title, optional
  prose and its own cards. `pair_lesson teach` with a `title` or `body` adds a
  lesson (prose alone is enough; the step's first lesson keeps the step's ID);
  cards alone join the step's latest lesson. The step's question or code card
  belongs to the lesson that taught it, and its result stays on the step. A step
  taught before lessons were saved reads as one lesson of all its cards, in their
  original order, the same every time; reopening rewrites nothing.
- A message keeps the step, lesson and card it was sent from (by stable ID) through
  the queue and delivery, wherever you browse meanwhile. The answer stays in that
  card's (or lesson's, or step's) conversation; a card added in reply goes at the
  end of that lesson and counts as new there until you read it. Revising a card
  keeps its ID and place. If the lesson or card is no longer in the path, Pair
  refuses the request rather than saving its reply or card anywhere else. New
  teaching from a step's conversation goes to the current step only. Displaying a
  card's detail marks only that card read, also in a Work you browse; it never
  selects the Work or changes progress.
- For a goal, `o` opens **Step info**; close it without advancing, continue an
  eligible reading, or view the final summary. In a task, `n` (**Next step**)
  advances an eligible current reading. A submitted answer or a revalidated
  code pass finishes its checked step once and asks for the next teaching when
  needed. Feedback stays on its card. Back to Steps to visit that next step.
- A missed question is not retried. The next step is a review step inserted by
  Pair: one card repairing the misconception and a fresh question on the same
  idea. A missed review question does not add another.
- Choosing an answer activates its Work/task before capturing authority and
  saving it. Browsing or moving focus never submits an answer; stale page or
  activation intent cannot answer a changed question.
- Once a code step's guidance exists, its card lists files you changed since the
  guidance or the last check; nothing is checked on save.
- **Choose answer** and **Check my changes** apply to the selected check card,
  not the passage or References. Read-only walkthroughs do not offer **Do it myself**.

## Existing journey mechanics, owned results

Paths, dialogue, cards, attempts and evidence belong to a Work UUID and context
UUID, not merely to a task number. A Work-local task uses the same context,
path and evidence ownership as a Plan-backed task. Two Work items selecting the
same Plan task can have different drivers, paths and results. Narrow local commits
cannot replace another Work's state or overwrite unrelated newer fields.

Question choices receive stable identities and are shuffled once. The answer key
and feedback stay hidden until one genuine UI submission. The saved result and
feedback stay on the question card; the model cannot submit or advance for you.
An incorrect answer is difficulty calling for repair, not a score or mastery.
Repeated Submit or a reading-only Next step cannot manufacture attempts or
reasoning. Walkthrough reading uses explanation cards without knowledge probes;
it does not count as assessed understanding.

A real code step links guidance pinned where you write (on code the model read,
or line 1 of a file you have yet to create) with a short answer key the model
writes when it links the step; the key is never shown to you. **Check my changes**
is one lean model request: the card, its key, earlier feedback, what was said on
the card since, and your saved files: the card's files plus every file git shows
you changed since the step was written. It leaves the session's history out, has
no context tools (billion-context's compress/acp_status), reads other code only
when the verdict depends on it, saves one verdict and stops. The feedback opens the card's conversation: reply there to
argue a result or ask for help. Your saved code always goes with the message:
when you say you are done or have made the changes, ask for a check, or say it is
right, the model judges it and can pass the step from the conversation; otherwise
it answers using your code to say where you are. Asking never moves or rewrites
the code card; the answer comes in the conversation.

**Check my changes** stays visible but unavailable until the editor can confirm
unsaved buffers. The explanation says whether to configure, reconnect or update
the editor integration. It becomes available with buffer-state support; a check
never substitutes saved-file reads for that confirmation.

Help sets where answers start, not a ceiling on clarity. With Hints the model
first points to where to look and what the code must do; when you are stuck or
ask plainly what to write, it says so plainly, with a line or two of code for
that part, never the whole step. Examples shows a small example or the next line;
Solution shows the code to type.

Writing the next step starts with the files it builds on: up to three files this
task's cards point to (the step's own, then earlier ones, including the code you
wrote), each under 24 KB, with line numbers. Pair reads them for that request, so
the model can pin cards on them without reading them again; it reads anything else
it needs together in one turn. The request ends as soon as the step is ready (its
question saved, its code card linked, or a reading step's cards taught), so no
chat message repeats what the cards already say. The assessment tool supplies only a provisional
result. Settlement rechecks the owning request, source and guidance before saving
a result. A passing result then finishes the step only after source and guidance
are revalidated again; if that fails, Next step stays available. Cancellation, dirty/changed source, lost editor
capability, changed profile/context/path/Plan or stopped ownership cannot publish
or reuse a stale pass. External waits do not hold the workspace mutation queue.

The Steps list shows which steps are complete and which step is being written.
A partial lesson can be read; it cannot pass a missing question or code check.
**Teach step** can request the missing teaching without replaying a submission. While Pair works, Activity shows what it is doing
("Reading src/lib.rs", "Writing cards…", "Checking your saved code…"), as in Work
and Plan. Unavailable footer actions remain visible but grey until usable.

Task acceptance, Work completion, path position and Plan closure remain separate.
Learning can continue in open or finished Work after delivery acceptance and Plan
closure. This grants no further linked implementation. Finished delivery needs
reopen before implementation, with a fresh request. Saved paused Works load as
open without starting a request. Fresh Pi sessions retain saved
history/choices/results without the original native transcript, but restore no
live requests, queues, source-read grants or execution/check authority.

## Evidence and optional memory

Canonical local evidence distinguishes actual learner reasoning, submitted
question outcomes, settled code outcomes and model delivery. Action messages,
skipped probes, navigation and model explanations do not become learner reasoning.
A delivery report records what the model delivered, not learner understanding.
Assistance starts **unknown**; a correct answer or source pass never implies
independent understanding.

**Check my changes** leaves code authorship unknown, and the model cannot set
it through assessment parameters. Unknown-authored code cannot support a
learner-code memory proposal. Settled source outcomes remain local.

[Global memory](learning-memory.md) is on by default, independently of Learning.
A saved Off preference stays off: new learning Work asks before enabling it, and
local learning works with it off. Eligible proposals show the actual local evidence and exact compact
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

## Historical validation of the original teaching engine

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
  remain in acceptance, conversation, library, card, permission-render, shell and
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

The shared task-source update extends the existing route and mixed-flow fixtures:
standalone clarification → outline acceptance → direct task teaching, both
implementation drivers, read/answer/code steps, settled saved-source checks,
sibling isolation and fresh-session restoration. Local runtime checks also
reject forged task fingerprints, stale completion/reopen bindings and attempts
to replace an accepted local definition. These are deterministic fixture checks,
not live model/editor or minimum-Node acceptance.
