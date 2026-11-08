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
- Conceptual exercises need no source cards, editor connection, code assessment
  or task completion. A Work can mix discussion, code and conceptual practice
  without changing its activity type.

Creating/opening/restoring Work and viewing a path never start a turn. Begin,
practice requests, Submit, Check my changes and Next step remain explicit
actions; finishing a step then asks for the next step's cards by itself. Turning
learning off retains the saved path and evidence. Changing profile, context or
relationship invalidates affected operations; turning it back on cannot revive
an old request. An originating checked path retains its answer/code gates even
when the current approach changes to Explain.

## Learning route, task order and the task page

- A learning Work's overview first offers **Work out my route** (or Skip route).
  It is one explicit request that only reads, asks a few `pair_ask` questions and
  saves one proposal with `pair_route`. It cannot teach, write cards, start a task
  or change participation; `pair_route` is refused in any other request.
- Until the route is accepted or skipped every task is greyed and waits; opening
  one only explains why and offers the two choices.
- The proposal is a draft on the Work (the Plan stays learner-independent). The
  review shows "What Pair heard" (the basis, one or two sentences to you), your
  goals and, per task, **Learn** (you write it, listed as short pieces) or
  **Build** (built for you), with Accept / Ask again / Skip held above the footer. Accept copies the goals in as explicit goals and
  the focus/targets onto each task's context. A route proposed against an older
  Plan revision cannot be accepted; "Plan changed · Update route" asks again.
  Skipping keeps per-task scoping. Manage… can redo the route at any time.
- Detailed paths are still built lazily when a task's learning starts. When the
  accepted route has you write a task and you drive, that path must contain code
  steps and end with one. With Model drives, steps are **Explain it back**
  questions about the code the model wrote; **I'll write this one** hands a
  single step to you without changing the profile. Setup and Options show a
  nudge when Model drives and Learning On are chosen together.
- Learning Work follows plan order: later, unbegun tasks wait (preview only) until
  you **Skip ahead**. The Next card on the overview says Start learning, Start
  task or Continue task; lifecycle actions live under Manage….
- Each task is one page with a **Now** panel above the footer that always names
  the one thing that moves learning on. Work mode (on the task's Steps page) and
  Learn mode switch which requests the prompt sends (Learn and Work history stay
  stored separately). Inside a step or card the footer only moves through the
  lesson and goes Back; choosing another task or viewing the Plan starts from
  the Tasks page.

## Steps are cards

Learning has two pages, a step opened with Enter and left with Back (Esc). The
breadcrumb's last part, where you are, is coloured:

1. **The path** (`… › Tasks › Steps`): a `Path  5 of 6 done` line with
   progress dots (green ● done, ◆ now, ○ later), then the task's steps as
   outlined tiles (✓ done, ▶ now, ○ later; the right side says what each asks
   and how its check went).
2. **A step** (`… › Steps › Step 2 › Card 3`): three columns, the step's
   cards, the open card, and that card's conversation. A step opens on the
   first Read card you haven't read or the question or code still to do (on a
   finished step, its first card). The line under the step's title ends with
   the path's progress.
   - **Cards**, on the left, in reading order: Read cards first, then the step's
     question or the code you write, then follow-up cards indented under the
     card they came from. ↑↓ (or a click) opens the card it reaches, and the
     editor highlights its code; `<` Previous card and `>` Next card in the
     footer do the same. The open card is marked blue, the keyboard's place
     amber. A Read card's • turns green once you have opened it (the Work remembers it),
     and all of them do once the step is finished. `[` (red, at the top)
     folds the list to a rail of card numbers and unfolds it.
   - **The card**: its whole markdown text on the page, unframed: a Read card, a
     question with its outlined answers, or the code you write with the last
     check's result. PgUp/PgDn read it.
   - **Its conversation**, on the right, starts folded to a thin rail that
     marks where messages are (coloured by who wrote them, an amber ● when
     Pair replied since you last looked). `]` (red, at the top) opens and
     folds it; opening it folds the card list when all three don't fit, and
     where the card and its conversation don't fit side by side the
     conversation takes the card's place (each keeps where you were reading).
     Typing asks about the open card and opens its conversation; so does
     **Check my changes**. Pair answers there and improves the card in place
     (`pair_lesson revise`), so later you only see its best version. A new
     card ("from your question on card 3") appears only for a new code place
     or idea. Moving to another card shows that card's own conversation.

The path starts with its conversation folded to the same rail as a step's
(its tiles take the width); the red `]` at the top opens it beside the tiles:
the task's own conversation (starting questions, the path being made, asking
to change the path). The path's `]` and the step page's are one setting: it
holds on every Learning page until you leave Pair or `/reload`. While it is
folded, what Pair is doing for the task, or why its last request stopped, shows
above **Now**.
A card reopens scrolled to where you left it, unless Pair's width changed
since (the text wraps differently, so it starts at the top). Keyboard
selections are outlined amber; what is still to do is marked ▶ and named by
**Now**, not by another outline colour.

- The model saves a step as 1–3 Read cards (`pair_lesson teach` with `cards`:
  title, markdown body, optional `at` for real code). Moving through cards that
  point at code highlights it in the editor in a temporary buffer/tab, released
  when you move on (in Emacs a light read-only preview that starts no LSP);
  Enter on the open card in the Cards column (the footer's **enter Edit file**)
  opens the real file and leaves it open, the cursor at the start of the range
  and the highlight gone. No card's text is framed; only a question's answers
  keep outlines, since they are what you pick.
- Finishing a step asks for the next step's cards at once: **Next step** on a
  reading step, **Submit answer** on a question (one attempt; the result and
  feedback stay on the card), or a code check that passes and is revalidated.
- A missed question is not retried. The next step is a review step inserted by
  Pair: one card repairing the misconception and a fresh question on the same
  idea. A missed review question does not add another.
- A choice keeps the authority it was made under; a Plan, profile or task change
  before Submit makes the submission refuse.
- Once a code step's guidance exists, its card lists files you changed since the
  guidance or the last check; nothing is checked on save.
- Button order is the same everywhere: what moves the step on first, then actions
  on this card, then navigation; footers end with Back.

## Existing journey mechanics, owned results

Paths, dialogue, cards, attempts and evidence belong to a Work UUID and context
UUID, not merely to the canonical task number. Two Work items selecting the same
Plan task can have different drivers, paths and results. Narrow local commits
cannot replace another Work's state or overwrite unrelated newer fields.

Question choices receive stable identities and are shuffled once. The answer key
and feedback stay hidden until one genuine UI submission. The saved result and
feedback stay on the question card; the model cannot submit or advance for you.
An incorrect answer is difficulty calling for repair, not a score or mastery.
Repeated Submit or a reading-only Next step cannot manufacture attempts or
reasoning. Reading steps are optional Explain practice, not checked assessment.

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

When a check passes, or you choose Next step after a reading step, Learning goes
back to the task's steps: the finished step is ticked and the next one spins with
"writing…" until Pair has saved its cards. A submitted answer stays on its card so
you can read the feedback; Esc then returns to the steps. A finished step offers
no Next step: Pair has already moved on, and Next step only remains to finish a
reading step or a step whose result was saved but not yet moved past. While Pair works, the conversation's last row, or the
status line above Now when the conversation is hidden, says what it is doing
("Reading src/lib.rs", "Writing cards…", "Checking your saved code…"), as in Work
and Plan.

Task acceptance, Work completion, path position and Plan closure remain separate.
Learning can continue in open or finished Work after delivery acceptance and Plan
closure. This grants no further linked implementation. Paused Work needs explicit
resume; finished delivery needs reopen before implementation, with a fresh request. Fresh Pi sessions retain saved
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
