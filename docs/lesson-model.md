# Lesson model (version 2)

`src/core/learning/lesson-model.ts`, re-exported by `lesson.ts`, defines the new domain shape. Native Works store it as the owning context's `lessonPath`; see [saved learning](saved-learning.md) for persistence and manual handling of incompatible development data. There is no automatic migration or backwards-compatibility requirement. `decodeLearningPath` remains a pure domain decoder: it never converts, saves or advances a path. The Learning reader also projects existing `Journey` prose, cards and references into direct Steps without rewriting their saved progress or conversation owners.

## Native planning and preparation

Fresh `pair_lesson plan` requests use `basis`, `evidence` and `lessons: [{title}]`. Pair creates stable Lesson identities and untaught placeholders, not a legacy Journey. Checked planning validates real saved reasoning; a reading-only walkthrough may use `evidence: []`. Replanning preserves visited/current Lessons and adapts only the untaught future.

The successful initial planning request may immediately teach its first Lesson with direct Read/Code `content`, then append independent Questions and Tries. That destination belongs only to the captured planning request: later Task chat never implicitly targets a Lesson. After explicit Next, **Write lesson** requests preparation of the captured untaught Lesson. Checked teaching may be prepared across calls; Next stays unavailable until a Try or Question exists.

## Shape

A `LessonPath` has `version: 2`, stable `id`, `workId`, `contextId`, `revision`, originating `approach`, planning `basis`/evidence and ordered `lessons`. The context is the owning task or standalone goal; a list index is never an owner or conversation identity.

Each Lesson directly owns ordered Steps; there are no passage or card-membership arrays:

- **Read**: `id`, `title`, `body` (markdown, including fenced examples).
- **Code**: `id`, `title`, explanatory `body`, and required `at: {path, start_line, end_line}`. The range is project-relative, inclusive and ordered, with positive safe-integer lines. No copied source payload is stored. Only this kind yields `previewRange`.
- **Try**: `id`, `title`, instructions in `body`, and `check`: its own stable id, guidance card reference, private `expect` key, optional starting file digests and ordered attempts. Each attempt keeps its id, guidance fingerprint, exact saved-source snapshot, lifecycle state, optional provisional/final result and canonical evidence ids.
- **Question**: `id`, `title`, and `question`: its own stable id, text, optional context, ordered options with stable ids/private feedback, private correct-option id and at most one attempt. The attempt keeps its own id, chosen option, correctness and evidence ids.

A Lesson is explicitly `untaught` with no Steps or `taught` with at least one Step. A taught reading-only Lesson is not an untaught placeholder. Multiple Questions and Tries can coexist without sharing keys, attempts or evidence. Identities are unique across the path, its Lessons, Steps, checks, options and attempts; guidance belongs to only one Try.

## Separate state and safeguards

- `position` indexes **Lessons**, and `position === lessons.length` is an ended path, not task completion. Inspectors never change it. Past Lessons must be taught with settled checks; future Lessons remain untaught. Only explicit Next changes position, never reading, browsing, answering or checking code.
- Read receipts are separate `LessonReadReceipt` records naming Work, context, path, Lesson and Step. Validation of a receipt never creates an outcome, advances a path or completes a task.
- A Question attempt is completed whether correct or incorrect. A Try's provisional result remains `checking`; only a settled `passed` attempt completes it. Failed and cancelled attempts remain distinct. Only settled pass/fail outcomes link canonical evidence.
- `LessonPathLinks` supplies the owning Work/context's already-validated evidence and guidance catalog. It is not a replacement for validating that Work's history/authorship. The path validator rejects missing, cross-owner, reused or incorrectly scoped links and mismatched outcomes. Check evidence names the exact path, Lesson, Step, check and attempt.
- Checked practice retains its originating approach and requires local saved user reasoning. A current Lesson may be prepared incrementally, but must have a Try or Question before Next; every completed checked Lesson has a check. A walkthrough may be reading-only without assessment evidence; adding graded checks still requires reasoning.
- `expectLessonRevision` compares Work, context, path identity and revision, not just an index. Inspection and decoding are pure; they grant no editor, execution or assessment authority.
- `viewLessonPath` makes a detached reader projection. Try answer keys, starting digests, snapshots and fingerprints never appear. Question keys/option feedback are hidden before submission; afterward only the chosen feedback is shown, with the correct option revealed for a wrong answer.
- `source-check.ts` validates saved text against SHA-256 digests, including absent/deleted files (`text` and `digest` both `null`). Legacy code evidence and new Tries share this check. Current-file reads, editor dirty-state guards, watcher lifetimes and check settlement remain runtime responsibilities, not model inspection.

## Explicit Next lesson

`lesson-gate.ts`, re-exported by `lesson.ts`, provides `nextLesson` and `unfinishedLessonChecks`. Next names the full owner, path identity, revision and actual current Lesson. It refuses an untaught Lesson or ended path and reports the number of unfinished Try/Question Steps. Read and Code Steps never block; a submitted Question counts regardless of correctness. A Try requires its latest settled pass, valid saved-source evidence and unchanged open guidance. Later edits for a different Try do not erase an independently settled pass.

A successful Next advances exactly one Lesson and one revision, preserving lesson order, attempts and feedback. Wrong answers never insert a review. Already-saved reviews are retained. `lessonStart` supplies the next Lesson's first Step, not a previous browsing bookmark; an untaught Lesson has no Step yet. Ending a path never completes its task or Work or opens a Plan-closure prompt. The reader exposes explicit **Complete task** for an owning task, separately from Next; goal-led learning never invents a task-completion action.

The runtime captures and freshly validates request ownership, canonical check history, evidence and guidance before persisting an explicit Next. The pure gate consumes Work-validated links; it grants no editor or execution authority. Lifecycle and interleaved-check coverage is in `test/lesson-flow.test.ts`, `test/lesson-code-lifecycle.test.ts` and `test/lesson-grade-lifecycle.test.ts`.

## In-place Lesson reader

Learning has a Lessons rail, compact Steps and a separately scrolling reading pane—not a passage pager or Cards page. The selected row stays filled with an amber gutter (muted away from focus); the focused pane has a heavy heading rule. Saved read receipts drive the `new` markers, never check completion.

Arrows, click and `<` / `>` select Steps; Right / Tab moves between lanes, PgUp/PgDn scrolls text, `[` / `]` folds the rail/chat, and Esc returns to the Task overview. Reopening a Lesson restores its selected Step and per-Step scroll in view memory, scoped by Work/context/path/Lesson identity. Explicit Next opens the next Lesson at its first Step. Browsing does not advance, and past checks are read-only.

Code and pinned Try Steps preview only their actual range through a supporting editor. Enter opens the real file. Missing editor support is explained; source bytes are never loaded into an inline Code preview. Prose may still contain authored examples. Build interval cards keep their existing reader.

Activity is live-only. Missing teaching/checks are explained beside **Write lesson** and **Next lesson**; Next is dim with the independent unfinished-check count until eligible. Ready teaching needs only the enabled Next action, and past teaching is labelled read-only. Cancelled or abandoned Try attempts keep a local no-pass notice without exposing provisional feedback. Scoped failures keep a compact notice and details after progress ends. Live Activity, the page bar and Pi’s real prompt reserve separate rows, including when the prompt expands.

Production keyboard, mouse, independent-scroll, bookmark, source-bridge and light/dark layout coverage is in `test/lesson-reader.test.ts`, with shared Build preview coverage in `test/card-preview.test.ts`.

## Press-time saved-file checks

Try checks and Work guidance-card checks share the source service in `src/app/learning/source.ts`. On each press, a connected VS Code/Emacs integration must report every assessed path as saved, including named files and a Try’s bounded changed-since files. Dirty, incomplete, timed-out, disconnected or incapable expected integrations refuse with recovery guidance; they never offer a disk-only override. Saving and then typing again is caught by the repeated buffer-state query before admission.

With intentionally no integration configured, Pair captures the disk bytes first and explains that unsaved buffers cannot be detected. The **No editor attached** modal recommends attaching VS Code or Emacs. **Cancel** is focused by default; Cancel, Esc, hiding Pair or aborting sends no assessment and consumes no change. Only **Check saved files only** approves one check of those captured files—not later disk bytes, another check, chat assessment or any write.

The runtime-only receipt is scoped to the source service, original project root, editor identity/state and exact snapshot. Work/context/step-or-card/request bindings remain independently validated. Saved bytes and the connection are checked again before admission, assessment publication and settlement; source/editor changes cancel the outcome or baseline advance. No receipt is saved or restored, and no bridge protocol or watcher policy is changed. Explicit Next consumes an already-settled pass; it is not a fresh assessment or reusable disk consent.

`test/feedback.test.ts` and `test/lesson-code-lifecycle.test.ts` cover both entry points, absence/Cancel/explicit consent, clean/dirty/save-then-type, incomplete replies, missing capabilities, disconnects, stale owners and source/connection changes. Production modal layouts use PORT’s `05d-try-no-editor.png` at 100×30 and 120×40 in dark/light themes.

## Saved changes on Try and Work guidance

Both surfaces always show **Check my changes**. Matching named saved bytes keep it dim with `Save a change to <file> first.`; different bytes show `Saved change found in <file>.` Editor connectivity does not control this byte comparison, but an expected disconnected/incapable integration keeps the action dim with its recovery reason beside it. Intentional absence does not disable the action: pressing still uses the editor guard above, including explicit disk-only consent.

A shared owner/path/Step/card-scoped observer hashes only the current target's named files. Filtered parent-directory watches detect rename saves; a 500ms named-file poll recovers missing or replaced parents and dropped events without walking the project. Creation/deletion compare against `null`; whitespace counts and identical or unrelated saves do not. Navigation, hiding, project loss and disposal release observations. Late or out-of-order reads cannot repaint another target, and watching never starts a check, saves evidence or grants a pass.

After a verified completed pass **or failure**, comparison uses exactly the assessed snapshot. Cancelled, aborted, provisional or unverified attempts do not consume the previous baseline. Work feedback advances only successfully updated cards from that captured snapshot. Native Try attempts keep their own canonical result history and evidence, independently of other checks; neither a result nor a save advances the Lesson. The observer watches named files only; press-time assessment still includes the existing bounded changed-since set.

`test/feedback.test.ts`, `test/lesson-code-lifecycle.test.ts` and `test/saved-changes-ui.test.ts` cover real saves, rename/create/delete, whitespace, target switches, late callbacks, failed checks, cancellation, saves during checks and cold reopen. Production Try frames are compared with PORT’s `05-try-step.png`, `05b-try-saved.png` and `05c-try-failed.png` at both sizes/themes.

## Single-attempt Question Steps

In the current native Lesson, `pair_lesson question` appends an independent Question with optional context, text, distinct options and feedback for every option, plus the correct original index. Pair assigns stable ids and shuffles once before saving the displayed order. It never replaces an existing Question or answers for the user. Several Questions and Tries can share the same Lesson without sharing attempts or keys.

The filled Question pane shows muted italic context, a bold question and alternating choice chips. Right / Tab / Enter enters choices with a first-choice cursor, not a chosen marker; arrows move the cursor. Enter, Space or click makes the single submission. Digits are not answers, and there is no recommendation, Other option or separate Submit. Before submission, reader/model projections expose neither the key nor any feedback.

Submission persists the actual choice, outcome, exact owned answer/feedback history and canonical evidence atomically. The result scrolls into view: **Correct.** or **Not correct.**, chosen feedback, chosen/right/wrong markers and the right answer on a miss. Unselected feedback stays private. Either outcome completes only that Question; it stays visible without advancing, inserting a review, finishing a task or completing the Work. A separate explicit Next still checks every Try/Question. Past Lessons are read-only, and restart preserves option order and final attempts.

`lesson-question.ts` contains the pure authoring/submission helpers; request-bound runtime writes validate current ownership and revision again. `test/lesson-grade.test.ts`, `test/lesson-grade-lifecycle.test.ts` and `test/question-steps.test.ts` cover multiple independent Questions, optional context, cursor/keyboard/mouse, duplicate submission, redaction, restart, past-Lesson guards and production light/dark layouts at 100×30 and 120×40 against PORT screenshots 06–08.

## Scoped conversations and arriving teaching

Task overview chat stays on the owning task/context. Entering the Lessons rail selects Lesson chat; entering the Step list or text selects that Step chat. Moving into chat, Pi’s composer or the action bar keeps that destination. Requests freeze Work/context/path/Lesson/Step identities at admission, so browsing cannot redirect a running or queued reply. Reply returns and saved-history projections use those identities, not row numbers or labels.

In a native Lesson or Step conversation, `pair_lesson teach` accepts `content` containing Read/Code Steps. It appends them to the end of the captured owning Lesson, including a past Lesson, without selecting them, changing checks or advancing. Task chat has no implicit Lesson destination. `revise` edits an existing Read/Code Step in place (`step` identifies it from Lesson chat); it never replaces a check. Owner/revision checks and the existing request lifecycle apply to both operations. Concurrent stale mutations refuse rather than silently rebasing.

A newly appended Step has a new stable id and remains `new` across restart until its actual detail is painted. Chat reading, list visibility and text revisions do not clear that receipt or mark an existing Step new again. Receipts remain separate from path progress and assessment evidence. Native reader/model projections hide private Question/Try keys.

Legacy prose, teaching and reference conversations retain their saved parent/membership mapping; they are projected into the direct reader without migration. Build cards keep their own vocabulary and conversation behavior. `test/scoped-chat.test.ts`, `test/lesson-owners.test.ts`, routing, unread-destination and reply-return tests cover captured replies, arrivals, edits, reopen and sibling owners.

Domain fixtures/tests are in `test/lesson-model-fixtures.ts` and `test/lesson-model.test.ts`; legacy decoding coverage remains in `test/lesson-path.test.ts`. The shape and production reader follow `ux-audit/lessons-page/PORT.md`. Native save/reopen coverage is in `test/saved-lessons.test.ts`.
